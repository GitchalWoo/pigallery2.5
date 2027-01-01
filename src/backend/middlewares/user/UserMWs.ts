import {NextFunction, Request, Response} from 'express';
import {ErrorCodes, ErrorDTO} from '../../../common/entities/Error';
import {ObjectManagers} from '../../model/ObjectManagers';
import {Utils} from '../../../common/Utils';

import {UserDTO, UserRoles} from '../../../common/entities/UserDTO';
import type {UserSettingsDTO} from '../../../common/entities/UserSettingsDTO';
import {RequestSession} from '../RequestSession';

export class UserMWs {
  public static requireAccount(req: Request, _res: Response, next: NextFunction): void {
    if (typeof req.session.context?.user?.id !== 'number') {
      return next(new ErrorDTO(ErrorCodes.USER_MANAGEMENT_DISABLED));
    }
    next();
  }

  private static grantableRole(req: Request, value: unknown): UserRoles | null {
    // HTML selects submit their enum keys as strings.
    const role = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    if (typeof role === 'number' && Number.isInteger(role) &&
        role >= Number(UserRoles.Guest) && role <= Number(UserRoles.Developer) && role <= Number(req.session?.context?.user?.role ?? 0)) {
      return role;
    }
    return null;
  }

  public static async createUser(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const user = (req.body as { newUser?: UserDTO } | undefined)?.newUser;
    if (typeof user === 'undefined') {
      return next();
    }

    const role = UserMWs.grantableRole(req, user?.role);
    if (role === null || user.id != null || Array.isArray(user)) {
      return next(new ErrorDTO(ErrorCodes.USER_CREATION_ERROR, 'Invalid user or role above your own.'));
    }
    try {
      // only the fields an admin may set, e.g. not the link to an OIDC account
      const allowed: Partial<UserDTO> & {role: UserRoles} = {role};
      for (const key of ['name', 'password', 'overrideAllowBlockList', 'allowQuery', 'blockQuery', 'allowDirectoryList', 'blockDirectoryList'] as const) {
        if (user[key] !== undefined) {
          (allowed as Record<string, unknown>)[key] = user[key];
        }
      }
      await ObjectManagers.getInstance().UserManager.createUser(allowed as Omit<UserDTO, 'id'>);
      return next();
    } catch (err) {
      return next(new ErrorDTO(ErrorCodes.USER_CREATION_ERROR, null, err));
    }
  }

  public static async deleteUser(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    if (
      typeof req.params === 'undefined' ||
      typeof req.params['id'] === 'undefined'
    ) {
      return next();
    }

    try {
      // the sessions of the deleted user end on their next request (see AuthenticationMWs.authenticate)
      await ObjectManagers.getInstance().UserManager.deleteUser(
        parseInt(req.params['id'] as string, 10), RequestSession.getContext(req).user.role
      );
      return next();
    } catch (err) {
      return next(new ErrorDTO(ErrorCodes.GENERAL_ERROR, null, err));
    }
  }

  public static async changeRole(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    if (
      typeof req.params === 'undefined' ||
      typeof req.params['id'] === 'undefined' ||
      typeof (req.body as { newRole?: unknown } | undefined)?.newRole === 'undefined'
    ) {
      return next();
    }

    const role = UserMWs.grantableRole(req, (req.body as { newRole: unknown }).newRole);
    if (role === null) {
      return next(new ErrorDTO(ErrorCodes.INPUT_ERROR, 'Invalid role or role above your own.'));
    }
    try {
      await ObjectManagers.getInstance().UserManager.changeRole(
        parseInt(req.params['id'] as string, 10),
        role, RequestSession.getContext(req).user.role
      );
      return next();
    } catch (err) {
      return next(new ErrorDTO(ErrorCodes.GENERAL_ERROR, null, err));
    }
  }

  public static async updateSettings(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    if (
      typeof req.params === 'undefined' ||
      typeof req.params['id'] === 'undefined' ||
      typeof (req.body as { settings?: UserSettingsDTO } | undefined)?.settings === 'undefined'
    ) {
      return next();
    }
    const settings = (req.body as { settings: UserSettingsDTO }).settings;

    try {
      const updatedUser = await ObjectManagers.getInstance().UserManager.updateSettings(
        parseInt(req.params['id'] as string, 10),
        settings, RequestSession.getContext(req).user.role
      );
      if (req.session?.context?.user?.id === updatedUser.id) {
        //clean up after a change
        await ObjectManagers.getInstance().ProjectedCacheManager.cleanupNonExistingProjections();
      }
      return next();
    } catch (err) {
      return next(new ErrorDTO(ErrorCodes.GENERAL_ERROR, 'Can\'t update user settings', err));
    }
  }

  public static async unlinkOidc(req: Request, res: Response, next: NextFunction): Promise<void> {
    try {
      await ObjectManagers.getInstance().UserManager.unlinkOidc(Number(req.params['id']), RequestSession.getContext(req).user.role);
      return next();
    } catch (err) {
      return next(new ErrorDTO(ErrorCodes.GENERAL_ERROR, 'Could not unlink OIDC identity', err));
    }
  }

  public static async listUsers(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {

    try {
      let result = await ObjectManagers.getInstance().UserManager.find({});
      result = Utils.clone(result);
      for (const item of result) {
        item.password = '';
      }
      req.resultPipe = result;
      next();
    } catch (err) {
      return next(new ErrorDTO(ErrorCodes.GENERAL_ERROR, null, err));
    }
  }
}
