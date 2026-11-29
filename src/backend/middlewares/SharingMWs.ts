import {NextFunction, Request, Response} from 'express';
import {CreateSharingDTO, PublicSharingDTO, UpdateSharingDTO} from '../../common/entities/SharingDTO';
import {ObjectManagers} from '../model/ObjectManagers';
import {ErrorCodes, ErrorDTO} from '../../common/entities/Error';
import {Config} from '../../common/config/private/Config';
import {QueryParams} from '../../common/QueryParams';
import * as path from 'node:path';
import {UserRoles} from '../../common/entities/UserDTO';
import {DirectorySearch, SearchQueryDTO, SearchQueryTypes, TextSearchQueryMatchTypes} from '../../common/entities/SearchQueryDTO';
import * as crypto from 'node:crypto';
import {SharingEntity} from '../model/database/enitites/SharingEntity';
import {UserEntity} from '../model/database/enitites/UserEntity';
import {RequestSession} from './RequestSession';

export class SharingMWs {
  private static exactDirectoryQuery(directoryName: string): DirectorySearch {
    return {
      type: SearchQueryTypes.directory,
      value: directoryName,
      matchType: TextSearchQueryMatchTypes.exact_match,
      negate: false
    } as DirectorySearch;
  }

  public static async getSharing(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      if (Config.Sharing.enabled === false) {
        return next();
      }
      const sharingKey = req.params[QueryParams.gallery.sharingKey_params] as string;

      req.resultPipe =
        await ObjectManagers.getInstance().SharingManager.findOne(sharingKey);
      return next();
    } catch (err) {
      return next(
        new ErrorDTO(
          ErrorCodes.GENERAL_ERROR,
          'Error during retrieving sharing link',
          err
        )
      );
    }
  }

  public static async getSharingPublicInfo(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      res.setHeader('Cache-Control', 'private, no-store');
      if (Config.Sharing.enabled === false) {
        res.status(404);
        return next(new ErrorDTO(ErrorCodes.SHARING_NOT_FOUND));
      }
      const sharingKey = req.params[QueryParams.gallery.sharingKey_params] as string;

      const sharing = await ObjectManagers.getInstance().SharingManager.findOne(sharingKey);
      if (!sharing) {
        res.status(404);
        return next(new ErrorDTO(ErrorCodes.SHARING_NOT_FOUND));
      }
      req.resultPipe =
        {
          sharingKey: sharing.sharingKey,
          passwordProtected: Config.Sharing.passwordRequired || (typeof sharing.password === 'string' && sharing.password !== '')
        } as PublicSharingDTO;

      return next();
    } catch (err) {
      res.status(503);
      return next(
        new ErrorDTO(
          ErrorCodes.GENERAL_ERROR,
          'Error during retrieving sharing key',
          err
        )
      );
    }
  }

  public static async createSharing(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      if (Config.Sharing.enabled === false) {
        return next();
      }
      if (
        typeof req.body === 'undefined' ||
        typeof req.body.createSharing === 'undefined'
      ) {
        return next(
          new ErrorDTO(ErrorCodes.INPUT_ERROR, 'createSharing filed is missing')
        );
      }
      const createSharing: CreateSharingDTO = req.body.createSharing;

      if (Config.Sharing.passwordRequired && !createSharing.password) {

        return next(
          new ErrorDTO(ErrorCodes.INPUT_ERROR, 'Password is required.')
        );
      }

      let sharingKey: string | null = null;
      const MAX_RETRIES = 10;
      for (let i = 0; i < MAX_RETRIES; i++) {
        const candidateKey = SharingMWs.generateKey(Config.Sharing.sharingKeyLength);
        const existing = await ObjectManagers.getInstance().SharingManager.findOne(candidateKey);
        if (!existing) {
          sharingKey = candidateKey;
          break;
        }
      }
      if (!sharingKey) {
        return next(
          new ErrorDTO(
            ErrorCodes.GENERAL_ERROR,
            'Failed to generate unique sharing key after maximum retries'
          )
        );
      }

      const directoryName = path.normalize((req.params['directory'] as string) || '/');

      const searchQuery = createSharing.searchQuery || null;
      // without any query, the sharing is about the directory (legacy directory sharing)
      const directoryQuery = createSharing.directoryQuery ||
        (!searchQuery ? SharingMWs.exactDirectoryQuery(directoryName) : null);

      const sharing: Omit<SharingEntity, 'id'> = {
        sharingKey,
        searchQuery,
        directoryQuery,
        password: createSharing.password ?? null,
        preventDownload: createSharing.preventDownload === true,
        defaultSearchView: null,
        defaultDirectoryView: null,
        creator: req.session.context?.user as UserEntity, // only the user id is used
        expires:
          createSharing.valid >= 0 // if === -1 it's forever
            ? Date.now() + createSharing.valid
            : new Date(9999, 0, 1).getTime(), // never expire
        timeStamp: Date.now(),
      };

      if (createSharing.defaultDirectoryView && createSharing.defaultSearchView) {
        return next(
          new ErrorDTO(
            ErrorCodes.INPUT_ERROR,
            'defaultDirectoryView and defaultSearchView cannot be set at the same time'
          )
        );
      }

      if (createSharing.defaultDirectoryView) {
        sharing.defaultDirectoryView = createSharing.defaultDirectoryView;
      }
      if (createSharing.defaultSearchView) {
        sharing.defaultSearchView = createSharing.defaultSearchView;
      }

      req.resultPipe =
        await ObjectManagers.getInstance().SharingManager.createSharing(
          sharing
        );
      return next();
    } catch (err) {
      console.warn(err);
      return next(
        new ErrorDTO(
          ErrorCodes.GENERAL_ERROR,
          'Error during creating sharing link',
          err
        )
      );
    }
  }

  public static async updateSharing(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      if (Config.Sharing.enabled === false) {
        return next();
      }
      if (
        typeof req.body === 'undefined' ||
        typeof req.body.updateSharing === 'undefined'
      ) {
        return next(
          new ErrorDTO(ErrorCodes.INPUT_ERROR, 'updateSharing filed is missing')
        );
      }
      const updateSharing: CreateSharingDTO = req.body.updateSharing;
      const sharingId = updateSharing?.id;
      if (sharingId === undefined || !Number.isInteger(sharingId) || sharingId < 1 || sharingId > 0xffffffff) {
        res.status(400);
        return next(new ErrorDTO(ErrorCodes.INPUT_ERROR, 'Invalid sharing ID'));
      }
      const directoryName = path.normalize((req.params['directory'] as string) || '/');

      const searchQuery = updateSharing.searchQuery || null;
      // without any query, the sharing is about the directory (legacy directory sharing)
      const directoryQuery = updateSharing.directoryQuery ||
        (!searchQuery ? SharingMWs.exactDirectoryQuery(directoryName) : null);

      const sharing: UpdateSharingDTO = {
        id: sharingId,
        searchQuery,
        directoryQuery,
        sharingKey: '',
        password:
          updateSharing.password && updateSharing.password !== ''
            ? updateSharing.password
            : null,
        creator: req.session.context?.user,
        preventDownload: updateSharing.preventDownload,
        expires:
          updateSharing.valid >= 0 // if === -1 its forever
            ? Date.now() + updateSharing.valid
            : new Date(9999, 0, 1).getTime(), // never expire
        timeStamp: Date.now(),
      };


      if (updateSharing.defaultDirectoryView && updateSharing.defaultSearchView) {
        return next(
          new ErrorDTO(
            ErrorCodes.INPUT_ERROR,
            'defaultDirectoryView and defaultSearchView cannot be set at the same time'
          )
        );
      }

      if (updateSharing.defaultDirectoryView) {
        sharing.defaultDirectoryView = updateSharing.defaultDirectoryView;
      }
      if (updateSharing.defaultSearchView) {
        sharing.defaultSearchView = updateSharing.defaultSearchView;
      }


      const forceUpdate = RequestSession.getContext(req).user.role >= UserRoles.Admin;
      req.resultPipe =
        await ObjectManagers.getInstance().SharingManager.updateSharing(
          sharing,
          forceUpdate
        );
      return next();
    } catch (err) {
      return next(
        new ErrorDTO(
          ErrorCodes.GENERAL_ERROR,
          'Error during updating sharing link',
          err
        )
      );
    }
  }

  public static async deleteSharing(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      if (Config.Sharing.enabled === false) {
        return next();
      }
      if (
        typeof req.params === 'undefined' ||
        typeof req.params['sharingKey'] === 'undefined'
      ) {
        return next(
          new ErrorDTO(ErrorCodes.INPUT_ERROR, 'sharingKey is missing')
        );
      }
      const sharingKey: string = req.params['sharingKey'] as string;

      // Check if user has the right to delete sharing.
      if (RequestSession.getContext(req).user.role < UserRoles.Admin) {
        const s = await ObjectManagers.getInstance().SharingManager.findOne(sharingKey);
        if (!s || s.creator.id !== req.session.context?.user.id) {
          return next(new ErrorDTO(ErrorCodes.NOT_AUTHORISED, 'Can\'t delete sharing.'));
        }
      }
      req.resultPipe =
        await ObjectManagers.getInstance().SharingManager.deleteSharing(
          sharingKey
        );
      req.resultPipe = 'ok';
      return next();
    } catch (err) {
      return next(
        new ErrorDTO(
          ErrorCodes.GENERAL_ERROR,
          'Error during deleting sharing',
          err
        )
      );
    }
  }

  public static async listSharing(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      if (Config.Sharing.enabled === false) {
        return next();
      }
      req.resultPipe =
        await ObjectManagers.getInstance().SharingManager.listAll();
      return next();
    } catch (err) {
      return next(
        new ErrorDTO(
          ErrorCodes.GENERAL_ERROR,
          'Error during listing shares',
          err
        )
      );
    }
  }

  public static async listSharingForQuery(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      if (Config.Sharing.enabled === false) {
        return next();
      }
      if (!req.resultPipe) {
        return next();
      }
      const query = req.resultPipe as SearchQueryDTO;
      if (RequestSession.getContext(req).user.role >= UserRoles.Admin) {
        req.resultPipe =
          await ObjectManagers.getInstance().SharingManager.listAllForQuery(query);
      } else {
        req.resultPipe =
          await ObjectManagers.getInstance().SharingManager.listAllForQuery(query, req.session.context?.user);
      }
      return next();
    } catch (err) {
      return next(
        new ErrorDTO(
          ErrorCodes.GENERAL_ERROR,
          'Error during listing shares',
          err
        )
      );
    }
  }

  private static generateKey(length: number): string {
    return crypto.randomBytes(Math.ceil(length * 3 / 4))
      .toString('base64url')
      .slice(0, length);
  }
}
