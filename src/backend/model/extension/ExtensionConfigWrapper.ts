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

  private static sanitizeReadError(e: unknown): string {
    if (e instanceof SyntaxError) {
      return 'invalid JSON syntax';
    }
    if (e && typeof e === 'object' && 'code' in e && typeof (e as NodeJS.ErrnoException).code === 'string') {
      return 'file could not be read';
    }
    if (e instanceof Error) {
      const typeMatch = /^([A-Za-z0-9_.[\]]+ should be [A-Za-z ]+)$/.exec(e.message);
      if (typeMatch) {
        return typeMatch[1];
      }
      const gotMatch = /^([A-Za-z0-9_.[\]]+ should be (?:a )?[A-Za-z]+), got:/.exec(e.message);
      if (gotMatch) {
        return gotMatch[1];
      }
      if (/should be (?:greater|less) than /i.test(e.message)) {
        return 'a numeric value is out of the allowed range';
      }
    }
    return 'invalid configuration value';
  }

  private static async validateConfigFile(configPath: string): Promise<void> {
    if (!configPath) {
      return;
    }
    let raw: string;
    try {
      raw = await fs.promises.readFile(configPath, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return; // Genuinely missing config file (e.g. first start with --config-save-if-not-exist=false)
      }
      throw e;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new SyntaxError('Configuration root must be a JSON object');
    }
    // Validate directly on a fresh instance so every validation error (including range Errors
    // and ConstraintErrors, which typeconfig 2.5.0's load() swallows) propagates.
    const probe = ConfigClassBuilder.attachPrivateInterface(new PrivateConfigClass());
    ExtensionConfigTemplateLoader.Instance.loadExtensionTemplates(probe);
    const loader = probe as unknown as {
      __loadDefaultsFromFileContent(content: string): void;
      __loadConfigFromFileContent(content: string): void;
    };
    loader.__loadDefaultsFromFileContent(raw);
    loader.__loadConfigFromFileContent(raw);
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
      if (throwOnError) {
        await ExtensionConfigWrapper.validateConfigFile(configPath);
        await pc.load({preventSaving: true});
      } else {
        // make sure the config file exists by the time we load it.
        // TODO: remove this once typeconfig is fixed and can properly load defaults in arrays
        if (!fs.existsSync(configPath)) {
          await pc.load();
        }
        await pc.load(); // loading the basic configs, but we do not know the extension config hierarchy yet
      }

      // TODO make sure that all extensions are present even after loading them from file
    } catch (e) {
      if (throwOnError) {
        console.error(LOG_TAG, `Can't read the config file ${configPath}:`, e);
        const reason = ExtensionConfigWrapper.sanitizeReadError(e);
        throw new Error(`Can't read the config file (${reason}). ` +
          'Nothing was saved, so none of its settings is lost. Fix the file by hand, then restart the app.', {cause: e});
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
