import {NextFunction, Request, Response} from 'express';
import {ErrorCodes, ErrorDTO} from '../../../common/entities/Error';
import {PersonalAccessTokenScope} from '../../../common/entities/PersonalAccessTokenDTO';
import {Utils} from '../../../common/Utils';
import {Logger} from '../../Logger';
import {ObjectManagers} from '../../model/ObjectManagers';
import {SessionUser} from '../../model/SessionContext';
import {RequestSession} from '../RequestSession';

const LOG_TAG = 'BearerAuth';
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * Single authoritative implementation for HTTP Bearer header parsing, transport verification,
 * token authentication, and scope enforcement.
 */
export class BearerAuth {
  public static hasBearerHeader(req: Request): boolean {
    const header = req.headers?.['authorization'];
    return typeof header === 'string' && /^bearer(?:\s|$)/i.test(header.trim());
  }

  public static extractBearerSecret(req: Request): string | null {
    const header = req.headers?.['authorization'];
    if (typeof header !== 'string') {
      return null;
    }
    const match = /^bearer\s+(\S+)$/i.exec(header.trim());
    return match ? match[1] : null;
  }

  public static isSecureOrLoopback(req: Request): boolean {
    if (req.secure || req.protocol === 'https') {
      return true;
    }
    const remote = req.socket?.remoteAddress ?? '';
    const clientIp = req.ip ?? remote;
    return LOOPBACK_ADDRESSES.has(remote) && LOOPBACK_ADDRESSES.has(clientIp);
  }

  public static async authenticate(
    req: Request,
    res: Response,
    next: NextFunction,
    requiredScope: PersonalAccessTokenScope | 'token:me' | null
  ): Promise<void> {
    if (!BearerAuth.isSecureOrLoopback(req)) {
      res.setHeader('WWW-Authenticate', 'Bearer error="invalid_request", error_description="HTTPS is required"');
      res.status(401);
      return next(new ErrorDTO(ErrorCodes.NOT_AUTHENTICATED, 'HTTPS is required for Bearer authentication'));
    }

    const secret = BearerAuth.extractBearerSecret(req);
    if (!secret) {
      res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
      res.status(401);
      return next(new ErrorDTO(ErrorCodes.NOT_AUTHENTICATED, 'Invalid personal access token'));
    }

    try {
      const authenticated = await ObjectManagers.getInstance().PersonalAccessTokenManager.authenticate(secret);
      if (!authenticated) {
        Logger.warn(LOG_TAG, 'Failed login from IP `' + req.ip + '` with personal access token');
        res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
        res.status(401);
        return next(new ErrorDTO(ErrorCodes.NOT_AUTHENTICATED, 'Invalid or expired personal access token'));
      }

      const owner: SessionUser = Utils.clone(authenticated.owner);
      delete owner.password;
      const session = await ObjectManagers.getInstance().SessionManager.getOrBuildTokenContext(owner);
      const tokenInfo = {
        id: authenticated.id,
        name: authenticated.name,
        scopes: authenticated.effectiveScopes,
        expiresAt: authenticated.expiresAt,
      };
      RequestSession.setAuthContext(req, {
        method: 'token',
        session,
        scopes: authenticated.effectiveScopes,
        token: tokenInfo,
      });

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

  public static async authenticateTokenMe(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    if (!BearerAuth.hasBearerHeader(req)) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      res.status(401);
      return next(new ErrorDTO(ErrorCodes.NOT_AUTHENTICATED, 'Bearer token required'));
    }
    return BearerAuth.authenticate(req, res, next, 'token:me');
  }

  public static rejectBearer(req: Request, res: Response, next: NextFunction): void {
    if (BearerAuth.hasBearerHeader(req)) {
      res.status(403);
      return next(new ErrorDTO(ErrorCodes.PERMISSION_DENIED, 'Personal access token is not permitted on this endpoint'));
    }
    return next();
  }
}
