import {NextFunction, Request, Response} from 'express';
import {ErrorCodes, ErrorDTO} from '../../common/entities/Error';
import {ObjectManagers} from '../model/ObjectManagers';
import {Utils} from '../../common/Utils';
import {Config} from '../../common/config/private/Config';
import {RequestSession} from './RequestSession';
import type {SearchQueryDTO} from '../../common/entities/SearchQueryDTO';
import {SearchQueryUtils} from '../../common/SearchQueryUtils';

export class AlbumMWs {
  private static readonly MAX_SAVED_QUERY_BYTES = 8192;
  private static readonly MAX_SAVED_QUERY_DEPTH = 10;
  private static readonly MAX_SAVED_QUERY_NODES = 50;

  private static validateSavedQueryLimits(query: SearchQueryDTO): string | null {
    const serialized = JSON.stringify(query);
    if (Buffer.byteLength(serialized, 'utf8') > AlbumMWs.MAX_SAVED_QUERY_BYTES) {
      return `Search query exceeds maximum size of ${AlbumMWs.MAX_SAVED_QUERY_BYTES} bytes`;
    }
    let nodes = 0;
    const visit = (node: unknown, depth: number): string | null => {
      if (depth > AlbumMWs.MAX_SAVED_QUERY_DEPTH) {
        return `Search query exceeds maximum depth of ${AlbumMWs.MAX_SAVED_QUERY_DEPTH}`;
      }
      nodes++;
      if (nodes > AlbumMWs.MAX_SAVED_QUERY_NODES) {
        return `Search query exceeds maximum of ${AlbumMWs.MAX_SAVED_QUERY_NODES} terms`;
      }
      if (node && typeof node === 'object' && 'list' in node && Array.isArray((node as {list: unknown[]}).list)) {
        for (const child of (node as {list: unknown[]}).list) {
          const err = visit(child, depth + 1);
          if (err) {
            return err;
          }
        }
      }
      return null;
    };
    return visit(query, 1);
  }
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
      typeof body.searchQuery !== 'object' || body.searchQuery === null
    ) {
      return next(
        new ErrorDTO(ErrorCodes.INPUT_ERROR, 'updateSharing filed is missing')
      );
    }
    const searchQuery = body.searchQuery as SearchQueryDTO;
    // Token-authenticated API calls use strict query limits and idempotent duplicate handling;
    // browser sessions retain legacy album creation behavior.
    const useIdempotentPolicy = RequestSession.isTokenAuth(req);
    try {
      if (useIdempotentPolicy) {
        const name = body.name.trim();
        if (name.length === 0) {
          return next(new ErrorDTO(ErrorCodes.INPUT_ERROR, 'Album name is required'));
        }
        if (!SearchQueryUtils.isKnownQuery(searchQuery)) {
          return next(new ErrorDTO(ErrorCodes.INPUT_ERROR, 'Invalid search query'));
        }
        const limitError = AlbumMWs.validateSavedQueryLimits(searchQuery);
        if (limitError) {
          return next(new ErrorDTO(ErrorCodes.INPUT_ERROR, limitError));
        }
        const outcome = await ObjectManagers.getInstance().AlbumManager.createSavedSearchIdempotent(
          name,
          searchQuery
        );
        if (outcome === 'conflict') {
          res.status(409);
          return next(new ErrorDTO(ErrorCodes.ALBUM_ERROR, 'An album with this name already exists'));
        }
      } else {
        await ObjectManagers.getInstance().AlbumManager.addSavedSearch(
          body.name,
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


