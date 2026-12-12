import {NextFunction, Request, Response} from 'express';
import {ErrorCodes, ErrorDTO} from '../../common/entities/Error';
import {ObjectManagers} from '../model/ObjectManagers';
import {Utils} from '../../common/Utils';
import {Config} from '../../common/config/private/Config';
import {RequestSession} from './RequestSession';
import type {SearchQueryDTO} from '../../common/entities/SearchQueryDTO';
import {SearchQueryUtils} from '../../common/SearchQueryUtils';

export class AlbumMWs {
  public static async listAlbums(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    if (Config.Album.enabled === false) {
      return next();
    }
    try {
      req.resultPipe =
        await ObjectManagers.getInstance().AlbumManager.getAll(RequestSession.getContext(req));
      return next();
    } catch (err) {
      return next(
        new ErrorDTO(ErrorCodes.ALBUM_ERROR, 'Error during listing albums', err)
      );
    }
  }

  public static async deleteAlbum(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    if (Config.Album.enabled === false) {
      return next();
    }
    if (!req.params['id'] || !Utils.isUInt32(parseInt(req.params['id'] as string, 10))) {
      return next();
    }
    try {
      await ObjectManagers.getInstance().AlbumManager.deleteAlbum(
        parseInt(req.params['id'] as string, 10)
      );
      req.resultPipe = 'ok';
      return next();
    } catch (err) {
      return next(
        new ErrorDTO(
          ErrorCodes.ALBUM_ERROR,
          'Error during deleting albums',
          err
        )
      );
    }
  }

  public static async createSavedSearch(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    if (Config.Album.enabled === false) {
      return next();
    }
    const body = req.body as { name?: unknown, searchQuery?: unknown } | undefined;
    if (
      typeof body === 'undefined' ||
      typeof body.name !== 'string' ||
      body.name.trim().length === 0 ||
      typeof body.searchQuery !== 'object' || body.searchQuery === null
    ) {
      return next(
        new ErrorDTO(ErrorCodes.INPUT_ERROR, 'updateSharing filed is missing')
      );
    }
    const name = body.name.trim();
    const searchQuery = body.searchQuery as SearchQueryDTO;
    if (!SearchQueryUtils.isKnownQuery(searchQuery)) {
      return next(new ErrorDTO(ErrorCodes.INPUT_ERROR, 'Invalid search query'));
    }
    try {
      SearchQueryUtils.validateSearchQuery(searchQuery, 'Saved search query');
    } catch (err) {
      return next(new ErrorDTO(ErrorCodes.INPUT_ERROR, (err as Error).message, err));
    }
    try {
      if (req.personalAccessToken) {
        const outcome = await ObjectManagers.getInstance().AlbumManager.addSavedSearchForAgent(
          name,
          searchQuery
        );
        if (outcome === 'conflict') {
          res.status(409);
          return next(new ErrorDTO(ErrorCodes.ALBUM_ERROR, 'An album with this name already exists'));
        }
      } else {
        await ObjectManagers.getInstance().AlbumManager.addSavedSearch(
          name,
          searchQuery
        );
      }
      req.resultPipe = 'ok';
      return next();
    } catch (err) {
      return next(
        new ErrorDTO(
          ErrorCodes.ALBUM_ERROR,
          'Error during creating saved search albums',
          err
        )
      );
    }
  }
}


