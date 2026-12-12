import {NextFunction, Request, Response} from 'express';
import {ErrorCodes, ErrorDTO} from '../../../common/entities/Error';
import {ObjectManagers} from '../../model/ObjectManagers';
import {PersonalAccessTokenError} from '../../model/database/PersonalAccessTokenManager';
import {RequestSession} from '../RequestSession';

export class PersonalAccessTokenMWs {
  private static handleError(err: unknown, res: Response, next: NextFunction): void {
    if (err instanceof PersonalAccessTokenError) {
      if (err.kind === 'input') {
        res.status(400);
        return next(new ErrorDTO(ErrorCodes.INPUT_ERROR, err.message));
      }
      if (err.kind === 'forbidden') {
        res.status(403);
        return next(new ErrorDTO(ErrorCodes.PERMISSION_DENIED, err.message));
      }
      if (err.kind === 'not_found') {
        res.status(404);
        return next(new ErrorDTO(ErrorCodes.PATH_ERROR, err.message));
      }
    }
    return next(new ErrorDTO(ErrorCodes.GENERAL_ERROR, 'Personal access token operation failed', err));
  }

  public static getTokenMe(req: Request, res: Response, next: NextFunction): void {
    const token = RequestSession.getToken(req);
    if (!token) {
      res.status(401);
      return next(new ErrorDTO(ErrorCodes.NOT_AUTHENTICATED, 'Bearer token required'));
    }
    res.setHeader('Cache-Control', 'no-store');
    req.resultPipe = token;
    return next();
  }

  public static async listOwn(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = RequestSession.getContext(req).user.id;
      res.setHeader('Cache-Control', 'no-store');
      req.resultPipe = await ObjectManagers.getInstance().PersonalAccessTokenManager.listForUser(userId);
      return next();
    } catch (err) {
      return PersonalAccessTokenMWs.handleError(err, res, next);
    }
  }

  public static async createOwn(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = RequestSession.getContext(req).user.id;
      const body = req.body as { name?: unknown; preset?: unknown; expiresInMs?: unknown } | undefined;
      const created = await ObjectManagers.getInstance().PersonalAccessTokenManager.create(
        userId,
        body?.name,
        body?.preset,
        body?.expiresInMs
      );
      res.setHeader('Cache-Control', 'no-store');
      req.resultPipe = created;
      return next();
    } catch (err) {
      return PersonalAccessTokenMWs.handleError(err, res, next);
    }
  }

  public static async rotateOwn(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = RequestSession.getContext(req).user.id;
      const tokenId = Number(req.params['id']);
      const body = req.body as { handoverMs?: unknown } | undefined;
      const rotated = await ObjectManagers.getInstance().PersonalAccessTokenManager.rotate(
        tokenId,
        userId,
        body?.handoverMs
      );
      res.setHeader('Cache-Control', 'no-store');
      req.resultPipe = rotated;
      return next();
    } catch (err) {
      return PersonalAccessTokenMWs.handleError(err, res, next);
    }
  }

  public static async revokeOwn(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const userId = RequestSession.getContext(req).user.id;
      const tokenId = Number(req.params['id']);
      const revoked = await ObjectManagers.getInstance().PersonalAccessTokenManager.revokeOwn(tokenId, userId);
      if (!revoked) {
        res.status(404);
        return next(new ErrorDTO(ErrorCodes.PATH_ERROR, 'Token not found'));
      }
      req.resultPipe = 'ok';
      return next();
    } catch (err) {
      return PersonalAccessTokenMWs.handleError(err, res, next);
    }
  }

  public static async listAllForAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      res.setHeader('Cache-Control', 'no-store');
      req.resultPipe = await ObjectManagers.getInstance().PersonalAccessTokenManager.listAllForAdmin();
      return next();
    } catch (err) {
      return PersonalAccessTokenMWs.handleError(err, res, next);
    }
  }

  public static async revokeAsAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      const tokenId = Number(req.params['id']);
      const admin = RequestSession.getContext(req).user;
      const revoked = await ObjectManagers.getInstance().PersonalAccessTokenManager.revokeAsAdmin(
        tokenId,
        {id: admin.id, name: admin.name}
      );
      if (!revoked) {
        res.status(404);
        return next(new ErrorDTO(ErrorCodes.PATH_ERROR, 'Token not found'));
      }
      req.resultPipe = 'ok';
      return next();
    } catch (err) {
      return PersonalAccessTokenMWs.handleError(err, res, next);
    }
  }
}
