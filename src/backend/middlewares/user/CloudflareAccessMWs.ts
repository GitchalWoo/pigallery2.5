import * as crypto from 'node:crypto';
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

type RejectionPageKind = 'auth_required' | 'unlinked_account' | 'forbidden' | 'unavailable';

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
        const pageKind: RejectionPageKind = err.httpStatus === 403
          ? ((err.reason === 'unmapped_subject' || err.reason === 'mapping_user_mismatch') ? 'unlinked_account' : 'forbidden')
          : (err.httpStatus === 503 ? 'unavailable' : 'auth_required');
        return CloudflareAccessMWs.sendRejection(
          req,
          res,
          err.httpStatus,
          err.errorCode,
          CloudflareAccessMWs.staticMessageForKind(pageKind),
          pageKind
        );
      }
      Logger.error(LOG_TAG, 'Unexpected error during Cloudflare Access enforcement:', err);
      return CloudflareAccessMWs.sendRejection(
        req,
        res,
        503,
        ErrorCodes.INTERNAL,
        CloudflareAccessMWs.staticMessageForKind('unavailable'),
        'unavailable'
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
        'Unexpected Cloudflare Access assertion on local connection',
        'forbidden'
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
        'External hostname mismatch',
        'forbidden'
      );
    }

    if (BearerAuth.hasBearerHeader(req)) {
      return CloudflareAccessMWs.sendRejection(
        req,
        res,
        403,
        ErrorCodes.PERMISSION_DENIED,
        'Personal access tokens are not permitted on the Cloudflare Access route',
        'forbidden'
      );
    }

    if (CloudflareAccessMWs.isBlockedAlternateLoginRoute(req)) {
      return CloudflareAccessMWs.sendRejection(
        req,
        res,
        403,
        ErrorCodes.NOT_AUTHORISED,
        'Alternate authentication endpoints are disabled on the Cloudflare Access route',
        'forbidden'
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

    const hadDifferentSession =
      (typeof req.session.context?.user?.id === 'number' && req.session.context.user.id !== user.id) ||
      (req.session.externalAuth?.provider === 'cloudflare' && req.session.externalAuth.subject !== identity.subject);

    const claimedAccountId = CloudflareAccessMWs.getClaimedAccountId(req);
    if (claimedAccountId !== null && claimedAccountId !== String(user.id)) {
      // Stale tab from a previous account after an identity switch at Cloudflare Access.
      // Emit Clear-Site-Data whenever an identity mismatch is observed so cached thumbnails
      // are cleared even before the browser reloads.
      res.setHeader('Clear-Site-Data', '"cache"');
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
        if (hadDifferentSession) {
          res.setHeader('Clear-Site-Data', '"cache"');
        }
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
      if (hadDifferentSession) {
        res.setHeader('Clear-Site-Data', '"cache"');
      }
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
    if (hadDifferentSession) {
      res.setHeader('Clear-Site-Data', '"cache"');
    }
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

  private static staticMessageForKind(kind: RejectionPageKind): string {
    switch (kind) {
      case 'auth_required':
        return 'Cloudflare Access authentication required';
      case 'unlinked_account':
        return 'Your Cloudflare Access account is not linked to a PiGallery user';
      case 'forbidden':
        return 'Access forbidden';
      case 'unavailable':
        return 'Cloudflare Access verification is temporarily unavailable';
    }
  }

  private static renderStaticErrorHtml(kind: RejectionPageKind, nonce: string): string {
    const page = kind === 'unlinked_account'
      ? {
        title: 'Account Not Linked',
        heading: 'Cloudflare Access account not linked',
        body: 'Your Cloudflare Access sign-in succeeded, but this identity is not mapped to a PiGallery account.',
        detail: 'Ask your gallery administrator to obtain your Cloudflare Access subject (sub) from /cdn-cgi/access/get-identity and add a mapping under Users.cloudflareAccess.userMappings via local network administration or server configuration.',
      }
      : kind === 'forbidden'
        ? {
          title: 'Access Forbidden',
          heading: 'Access forbidden',
          body: 'This request is not permitted on this endpoint.',
          detail: 'Verify that you are using the expected gallery URL and authentication method.',
        }
        : kind === 'unavailable'
          ? {
            title: 'Verification Temporarily Unavailable',
            heading: 'Cloudflare Access verification unavailable',
            body: 'PiGallery could not verify your Cloudflare Access credentials right now because signing keys are temporarily unreachable.',
            detail: 'Please try again shortly. Local network access remains unaffected.',
          }
          : {
            title: 'Authentication Required',
            heading: 'Cloudflare Access authentication required',
            body: 'A valid Cloudflare Access session is required to open this gallery.',
            detail: 'Reload the page to authenticate through Cloudflare Access.',
          };

    return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      `<title>${page.title}</title>` +
      `<style nonce="${nonce}">` +
      'body{font-family:system-ui,-apple-system,sans-serif;background:#121417;color:#eef1f4;margin:0;display:grid;place-items:center;min-height:100vh;padding:1.5rem;}' +
      'main{max-width:34rem;background:#1b1f24;border:1px solid #2d333b;border-radius:12px;padding:1.75rem;line-height:1.55;}' +
      'h1{font-size:1.25rem;margin:0 0 .75rem;}p{margin:.5rem 0;color:#c9d1d9;}' +
      'code{background:#121417;padding:.1rem .35rem;border-radius:4px;font-size:.9em;}' +
      '</style></head><body><main>' +
      `<h1>${page.heading}</h1>` +
      `<p>${page.body}</p>` +
      `<p>${page.detail}</p>` +
      '</main></body></html>';
  }

  private static sendRejection(
    req: Request,
    res: Response,
    httpStatus: 401 | 403 | 503,
    errorCode: ErrorCodes,
    message: string,
    pageKind?: RejectionPageKind
  ): void {
    const kind: RejectionPageKind = pageKind ?? (
      httpStatus === 403 ? 'forbidden' : (httpStatus === 503 ? 'unavailable' : 'auth_required')
    );
    res.set('Cache-Control', 'private, no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.status(httpStatus);
    if (CloudflareAccessMWs.isApiPath(req.path)) {
      res.json(new Message<null>(new ErrorDTO(errorCode, message), null));
      return;
    }
    if (req.method === 'GET') {
      const nonce = crypto.randomBytes(24).toString('base64');
      res.set(
        'Content-Security-Policy',
        `default-src 'none'; style-src 'nonce-${nonce}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`
      );
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end(CloudflareAccessMWs.renderStaticErrorHtml(kind, nonce));
      return;
    }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end(CloudflareAccessMWs.staticMessageForKind(kind));
  }
}
