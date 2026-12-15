import {NextFunction, Request, Response} from 'express';
import {ErrorCodes, ErrorDTO} from '../../../common/entities/Error';
import {Config} from '../../../common/config/private/Config';
import {ConfigDiagnostics} from '../../model/diagnostics/ConfigDiagnostics';
import {ConfigClassBuilder} from 'typeconfig/node';
import {ObjectManagers} from '../../model/ObjectManagers';
import {ExtensionConfigWrapper} from '../../model/extension/ExtensionConfigWrapper';
import {UserRoles} from '../../../common/entities/UserDTO';
import {isDeepStrictEqual} from 'node:util';
import {RequestSession} from '../RequestSession';

interface RoleState {
  type?: unknown;
  value?: unknown;
  isConfigType?: boolean;
  isConfigArrayType?: boolean;
}


export class SettingsMWs {

  /**
   * General settings updating servcie
   * @param req
   * @param res
   * @param next
   */
  public static async updateSettings(req: Request, res: Response, next: NextFunction): Promise<void> {
    const body = req.body as { settings?: unknown, settingsPath?: unknown } | undefined;
    if ((typeof body === 'undefined')
      || (typeof body.settings === 'undefined')
      || (typeof body.settingsPath !== 'string')) {
      return next(new ErrorDTO(ErrorCodes.INPUT_ERROR, 'settings is needed'));
    }

    try {
      const initialSettings: unknown = body.settings; // Top level settings JSON
      const settingsPath: string = body.settingsPath; // Name of the top level settings
      const ownRole = RequestSession.getContext(req).user.role;
      if (!Number.isInteger(ownRole)) {
        throw new Error('A valid user role is required to update settings.');
      }
      await ExtensionConfigWrapper.withConfigLock(async () => {
        // Validate and load the saved config strictly once before any transformation or save,
        // and prevent incidental writes during settings preparation (e.g. --config-rewrite-cli).
        const [original, transformer] = await ExtensionConfigWrapper.originalPair();
        // the settings path is one of the top level configs, sent by the settings page
        (transformer as unknown as Record<string, unknown>)[settingsPath] = initialSettings;
        const settings: unknown = ConfigClassBuilder.attachPrivateInterface((transformer as unknown as Record<string, object>)[settingsPath]).toJSON({
          skipTags: {secret: true}
        });
        SettingsMWs.checkGrantedRoles(original, transformer, settingsPath, ownRole);
        if (settingsPath === 'Users') {
          // Array counts alone cannot distinguish replacing an enforced Developer with another account.
          const protectedAccounts = (users: typeof original.Users.enforcedUsers) =>
            users.filter(user => user.role > ownRole)
              .map(user => ConfigClassBuilder.attachPrivateInterface(user).toJSON())
              .sort((a, b) => String(a['name']).localeCompare(String(b['name'])));
          if (!isDeepStrictEqual(protectedAccounts(original.Users.enforcedUsers), protectedAccounts(transformer.Users.enforcedUsers))) {
            throw new Error('Cannot change enforced users above your own role.');
          }
        }
        // only updating explicitly set config (not saving config set by the diagnostics)
        (original as unknown as Record<string, unknown>)[settingsPath] = settings;
        await ConfigDiagnostics.testConfig(original);
        await original.save();
        (Config as unknown as Record<string, unknown>)[settingsPath] = settings;
      });
      // Release the config lock before running diagnostics (which may wait on slow DB checks)
      // and restarting job schedules, since config.json is already written.
      await ConfigDiagnostics.runDiagnostics();
      // restart all schedule timers. In case they have changed
      ObjectManagers.getInstance().JobManager.runSchedules();
    //  Logger.info(LOG_TAG, 'new config:');
    //  Logger.info(LOG_TAG, JSON.stringify(Config.toJSON({attachDescription: false}), null, '\t'));
      return next();
    } catch (err) {
      if (err instanceof Error) {
        return next(new ErrorDTO(ErrorCodes.SETTINGS_ERROR, 'Settings error: ' + err.toString(), err));
      }
      return next(new ErrorDTO(ErrorCodes.SETTINGS_ERROR, 'Settings error: ' + JSON.stringify(err, null, '  '), err));
    }
  }


  /**
   * Nobody can grant a role above their own (e.g. an Admin can't set anything to Developer).
   * Throws if the new settings have more role values above the role of the user than the current config.
   */
  private static checkGrantedRoles(current: object, updated: object, settingsPath: string, ownRole: UserRoles): void {
    const sections = (config: object) => config as Record<string, unknown>;
    const before = SettingsMWs.countRolesAbove(sections(current)[settingsPath], ownRole, settingsPath);
    const after = SettingsMWs.countRolesAbove(sections(updated)[settingsPath], ownRole, settingsPath);
    for (const [key, count] of after) {
      if (count > (before.get(key) ?? 0)) {
        throw new Error(`You can't set ${key.split('=')[0]} to a role above your own (${UserRoles[ownRole]}).`);
      }
    }
  }

  // Counts the role settings that are above maxRole, by their path and value (array items share their path).
  private static countRolesAbove(config: unknown, maxRole: UserRoles, path: string,
                                 out = new Map<string, number>()): Map<string, number> {
    const state = (config as { __state?: Record<string, RoleState> } | null)?.__state;
    if (!state) {
      return out;
    }
    for (const [key, st] of Object.entries(state)) {
      const p = path + '.' + key;
      if (st.type === UserRoles && typeof st.value === 'number' && st.value > Number(maxRole)) {
        const k = p + '=' + UserRoles[st.value];
        out.set(k, (out.get(k) ?? 0) + 1);
      } else if (st.isConfigType) {
        SettingsMWs.countRolesAbove(st.value, maxRole, p, out);
      } else if (st.isConfigArrayType && Array.isArray(st.value)) {
        for (const item of st.value) {
          SettingsMWs.countRolesAbove(item, maxRole, p + '[]', out);
        }
      }
    }
    return out;
  }


}
