import {IConfigClass} from 'typeconfig/common';
import {PrivateConfigClass} from '../../../common/config/private/PrivateConfigClass';
import {ConfigClassBuilder} from 'typeconfig/node';
import {ExtensionConfigTemplateLoader} from './ExtensionConfigTemplateLoader';
import {NotificationManager} from '../NotifocationManager';
import {ServerConfig} from '../../../common/config/private/PrivateConfig';
import {ConfigClassOptions} from 'typeconfig/src/decorators/class/IConfigClass';
import * as fs from 'node:fs';


const LOG_TAG = '[ExtensionConfigWrapper]';

/**
 * Wraps to the original config and makes sure all extension-related configs are loaded
 */
export class ExtensionConfigWrapper {

  private static describeLoadError(e: unknown): string {
    if (e instanceof SyntaxError) {
      const pos = /(at position \d+(?: \(line \d+ column \d+\))?)/.exec(e.message)?.[1];
      return pos ? `invalid JSON syntax ${pos}` : 'invalid JSON syntax';
    }
    if (e && typeof e === 'object' && 'code' in e && typeof (e as NodeJS.ErrnoException).code === 'string') {
      return (e as NodeJS.ErrnoException).code ?? 'unknown error';
    }
    if (e instanceof Error) {
      if (e.message === 'configuration root must be a JSON object') {
        return e.message;
      }
      const match = /^([^\r\n]+? should be (?:an Enum|a boolean|an array|a Date|an? (?:unsigned )?integer|an? ratio|an? positive float))(?: from values:|,\s*got:|$)/.exec(e.message);
      if (match) {
        return match[1];
      }
      return e.name;
    }
    return 'unknown error';
  }

  /**
   * The saved config, with the env and CLI settings on top.
   * @param throwOnError - throw if the file can't be fully read. Otherwise the rest of it is at its defaults, so saving it would lose settings.
   */
  static async original(showDetailedError = false, throwOnError = false): Promise<PrivateConfigClass & IConfigClass> {
    const pc = ConfigClassBuilder.attachPrivateInterface(new PrivateConfigClass());
    ExtensionConfigTemplateLoader.Instance.loadExtensionTemplates(pc);
    const configPath = (pc.__options as ConfigClassOptions<ServerConfig>).configPath ?? '';
    try {
      // make sure the config file exists by the time we load it.
      // TODO: remove this once typeconfig is fixed and can properly load defaults in arrays
      if (configPath && !fs.existsSync(configPath)) {
        await pc.load();
      }
      if (throwOnError && configPath && fs.existsSync(configPath)) {
        // load() logs a file that is not valid JSON and goes on with the defaults
        const raw = await fs.promises.readFile(configPath, 'utf8');
        if (raw.trim().length > 0) {
          const parsed: unknown = JSON.parse(raw);
          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            throw new Error('configuration root must be a JSON object');
          }
        }
      }
      await pc.load({preventSaving: throwOnError}); // loading the basic configs, but we do not know the extension config hierarchy yet

      // TODO make sure that all extensions are present even after loading them from file
    } catch (e) {
      if (throwOnError) {
        console.error(LOG_TAG, `Can't read the config file ${configPath}: ${ExtensionConfigWrapper.describeLoadError(e)}`);
        // eslint-disable-next-line preserve-caught-error -- raw parse/fs errors can include config secrets or paths logged via util.inspect
        throw new Error('Can\'t read the config file or command-line/environment setting. Nothing was saved, so none of its settings is lost. Fix the config file, command-line flags, or environment variables, then restart the app.');
      }
      console.error(LOG_TAG, 'Error during loading config. Reverting to defaults.');
      console.error(e);
      if (showDetailedError) {
        console.error(LOG_TAG, 'This is most likely due to: 1) you added a bad configuration in the server.json OR 2) The configuration changed in the latest release.');
        NotificationManager.error('Can\'t load config. Reverting to default. This is most likely due to: 1) you added a bad configuration in the server.json OR 2) The configuration changed in the latest release.', String(e));
      }
    }
    return pc;
  }


  static originalSync(showDetailedError = false): PrivateConfigClass & IConfigClass {
    const pc = ConfigClassBuilder.attachPrivateInterface(new PrivateConfigClass());
    ExtensionConfigTemplateLoader.Instance.loadExtensionTemplates(pc);
    try {
      // make sure the config file exists by the time we load it.
      // TODO: remove this once typeconfig is fixed and can properly load defaults in arrays
      if (!fs.existsSync((pc.__options as ConfigClassOptions<ServerConfig>).configPath ?? '')) {
        pc.loadSync();
      }
      pc.loadSync(); // loading the basic configs, but we do not know the extension config hierarchy yet
      // TODO make sure that all extensions are present even after loading them from file
    } catch (e) {
      console.error(LOG_TAG, 'Error during loading config. Reverting to defaults.');
      console.error(e);
      if (showDetailedError) {
        console.error(LOG_TAG, 'This is most likely due to: 1) you added a bad configuration in the server.json OR 2) The configuration changed in the latest release.');
        NotificationManager.error('Ca\'nt load config. Reverting to default. This is most likely due to: 1) you added a bad configuration in the server.json OR 2) The configuration changed in the latest release.', String(e));
      }
    }
    return pc;
  }
}
