import {NextFunction, Request, Response} from 'express';
import {ErrorCodes, ErrorDTO} from '../../common/entities/Error';
import {Message} from '../../common/entities/Message';
import {PrivateConfigClass} from '../../common/config/private/PrivateConfigClass';
import {UserDTO, UserRoles} from '../../common/entities/UserDTO';
import {NotificationManager} from '../model/NotifocationManager';
import {Logger} from '../Logger';
import {ResponseSharingDTO} from '../../common/entities/SharingDTO';
import {Utils} from '../../common/Utils';
import {LoggerRouter} from '../routes/LoggerRouter';
import {ExtensionConfigWrapper} from '../model/extension/ExtensionConfigWrapper';
import {SharingEntity} from '../model/database/enitites/SharingEntity';
import type {UserEntity} from '../model/database/enitites/UserEntity';
import {Config} from '../../common/config/private/Config';
import {RequestSession} from './RequestSession';
import {ServerTimeEntry, ServerTimingMWs} from './ServerTimingMWs';

const forcedDebug = process.env['NODE_ENV'] === 'debug';

export class RenderingMWs {
  /**
   * The files of the gallery are not trusted, but come from the app's own origin: a script in them (e.g. in an svg) must not run when their direct link is opened.
   * For every type, so it also covers formats that an admin adds. allow-same-origin only keeps the session cookie:
   * without it, the browser's own video player can't load a directly opened video.
   */
  private static readonly NO_SCRIPT_HEADERS = {
    'Content-Security-Policy': 'sandbox allow-same-origin',
    'X-Content-Type-Options': 'nosniff'
  } as const;

  public static renderResult(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    if (typeof req.resultPipe === 'undefined') {
      return next();
    }

    if (!ServerTimingMWs.isEnabled()) {
      return RenderingMWs.renderMessage(res, req.resultPipe);
    }

    // the same as res.json(), but measures how long it takes to create the JSON
    const entry = new ServerTimeEntry('create JSON');
    entry.start();
    const body = JSON.stringify(new Message<unknown>(null, req.resultPipe));
    entry.end();
    entry.name += ` (${Math.round(Buffer.byteLength(body) / 1000)} kB)`; // before compression
    req.timing = {...req.timing, '4.json': entry};
    ServerTimingMWs.setHeader(req, res);
    res.set('Content-Type', 'application/json'); // not res.type(): CodeQL does not see that it is not HTML
    res.send(body);
  }

  public static renderSessionUser(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    if (!req.session.context?.user) {
      return next(new ErrorDTO(ErrorCodes.GENERAL_ERROR, 'User not exists'));
    }

    const isExternalAuth = req.session.externalAuth?.provider === 'cloudflare' ||
      RequestSession.getAuthContext(req)?.method === 'cloudflare';
    const user = {
      id: req.session.context.user.id,
      name: req.session.context.user.name,
      role: req.session.context.user.role,
      usedSharingKey: req.session.context.user.usedSharingKey,
      ...(req.session.context.user.usedSharingKey ? {preventDownload: req.session.context.user.preventDownload === true} : {}),
      ...(isExternalAuth ? {externalAuth: true} : {}),
      projectionKey: req.session.context.user.projectionKey,
    } as UserDTO;


    RenderingMWs.renderMessage(res, user);
  }

  public static renderSharing(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    if (!req.resultPipe) {
      return next();
    }

    const {password, creator, ...sharing} = req.resultPipe as SharingEntity;
    (sharing as ResponseSharingDTO).passwordProtected = Config.Sharing.passwordRequired || (typeof password === 'string' && password !== '');
    RenderingMWs.renderMessage(res, sharing);
  }

  public static renderSharingList(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    if (!req.resultPipe) {
      return next();
    }

    const shares = Utils.clone(req.resultPipe as SharingEntity[]);
    const rs = shares.map((s): ResponseSharingDTO => {
      const ret = s as unknown as ResponseSharingDTO;
      ret.passwordProtected = Config.Sharing.passwordRequired || (typeof s.password === 'string' && s.password !== '');
      delete (s as Partial<SharingEntity>).password;
      delete (s.creator as Partial<UserEntity>).password;
      return ret;
    });
    return RenderingMWs.renderMessage(res, rs);
  }

  /**
   * For media that rarely changes under the same URL (thumbnails, previews).
   * Cached for a day only: a photo can be replaced in the folder, a thumbnail regenerated with other settings.
   * private: these are behind authentication, so shared caches (proxies, CDNs) must not store them.
   * A Cache-Control set earlier (e.g. GalleryMWs.noStore) is kept.
   */
  public static renderFile(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    // External Cloudflare Access sessions revalidate thumbnails via ETag so direct cached URLs
    // cannot survive an account switch in a shared browser.
    const cacheControl = RequestSession.getAuthContext(req)?.method === 'cloudflare'
      ? 'private, no-cache'
      : 'private, max-age=86400';
    return RenderingMWs.sendFile(req, res, next, cacheControl);
  }

  /**
   * For files that can change under the same URL (e.g. a person's thumbnail follows the chosen face).
   * The browser revalidates them with the ETag.
   */
  public static renderFileNoCache(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    return RenderingMWs.sendFile(req, res, next, 'private, no-cache');
  }

  private static sendFile(
    req: Request,
    res: Response,
    next: NextFunction,
    cacheControl: string
  ): void {
    if (!req.resultPipe) {
      return next();
    }
    return res.sendFile(req.resultPipe as string, {
      cacheControl: false,
      // only set on a successful transfer, so errors are not cached
      headers: {
        ...RenderingMWs.NO_SCRIPT_HEADERS,
        ...(res.hasHeader('Cache-Control') ? {} : {'Cache-Control': cacheControl})
      },
      dotfiles: 'allow',
    });
  }

  public static renderOK(
    req: Request,
    res: Response
  ): void {
    const message = new Message<string>(null, 'ok');
    res.json(message);
  }

  public static async renderConfig(
    req: Request,
    res: Response
  ): Promise<void> {
    // Sensitive configuration responses must never be stored in intermediate caches
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    const originalConf = await ExtensionConfigWrapper.original();
    // These are sensitive information, do not send to the client side
    originalConf.Server.sessionSecret = [];
    const originalConfJSON = JSON.parse(JSON.stringify(originalConf.toJSON({
      attachState: true,
      attachVolatile: true,
      skipTags: {secret: true}
    }))) as PrivateConfigClass;

    const message = new Message<PrivateConfigClass>(
      null,
      originalConfJSON
    );
    res.json(message);
  }

  /**
   * Every API route is added before this, so the path is unknown.
   */
  public static notFound(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    // a handler that already answered (e.g. a streamed zip) and called next() anyway
    if (res.headersSent) {
      return;
    }
    return next(new ErrorDTO(ErrorCodes.PATH_ERROR, 'Unknown API path: ' + req.method + ' ' + req.baseUrl + req.path));
  }

  public static renderError(
    err: Error,
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    // A second response can't be sent. Do not raise an "unknown server error" for the failed attempt.
    if (res.headersSent) {
      Logger.warn('[RenderingMWs]', 'Error after the response was sent:', req.method,
        LoggerRouter.sanitizeUrl(req.originalUrl), (err)?.message ?? String(err));
      // the client must not take a cut-off response for a complete one
      if (!res.writableEnded) {
        res.destroy();
      }
      return;
    }
    if (err instanceof ErrorDTO) {
      if (err.details) {
        const logFn = Logger.logLevelForError(err.code)
        LoggerRouter.log(logFn, req, res);
        // use separate rendering for detailsStr
        const d = err.detailsStr;
        delete err.detailsStr;
        logFn(err);
        err.detailsStr = d;
        delete err.details; // do not send back error object to the client side

        // hide error details for non developers
        const contextUser = RequestSession.getOptionalContext(req)?.user;
        if (
          !(
            forcedDebug ||
            (contextUser && contextUser.role >= UserRoles.Developer)
          )
        ) {
          delete err.detailsStr;
        }
      }
      // A status set on purpose (e.g. 429 of the rate limiter, 503) is kept; otherwise the code tells it.
      if (res.statusCode < 400) {
        res.status(RenderingMWs.httpStatus(err.code));
      }
      const message = new Message<null>(err, null);
      res.json(message);
      return;
    }
    if (RenderingMWs.isClientHttpError(err)) {
      // e.g. a range past the end of a video (send: 416) or a body that is not JSON (body-parser: 400)
      Logger.debug('[RenderingMWs]', 'Client error', req.method, LoggerRouter.sanitizeUrl(req.originalUrl), err.status, err.message);
      res.status(err.status);
      if (err.headers) {
        res.set(err.headers);
      }
      res.json(new Message<null>(new ErrorDTO(ErrorCodes.INPUT_ERROR, err.message), null));
      return;
    }
    NotificationManager.error('Unknown server error', err, req);
    return next(err);
  }

  /**
   * An http-errors error of the client (status 4xx), raised by express or its middlewares.
   */
  public static isClientHttpError(err: unknown): err is Error & { status: number, headers?: Record<string, string> } {
    const status = (err as { status?: unknown })?.status;
    return err instanceof Error && typeof status === 'number' && status >= 400 && status < 500;
  }

  public static httpStatus(code: ErrorCodes): number {
    switch (code) {
      case ErrorCodes.NOT_AUTHENTICATED:
      case ErrorCodes.NOT_AUTHENTICATED_SHARING:
      case ErrorCodes.CREDENTIAL_NOT_FOUND:
        return 401;
      case ErrorCodes.NOT_AUTHORISED:
      case ErrorCodes.PERMISSION_DENIED:
      case ErrorCodes.USER_MANAGEMENT_DISABLED:
        return 403;
      case ErrorCodes.DIRECTORY_NOT_FOUND:
      case ErrorCodes.PATH_ERROR:
      case ErrorCodes.SHARING_NOT_FOUND:
      case ErrorCodes.LocationLookUp_ERROR:
        return 404;
      case ErrorCodes.ALREADY_AUTHENTICATED:
      case ErrorCodes.USER_CREATION_ERROR:
      case ErrorCodes.INPUT_ERROR:
      case ErrorCodes.SEARCH_QUERY_TOO_LARGE:
      case ErrorCodes.SETTINGS_ERROR:
      case ErrorCodes.ALBUM_ERROR:
      case ErrorCodes.UPLOAD_ERROR:
        return 400;
      default:
        return 500;
    }
  }

  protected static renderMessage<T>(res: Response, content: T): void {
    const message = new Message<T>(null, content);
    res.json(message);
  }
}
