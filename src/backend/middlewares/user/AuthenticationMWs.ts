import {NextFunction, Request, Response} from 'express';
import type {LoginCredential} from '../../../common/entities/LoginCredential';
import {ErrorCodes, ErrorDTO} from '../../../common/entities/Error';
import {UserRoles,} from '../../../common/entities/UserDTO';
import {ObjectManagers} from '../../model/ObjectManagers';
import {Config} from '../../../common/config/private/Config';
import {PasswordHelper} from '../../model/PasswordHelper';
import {Utils} from '../../../common/Utils';
import {QueryParams} from '../../../common/QueryParams';
import * as path from 'node:path';
import {Logger} from '../../Logger';
import {SessionUser, SessionContext} from '../../model/SessionContext';
import {SafePath} from '../../model/fileaccess/SafePath';
import {NotificationManager} from '../../model/NotifocationManager';
import {OIDCAuthService} from './OIDCAuthService';
import {Brackets} from 'typeorm';
import {DirectoryAccess, DirectoryAccessTypes} from '../../model/DirectoryAccess';
import {CSRFProtection} from '../CSRFProtection';
import {CustomHeaders} from '../../../common/CustomHeaders';
import {RequestSession} from '../RequestSession';
import {PersonalAccessTokenScope} from '../../../common/entities/PersonalAccessTokenDTO';

const LOG_TAG = 'AuthenticationMWs';

export class AuthenticationMWs {
  private static proxyWarningShown = false;

  /**
   * Logs a failed login in a stable format for fail2ban (see docs/setup/advanced/fail2ban.md):
   * Failed login from IP `<ip>` <details>
   * User input in details must be JSON.stringify-ed: a raw newline would start a new log line
   * that the client controls, e.g. a fake failed login of someone else's IP.
   */
  private static logFailedLogin(req: Request, details: string): void {
    Logger.warn(LOG_TAG, 'Failed login from IP `' + req.ip + '` ' + details);
  }

  /**
   * Behind a reverse proxy, req.ip is the proxy's IP unless Server.trustProxy is set,
   * so fail2ban would only ever see (and ban) the proxy. Tell the admin once.
   */
  private static warnIfBehindUntrustedProxy(req: Request): void {
    if (AuthenticationMWs.proxyWarningShown ||
      Config.Server.trustProxy !== 'false' ||
      !req.headers?.['x-forwarded-for']) {
      return;
    }
    AuthenticationMWs.proxyWarningShown = true;
    const msg = 'The request came through a reverse proxy (it has an X-Forwarded-For header), but Server.trustProxy does not trust it, ' +
      'so failed logins are logged with the proxy\'s IP (' + req.ip + ') instead of the client\'s. ' +
      'Set Server.trustProxy (e.g. to "uniquelocal") so tools like fail2ban see the real IP.';
    Logger.warn(LOG_TAG, msg);
    NotificationManager.warning(msg);
  }

  private static readonly LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

  public static hasBearerHeader(req: Request): boolean {
    const header = req.headers?.['authorization'];
    return typeof header === 'string' && /^bearer(?:\s|$)/i.test(header.trim());
  }

  private static extractBearerSecret(req: Request): string | null {
    const header = req.headers?.['authorization'];
    if (typeof header !== 'string') {
      return null;
    }
    const match = /^bearer\s+(\S+)$/i.exec(header.trim());
    return match ? match[1] : null;
  }

  private static isSecureOrLoopback(req: Request): boolean {
    if (req.secure || req.protocol === 'https') {
      return true;
    }
    const remote = req.socket?.remoteAddress ?? '';
    const clientIp = req.ip ?? remote;
    return AuthenticationMWs.LOOPBACK_ADDRESSES.has(remote) && AuthenticationMWs.LOOPBACK_ADDRESSES.has(clientIp);
  }

  private static async authenticateBearer(
    req: Request,
    res: Response,
    next: NextFunction,
    requiredScope: PersonalAccessTokenScope | 'token:me' | null
  ): Promise<void> {
    if (!AuthenticationMWs.isSecureOrLoopback(req)) {
      res.setHeader('WWW-Authenticate', 'Bearer error="invalid_request", error_description="HTTPS is required"');
      res.status(401);
      return next(new ErrorDTO(ErrorCodes.NOT_AUTHENTICATED, 'HTTPS is required for Bearer authentication'));
    }

    const secret = AuthenticationMWs.extractBearerSecret(req);
    if (!secret) {
      res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
      res.status(401);
      return next(new ErrorDTO(ErrorCodes.NOT_AUTHENTICATED, 'Invalid personal access token'));
    }

    try {
      const authenticated = await ObjectManagers.getInstance().PersonalAccessTokenManager.authenticate(secret);
      if (!authenticated) {
        AuthenticationMWs.logFailedLogin(req, 'with personal access token');
        res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
        res.status(401);
        return next(new ErrorDTO(ErrorCodes.NOT_AUTHENTICATED, 'Invalid or expired personal access token'));
      }

      const owner: SessionUser = Utils.clone(authenticated.owner);
      delete owner.password;
      req.patContext = await ObjectManagers.getInstance().SessionManager.getOrBuildTokenContext(owner);
      req.personalAccessToken = {
        id: authenticated.id,
        name: authenticated.name,
        scopes: authenticated.effectiveScopes,
        expiresAt: authenticated.expiresAt,
      };

      if (requiredScope !== 'token:me' && (requiredScope === null || !authenticated.effectiveScopes.includes(requiredScope))) {
        res.status(403);
        return next(new ErrorDTO(ErrorCodes.PERMISSION_DENIED, 'Personal access token does not allow this operation'));
      }

      return next();
    } catch (err) {
      res.status(500);
      return next(new ErrorDTO(ErrorCodes.INTERNAL, null, err));
    }
  }

  public static async tryAuthenticate(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    if (AuthenticationMWs.hasBearerHeader(req)) {
      return next();
    }
    try {
      if (await AuthenticationMWs.restoreSession(req) || await AuthenticationMWs.establishContext(req)) {
        res.locals.pageUser = RequestSession.getContext(req).user;
      }
    } catch {
      // Render without an unverified identity and keep the signed session for a retry.
    }

    return next();
  }

  public static authenticateWithScope(
    requiredScope: PersonalAccessTokenScope | null
  ): (req: Request, res: Response, next: NextFunction) => Promise<void> {
    return async function authenticateWithScope(
      req: Request,
      res: Response,
      next: NextFunction
    ): Promise<void> {
      if (AuthenticationMWs.hasBearerHeader(req)) {
        return AuthenticationMWs.authenticateBearer(req, res, next, requiredScope);
      }
      return AuthenticationMWs.authenticateSession(req, res, next);
    };
  }

  public static async authenticateTokenMe(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    if (!AuthenticationMWs.hasBearerHeader(req)) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      res.status(401);
      return next(new ErrorDTO(ErrorCodes.NOT_AUTHENTICATED, 'Bearer token required'));
    }
    return AuthenticationMWs.authenticateBearer(req, res, next, 'token:me');
  }

  public static async authenticate(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    if (AuthenticationMWs.hasBearerHeader(req)) {
      return AuthenticationMWs.authenticateBearer(req, res, next, null);
    }
    return AuthenticationMWs.authenticateSession(req, res, next);
  }

  private static async authenticateSession(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const hadAccount = typeof req.session.context?.user?.id === 'number';
      if (await AuthenticationMWs.restoreSession(req)) {
        return next();
      }
      // Optional login: a request made for an account that has no session any more (timeout, password change,
      // deleted user, signed out in another tab) answers 401 instead of running as the visitor. The app names
      // its account in a header, so every tab notices on its own; media and downloads carry no header and get
      // the visitor role. A write never falls back to the visitor role.
      if (!Config.Users.authenticationRequired &&
        (AuthenticationMWs.claimsAccount(req) || (hadAccount && !AuthenticationMWs.isSafeMethod(req)))) {
        res.status(401);
        return next(new ErrorDTO(ErrorCodes.NOT_AUTHENTICATED, 'Session ended'));
      }
      if (await AuthenticationMWs.establishContext(req)) {
        // The global CSRF middleware ran before the new context was available.
        return CSRFProtection.validateToken(req, res, next);
      }
    } catch (err) {
      res.status(500);
      return next(new ErrorDTO(ErrorCodes.INTERNAL, null, err));
    }

    res.status(401);
    if (AuthenticationMWs.isSharingRequest(req)) {
      return next(new ErrorDTO(ErrorCodes.NOT_AUTHENTICATED_SHARING, 'Not authenticated sharing'));
    }
    return next(new ErrorDTO(ErrorCodes.NOT_AUTHENTICATED, 'Not authenticated'));
  }

  private static async establishContext(req: Request): Promise<boolean> {
    const user = await AuthenticationMWs.getSharingUser(req).catch((): null => null);
    if (user) {
      await AuthenticationMWs.startSession(req, user);
      return true;
    }

    if (Config.Users.authenticationRequired || AuthenticationMWs.isSharingRequest(req)) {
      return false;
    }
    const managers = ObjectManagers.getInstance();
    const context = await managers.SessionManager.buildContext(managers.UserManager.getUnAuthenticatedUser());
    // Middleware needs the context for this request. Cookie-session only serializes
    // enumerable properties, so a visitor does not acquire a persistent identity.
    Object.defineProperty(req.session, 'context', {value: context, configurable: true, writable: true, enumerable: false});
    return true;
  }

  /** The app believes it is signed in as an account (see CustomHeaders.account). */
  private static claimsAccount(req: Request): boolean {
    const header = req.headers[CustomHeaders.account.toLowerCase()];
    return typeof header === 'string' && header !== '';
  }

  private static isSafeMethod(req: Request): boolean {
    return req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';
  }

  private static isSharingRequest(req: Request): boolean {
    return Config.Sharing.enabled && !!AuthenticationMWs.getSharingKey(req);
  }

  public static normalizePathParam(
    paramName: string
  ): (req: Request, res: Response, next: NextFunction) => void {
    return function normalizePathParam(
      req: Request,
      res: Response,
      next: NextFunction
    ): void {
      let val = req.params[paramName];
      if (Array.isArray(val)) {
        val = val.join('/');
      }
      if (typeof val === 'string') {
        if (val.includes('\0')) {
          return next(new ErrorDTO(ErrorCodes.PATH_ERROR, 'Invalid path'));
        }
        // Normalize request syntax only; filesystem checks use the actual resource root.
        try {
          SafePath.resolve('/pigallery_root', val);
        } catch {
          return next(new ErrorDTO(ErrorCodes.PATH_ERROR, 'Path traversal detected'));
        }
      }
      req.params[paramName] = path
        .normalize(val || path.sep)
        .replace(/^(\.\.[/\\])+/, '');
      return next();
    };
  }


  public static authoriseMetaFiles(
    paramName: string
  ): (req: Request, res: Response, next: NextFunction) => Promise<void> {
    return async function authoriseMetaFiles(
      req: Request,
      res: Response,
      next: NextFunction
    ): Promise<void> {
      try {
        const p: string = req.params[paramName] as string;

        if (!await ObjectManagers.getInstance().GalleryManager.authoriseMetaFile(RequestSession.getContext(req), p)) {
          res.sendStatus(404); // same as not existing
          return;
        }

        return next();
      } catch (e) {
        // On error, fail closed to be safe
        Logger.warn(LOG_TAG, 'authoriseMetaFiles error:', e);
        res.sendStatus(404); // same as not existing
        return;
      }
    };
  }

  /**
   * Authorises the directory against the directory allow and block lists of the session (see DirectoryAccess).
   * Not available directories get the same error as not existing ones, so it can't be used to find out if a directory exists.
   * It sets req.directoryAccess for the next middlewares.
   */
  public static authoriseDirectory(
    paramName: string
  ): (req: Request, res: Response, next: NextFunction) => Promise<void> {
    return async function authoriseDirectory(
      req: Request,
      res: Response,
      next: NextFunction
    ): Promise<void> {
      try {
        const dirRelPath: string = (req.params[paramName] as string) || path.sep;
        const context = RequestSession.getOptionalContext(req);
        const access = context?.directoryAccess
          ? await context.directoryAccess.getAccess(dirRelPath)
          : DirectoryAccessTypes.none;
        if (access === DirectoryAccessTypes.none) {
          return AuthenticationMWs.directoryNotFound(res, next);
        }
        req.directoryAccess = access;
        return next();
      } catch (e) {
        // On error, fail closed to be safe
        Logger.warn(LOG_TAG, 'authoriseDirectory error:', e);
        return AuthenticationMWs.directoryNotFound(res, next);
      }
    };
  }

  /**
   * The response for not existing and not available directories. They need to be the same:
   * GalleryMWs.listDirectory answers not existing directories with the same status and error.
   */
  private static directoryNotFound(res: Response, next: NextFunction): void {
    res.status(404);
    return next(new ErrorDTO(ErrorCodes.DIRECTORY_NOT_FOUND, 'Directory not found'));
  }

  public static authoriseMedia(
    paramName: string
  ): (req: Request, res: Response, next: NextFunction) => Promise<void> {
    return async function authoriseMedia(
      req: Request,
      res: Response,
      next: NextFunction
    ): Promise<void> {
      try {
        const mediaRelPath: string = req.params[paramName] as string;

        if (!await ObjectManagers.getInstance().GalleryManager.authoriseMedia(RequestSession.getContext(req), mediaRelPath)) {
          res.sendStatus(404); // same as a not existing media, so it can't be used to probe paths
          return;
        }


        return next();
      } catch (e) {
        // On error, fail closed to be safe
        Logger.warn(LOG_TAG, 'authoriseMedia error:', e);
        res.sendStatus(404); // same as a not existing media, so it can't be used to probe paths
        return;
      }
    };
  }

  public static authorise(
    role: UserRoles
  ): (req: Request, res: Response, next: NextFunction) => void {
    return function authorise(
      req: Request,
      res: Response,
      next: NextFunction
    ): void {
      // fail closed: a request without a session context is not authorised
      const userRole = RequestSession.getOptionalContext(req)?.user?.role;
      if (userRole === undefined || userRole === null || userRole < role) {
        return next(new ErrorDTO(ErrorCodes.NOT_AUTHORISED));
      }
      return next();
    };
  }

  public static async shareLogin(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    if (Config.Sharing.enabled === false) {
      return next();
    }
    AuthenticationMWs.warnIfBehindUntrustedProxy(req);
    // not enough parameter
    if (
      !req.query[QueryParams.gallery.sharingKey_query] &&
      !req.params[QueryParams.gallery.sharingKey_params]
    ) {
      return next(
        new ErrorDTO(ErrorCodes.INPUT_ERROR, 'no sharing key provided')
      );
    }

    try {
      const body = req.body as { password?: string } | undefined;
      const password = (body ? body.password : null) || null;
      const sharingKey: string =
        (req.query[QueryParams.gallery.sharingKey_query] as string) ||
        (req.params[QueryParams.gallery.sharingKey_params] as string);
      const sharing = await ObjectManagers.getInstance().SharingManager.findOne(sharingKey);

      if (
        !sharing ||
        sharing.expires < Date.now() ||
        ((Config.Sharing.passwordRequired === true ||
            sharing.password) &&
          !await PasswordHelper.comparePasswordAsync(password, sharing.password))
      ) {
        AuthenticationMWs.logFailedLogin(req, 'with sharing:' + JSON.stringify(sharingKey) + ', bad password');
        res.status(401);
        return next(new ErrorDTO(ErrorCodes.CREDENTIAL_NOT_FOUND));
      }

      await AuthenticationMWs.startSession(req, ObjectManagers.getInstance().SessionManager.createSharingUser(sharing));
      return next();
    } catch (err) {
      return next(new ErrorDTO(ErrorCodes.GENERAL_ERROR, null, err));
    }
  }

  public static inverseAuthenticate(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    if (AuthenticationMWs.hasBearerHeader(req)) {
      res.status(403);
      return next(new ErrorDTO(ErrorCodes.PERMISSION_DENIED, 'Personal access token cannot establish a browser session'));
    }
    if (typeof req.session.context?.user !== 'undefined') {
      return next(new ErrorDTO(ErrorCodes.ALREADY_AUTHENTICATED));
    }
    return next();
  }

  public static async inverseShareAuthenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await AuthenticationMWs.restoreSession(req);
      AuthenticationMWs.inverseAuthenticate(req, res, next);
    } catch (err) {
      res.status(500);
      next(new ErrorDTO(ErrorCodes.INTERNAL, null, err));
    }
  }

  public static async login(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    AuthenticationMWs.warnIfBehindUntrustedProxy(req);

    // not enough parameters
    const loginCredential = (req.body as { loginCredential?: Partial<LoginCredential> } | undefined)?.loginCredential;
    if (
      typeof loginCredential === 'undefined' ||
      typeof loginCredential.username !== 'string' ||
      typeof loginCredential.password !== 'string' ||
      loginCredential.username.length === 0 ||
      loginCredential.password.length === 0
    ) {
      AuthenticationMWs.logFailedLogin(req, 'no user or password provided');
      return next(
        new ErrorDTO(
          ErrorCodes.INPUT_ERROR,
          'not all parameters are included for loginCredential'
        )
      );
    }
    try {
      // let's find the user
      const user = await ObjectManagers.getInstance().UserManager.findOne({
        name: loginCredential.username,
        password: loginCredential.password,
      });
      if (!user) {
        throw new Error('No entry found');
      }
      await AuthenticationMWs.startSession(req, user, loginCredential.rememberMe);
      return next();
    } catch (err) {
      AuthenticationMWs.logFailedLogin(req, 'for user:' + JSON.stringify(loginCredential.username)
        + ', bad password');
      return next(
        new ErrorDTO(
          ErrorCodes.CREDENTIAL_NOT_FOUND,
          'credentials not found during login',
          err
        )
      );
    }
  }

  public static async oidcLogin(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const user = await OIDCAuthService.getUserFromAuthenticationResponse(req);
      await AuthenticationMWs.startSession(req, user, true);
      return next();
    } catch (err) {
      return next(err);
    }
  }

  /**
   * Starts the session again from the current DB row of its user,
   * so changing the own user (e.g.: the password) does not end the session. Use it after user changes.
   */
  public static async refreshSession(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const id = req.session.context?.user?.id;
    if (typeof id !== 'number') {
      return next();
    }
    try {
      const user = await ObjectManagers.getInstance().UserManager.findOne({id});
      if (user) {
        await AuthenticationMWs.startSession(req, user, req.session.rememberMe);
      }
      return next();
    } catch (err) {
      return next(new ErrorDTO(ErrorCodes.GENERAL_ERROR, null, err));
    }
  }

  public static logout(req: Request, res: Response, next: NextFunction): void {
    if (AuthenticationMWs.hasBearerHeader(req)) {
      res.status(403);
      return next(new ErrorDTO(ErrorCodes.PERMISSION_DENIED, 'Personal access token cannot log out a browser session'));
    }
    AuthenticationMWs.clearSession(req);
    return next();
  }

  private static clearSession(req: Request): void {
    delete req.session.context;
    delete req.session.stamp;
    delete req.session.rememberMe;
    delete req.session.expires;
  }

  /**
   * Logs in the user (or sharing guest) for this session.
   * Only "remember me" sessions survive closing the browser.
   */
  private static async startSession(req: Request, user: SessionUser, rememberMe = false): Promise<void> {
    const sm = ObjectManagers.getInstance().SessionManager;
    const sessionUser = Utils.clone(user);
    delete sessionUser.password;
    const context = await sm.buildContext(sessionUser);
    const stamp = await sm.getSessionStamp(sessionUser);
    if (sessionUser.usedSharingKey && !stamp) {
      throw new Error('Sharing changed during authentication');
    }
    // Replace any request-only visitor context with a serializable session.
    delete req.session.context;
    req.session.context = context;
    req.session.stamp = stamp;
    req.session.rememberMe = rememberMe;
    AuthenticationMWs.extendSession(req);
  }

  /**
   * The session is stored in the cookie. It ends if it timed out or its user or sharing got deleted or changed
   * (see SessionManager.getSessionStamp).
   * Returns false if there is no session (anymore).
   */
  private static async restoreSession(req: Request): Promise<boolean> {
    const context = req.session.context;
    if (typeof context === 'undefined') {
      return false;
    }
    const requestedKey = AuthenticationMWs.getSharingKey(req);
    const usedKey = context?.user?.usedSharingKey;
    const differentShare = usedKey && typeof requestedKey === 'string' && requestedKey && requestedKey !== usedKey;
    if (!context?.user || differentShare || !((req.session.expires ?? 0) > Date.now()) || !req.session.stamp ||
      req.session.stamp !== await ObjectManagers.getInstance().SessionManager.getSessionStamp(context.user)) {
      AuthenticationMWs.clearSession(req);
      return false;
    }
    // fix context. projectionQuery gets lost in the session between calls
    if (AuthenticationMWs.isContextBroken(context)) {
      req.session.context = await ObjectManagers.getInstance().SessionManager.buildContext(context.user);
    }
    AuthenticationMWs.extendSession(req);
    return true;
  }

  /**
   * Sessions expire after Server.sessionTimeout of inactivity.
   */
  private static extendSession(req: Request): void {
    req.session.expires = Date.now() + Config.Server.sessionTimeout;
    if (req.session.rememberMe) {
      req.sessionOptions.expires = new Date(req.session.expires);
    }
  }

  /**
   * Returns true if the prebuilt queries of the context got lost (e.g.: during session serialization)
   */
  private static isContextBroken(context: SessionContext): boolean {
    if (!context.user?.projectionKey) {
      return false; // context was never built
    }
    // Rebuild also if there is no projection, so config changes (e.g.: new allow/block lists) are applied
    if (!(context.projectionQuery instanceof Brackets)) {
      return true;
    }
    // its methods and SQL filters are lost too
    return !(context.directoryAccess instanceof DirectoryAccess);
  }

  private static getSharingKey(req: Request): string {
    return (req.query?.[QueryParams.gallery.sharingKey_query] as string) ||
      (req.params?.[QueryParams.gallery.sharingKey_params] as string);
  }

  private static async getSharingUser(req: Request): Promise<SessionUser | null> {
    if (
      Config.Sharing.enabled === false || !(typeof AuthenticationMWs.getSharingKey(req) === 'string' && AuthenticationMWs.getSharingKey(req) !== '')
    ) {
      return null;
    }

    const sharingKey: string = AuthenticationMWs.getSharingKey(req);
    const sharing = await ObjectManagers.getInstance().SharingManager.findOne(sharingKey);
    if (!sharing || sharing.expires < Date.now()) {
      return null;
    }

    // no 'free login' if passwords are required, or it is set
    if (
      Config.Sharing.passwordRequired === true ||
      sharing.password
    ) {
      return null;
    }

    return ObjectManagers.getInstance().SessionManager.createSharingUser(sharing);
  }
}
