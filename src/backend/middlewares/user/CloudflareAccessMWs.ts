import * as path from 'node:path';
import {NextFunction, Request, Response} from 'express';
import {Config} from '../../../common/config/private/Config';
import {CustomHeaders} from '../../../common/CustomHeaders';
import {ErrorCodes, ErrorDTO} from '../../../common/entities/Error';
import {Message} from '../../../common/entities/Message';
import {Logger} from '../../Logger';
import {RequestSession} from '../RequestSession';
import {AuthenticationMWs} from './AuthenticationMWs';
import {BearerAuth} from './BearerAuth';
import {CloudflareAccessAuthService, CloudflareAccessError} from './CloudflareAccessAuthService';

const LOG_TAG = '[CloudflareAccessMWs]';

export class CloudflareAccessMWs {
  /**
   * Early enforcement middleware mounted after SignedCookieSession / cookieParser
   * and before ExtensionManager and Router.route.
   */
  public static async enforce(
    this: void,
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      if (!Config.Users.cloudflareAccess.enabled) {
        return CloudflareAccessMWs.handleDisabled(req, res, next);
      }

      const isTunnel = CloudflareAccessAuthService.isTunnelPeer(req);
      if (!isTunnel) {
        return CloudflareAccessMWs.handleLanRequest(req, res, next);
      }

      return await CloudflareAccessMWs.handleTunnelRequest(req, res, next);
    } catch (err) {
      if (err instanceof CloudflareAccessError) {
        Logger.warn(
          LOG_TAG,
          'Rejected Cloudflare Access request from IP `' + req.ip + '` (' + err.reason + ')'
        );
        return CloudflareAccessMWs.sendRejection(
          req,
          res,
          err.httpStatus,
          err.errorCode,
          CloudflareAccessMWs.staticMessageForStatus(err.httpStatus)
        );
      }
      Logger.error(LOG_TAG, 'Unexpected error during Cloudflare Access enforcement:', err);
      return CloudflareAccessMWs.sendRejection(
        req,
        res,
        503,
        ErrorCodes.INTERNAL,
        'Cloudflare Access verification is temporarily unavailable'
      );
    }
  }

  /**
   * Even when Cloudflare Access is disabled, never restore an external Cloudflare session cookie on LAN.
   */
  private static handleDisabled(req: Request, res: Response, next: NextFunction): void {
    if (req.session.externalAuth?.provider === 'cloudflare') {
      AuthenticationMWs.clearSession(req);
      if (!CloudflareAccessMWs.isSafeMethod(req) || CloudflareAccessMWs.getClaimedAccountId(req) !== null) {
        return CloudflareAccessMWs.sendRejection(req, res, 401, ErrorCodes.NOT_AUTHENTICATED, 'Session ended');
      }
    }
    return next();
  }

  /**
   * LAN requests (peer outside `tunnelPeerIps`):
   * - Reject unexpected `Cf-Access-Jwt-Assertion` headers.
   * - Discard copied Cloudflare external session cookies (never retry writes as visitor).
   * - Otherwise preserve normal local login, OIDC, PAT, sharing, and optional-login behavior.
   */
  private static handleLanRequest(req: Request, res: Response, next: NextFunction): void {
    if (CloudflareAccessAuthService.hasAssertionHeader(req)) {
      Logger.warn(LOG_TAG, 'Rejected unexpected Cloudflare Access assertion on LAN from IP `' + req.ip + '`');
      return CloudflareAccessMWs.sendRejection(
        req,
        res,
        403,
        ErrorCodes.NOT_AUTHORISED,
        'Unexpected Cloudflare Access assertion on local connection'
      );
    }

    if (req.session.externalAuth?.provider === 'cloudflare') {
      AuthenticationMWs.clearSession(req);
      if (!CloudflareAccessMWs.isSafeMethod(req) || CloudflareAccessMWs.getClaimedAccountId(req) !== null) {
        return CloudflareAccessMWs.sendRejection(req, res, 401, ErrorCodes.NOT_AUTHENTICATED, 'Session ended');
      }
    }

    return next();
  }

  /**
   * Tunnel requests (peer inside `tunnelPeerIps`):
   * - Exempt `GET /heartbeat`.
   * - Enforce `externalHostname`.
   * - Reject Bearer/PAT credentials and alternate login entry points.
   * - Require and verify a single `Cf-Access-Jwt-Assertion` JWT via `jose`.
   * - Resolve the mapped local user `(subject -> userId + username)`.
   * - Enforce matching external session on writes and non-bootstrap API routes; bootstrap/switch only on
   *   safe page navigations or `GET <apiPath>/user/me`, rotating CSRF tokens on fresh sign-in or switch.
   */
  private static async handleTunnelRequest(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    if (req.method === 'GET' && req.path === '/heartbeat') {
      return next();
    }

    if (!CloudflareAccessAuthService.matchesExternalHostname(req)) {
      Logger.warn(LOG_TAG, 'Rejected Cloudflare Tunnel request with mismatched host from IP `' + req.ip + '`');
      return CloudflareAccessMWs.sendRejection(
        req,
        res,
        403,
        ErrorCodes.NOT_AUTHORISED,
        'External hostname mismatch'
      );
    }

    if (BearerAuth.hasBearerHeader(req)) {
      return CloudflareAccessMWs.sendRejection(
        req,
        res,
        403,
        ErrorCodes.PERMISSION_DENIED,
        'Personal access tokens are not permitted on the Cloudflare Access route'
      );
    }

    if (CloudflareAccessMWs.isBlockedAlternateLoginRoute(req)) {
      return CloudflareAccessMWs.sendRejection(
        req,
        res,
        403,
        ErrorCodes.NOT_AUTHORISED,
        'Alternate authentication endpoints are disabled on the Cloudflare Access route'
      );
    }

    const token = CloudflareAccessAuthService.extractAssertionHeader(req);
    if (!token) {
      return CloudflareAccessMWs.sendRejection(
        req,
        res,
        401,
        ErrorCodes.NOT_AUTHENTICATED,
        'Cloudflare Access authentication required'
      );
    }

    const identity = await CloudflareAccessAuthService.verifyAssertion(token);
    const user = await CloudflareAccessAuthService.resolveMappedUser(identity.subject);

    req.cloudflareAccess = {
      isTunnel: true,
      identity,
      user,
    };

    const claimedAccountId = CloudflareAccessMWs.getClaimedAccountId(req);
    if (claimedAccountId !== null && claimedAccountId !== String(user.id)) {
      // Stale tab from a previous account after an identity switch at Cloudflare Access.
      return CloudflareAccessMWs.sendRejection(
        req,
        res,
        401,
        ErrorCodes.NOT_AUTHENTICATED,
        'Session ended'
      );
    }

    const sessionMatchesBinding =
      req.session.externalAuth?.provider === 'cloudflare' &&
      req.session.externalAuth.issuer === identity.issuer &&
      req.session.externalAuth.subject === identity.subject &&
      req.session.context?.user?.id === user.id;

    // Writes: NEVER bootstrap or switch users on a mutating request; require an active matching session.
    if (!CloudflareAccessMWs.isSafeMethod(req)) {
      if (!sessionMatchesBinding || !(await AuthenticationMWs.restoreExternalSession(req))) {
        AuthenticationMWs.clearSession(req);
        return CloudflareAccessMWs.sendRejection(
          req,
          res,
          401,
          ErrorCodes.NOT_AUTHENTICATED,
          'Active Cloudflare Access session required for write operation'
        );
      }
      RequestSession.setAuthContext(req, {
        method: 'cloudflare',
        session: req.session.context!,
      });
      return next();
    }

    // Safe requests with an already matching valid external session.
    if (sessionMatchesBinding && (await AuthenticationMWs.restoreExternalSession(req))) {
      RequestSession.setAuthContext(req, {
        method: 'cloudflare',
        session: req.session.context!,
      });
      return next();
    }

    // Safe requests without a matching session (initial visit, expired/invalidated session, or account switch).
    if (CloudflareAccessMWs.isStaticFrontendAsset(req)) {
      // JWT and user mapping are already verified; let static frontend bundles/icons load without creating a session.
      return next();
    }

    if (CloudflareAccessMWs.isBootstrapSafeRoute(req)) {
      // Bootstrap or switch the external session and rotate CSRF token.
      AuthenticationMWs.clearSession(req);
      await AuthenticationMWs.startExternalSession(req, user, {
        provider: 'cloudflare',
        issuer: identity.issuer,
        subject: identity.subject,
      });
      RequestSession.setAuthContext(req, {
        method: 'cloudflare',
        session: req.session.context!,
      });
      // Clearing csrfSecret forces PublicRouter.addTPl or GET /user/me to issue a freshly rotated CSRF token.
      delete req.session.csrfSecret;
      return next();
    }

    // Non-bootstrap API/extension GET without a matching session: clear stale cookie and require bootstrap.
    AuthenticationMWs.clearSession(req);
    return CloudflareAccessMWs.sendRejection(
      req,
      res,
      401,
      ErrorCodes.NOT_AUTHENTICATED,
      'Cloudflare Access session bootstrap required'
    );
  }

  private static isSafeMethod(req: Request): boolean {
    const method = req.method.toUpperCase();
    return method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
  }

  private static getClaimedAccountId(req: Request): string | null {
    const header = req.headers[CustomHeaders.account.toLowerCase()];
    if (typeof header === 'string' && header.trim() !== '') {
      return header.trim();
    }
    return null;
  }

  private static isApiPath(requestPath: string): boolean {
    const apiPath = Config.Server.apiPath.toLowerCase();
    const lowerPath = requestPath.toLowerCase();
    return lowerPath === apiPath || lowerPath.startsWith(apiPath + '/');
  }

  private static isBlockedAlternateLoginRoute(req: Request): boolean {
    const apiPath = Config.Server.apiPath.toLowerCase();
    const lowerPath = req.path.toLowerCase().replace(/\/+$/, '');
    if (lowerPath === apiPath + '/user/login') {
      return true;
    }
    if (lowerPath === apiPath + '/share/login') {
      return true;
    }
    if (lowerPath === apiPath + '/auth/oidc' || lowerPath.startsWith(apiPath + '/auth/oidc/')) {
      return true;
    }
    return false;
  }

  private static isStaticFrontendAsset(req: Request): boolean {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return false;
    }
    if (CloudflareAccessMWs.isApiPath(req.path)) {
      return false;
    }
    const lowerPath = req.path.toLowerCase();
    if (lowerPath === '/manifest.json' || lowerPath.startsWith('/assets/')) {
      return true;
    }
    return path.posix.extname(lowerPath) !== '';
  }

  private static isBootstrapSafeRoute(req: Request): boolean {
    if (req.method !== 'GET') {
      return false;
    }
    const apiPath = Config.Server.apiPath.toLowerCase();
    const lowerPath = req.path.toLowerCase().replace(/\/+$/, '') || '/';
    if (lowerPath === apiPath + '/user/me') {
      return true;
    }
    if (CloudflareAccessMWs.isApiPath(req.path)) {
      return false;
    }
    return !CloudflareAccessMWs.isStaticFrontendAsset(req);
  }

  private static staticMessageForStatus(httpStatus: 401 | 403 | 503): string {
    switch (httpStatus) {
      case 401:
        return 'Cloudflare Access authentication required';
      case 403:
        return 'Your Cloudflare Access account is not linked to a PiGallery user';
      case 503:
        return 'Cloudflare Access verification is temporarily unavailable';
    }
  }

  private static sendRejection(
    req: Request,
    res: Response,
    httpStatus: 401 | 403 | 503,
    errorCode: ErrorCodes,
    message: string
  ): void {
    res.set('Cache-Control', 'private, no-store');
    res.status(httpStatus);
    if (CloudflareAccessMWs.isApiPath(req.path)) {
      res.json(new Message<null>(new ErrorDTO(errorCode, message), null));
      return;
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(message);
  }
}
