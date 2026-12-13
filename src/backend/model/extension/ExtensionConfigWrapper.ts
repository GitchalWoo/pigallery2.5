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
      if (!fs.existsSync(configPath)) {
        await pc.load();
      }
      if (throwOnError) {
        // load() logs a file that is not valid JSON and continues with defaults
        JSON.parse(await fs.promises.readFile(configPath, 'utf8'));
      }
      await pc.load(); // loading the basic configs, but we do not know the extension config hierarchy yet

      // TODO make sure that all extensions are present even after loading them from file
    } catch (e) {
      if (throwOnError) {
        console.error(LOG_TAG, `Can't read the config file ${configPath}:`, e);
        throw new Error(`Can't read the config file: ${String(e)}. ` +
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
