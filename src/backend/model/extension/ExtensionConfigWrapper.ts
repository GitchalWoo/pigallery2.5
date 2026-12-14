import {IConfigClass} from 'typeconfig/common';
import {PrivateConfigClass} from '../../../common/config/private/PrivateConfigClass';
import {ConfigClassBuilder} from 'typeconfig/node';
import {ExtensionConfigTemplateLoader} from './ExtensionConfigTemplateLoader';
import {NotificationManager} from '../NotifocationManager';
import {ServerConfig} from '../../../common/config/private/PrivateConfig';
import {ConfigClassOptions} from 'typeconfig/src/decorators/class/IConfigClass';
import * as fs from 'node:fs';


const LOG_TAG = '[ExtensionConfigWrapper]';

class InternalConfigLoaderError extends Error {
  constructor(missingMethod: string) {
    super(`Unsupported typeconfig internals: missing ${missingMethod}()`);
    this.name = 'InternalConfigLoaderError';
  }
}

/**
 * Wraps to the original config and makes sure all extension-related configs are loaded
 */
export class ExtensionConfigWrapper {

  private static readonly NON_OBJECT_ROOT_ERROR = 'configuration root must be a JSON object';

  private static sanitizeReadError(e: unknown): string {
    if (e instanceof Error && e.message === ExtensionConfigWrapper.NON_OBJECT_ROOT_ERROR) {
      return ExtensionConfigWrapper.NON_OBJECT_ROOT_ERROR;
    }
    if (e instanceof SyntaxError) {
      return 'invalid JSON syntax';
    }
    if (e && typeof e === 'object' && 'code' in e && typeof (e as NodeJS.ErrnoException).code === 'string') {
      return 'file could not be read';
    }
    if (e instanceof Error) {
      const enumMatch = /^([A-Za-z0-9_.[\]]+ should be an Enum) from values:/.exec(e.message);
      if (enumMatch) {
        return enumMatch[1];
      }
      const typeMatch = /^([A-Za-z0-9_.[\]]+ should be (?:an? )?[A-Za-z ]+)$/.exec(e.message);
      if (typeMatch) {
        return typeMatch[1];
      }
      const gotMatch = /^([A-Za-z0-9_.[\]]+ should be (?:an? )?[A-Za-z ]+), got:/.exec(e.message);
      if (gotMatch) {
        return gotMatch[1];
      }
      if (/should be (?:greater|less) than /i.test(e.message)) {
        return 'a numeric value is out of the allowed range';
      }
    }
    return 'invalid configuration value';
  }

  private static async loadStrictlyFromFile(
    pc: PrivateConfigClass & IConfigClass,
    opts: ConfigClassOptions<ServerConfig>
  ): Promise<void> {
    const configPath = opts.configPath ?? '';
    if (!configPath) {
      await pc.load({preventSaving: true});
      return;
    }
    let raw: string;
    try {
      raw = await fs.promises.readFile(configPath, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') {
        // Genuinely missing config file (e.g. first start with --config-save-if-not-exist=false)
        await pc.load({preventSaving: true});
        return;
      }
      throw e;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error(ExtensionConfigWrapper.NON_OBJECT_ROOT_ERROR);
    }
    // Consume the exact validated file contents once on `pc` so every validation error
    // (including range Errors and ConstraintErrors, which typeconfig 2.5.0's load() swallows)
    // propagates, and no second filesystem read or incidental save can occur.
    const requiredMethods = [
      '__loadDefaultsFromFileContent',
      '__loadCLIENVDefaults',
      '__loadConfigFromFileContent',
      '__processRewritableInputs',
      '__finishLoading',
    ] as const;
    const rawLoader = pc as unknown as Record<string, unknown>;
    for (const method of requiredMethods) {
      if (typeof rawLoader[method] !== 'function') {
        throw new InternalConfigLoaderError(method);
      }
    }
    const loader = pc as unknown as {
      __loadDefaultsFromFileContent(content: string): void;
      __loadCLIENVDefaults(): void;
      __loadConfigFromFileContent(content: string): void;
      __processRewritableInputs(): {shouldSave: boolean; cliParsed: boolean; envParsed: boolean};
      __finishLoading(parsedInputs: {shouldSave: boolean; cliParsed: boolean; envParsed: boolean}): void;
    };
    loader.__loadDefaultsFromFileContent(raw);
    loader.__loadCLIENVDefaults();
    loader.__loadConfigFromFileContent(raw);
    const parsedInputs = loader.__processRewritableInputs();
    loader.__finishLoading(parsedInputs);
    if (opts.onLoaded) {
      await opts.onLoaded(pc);
    } else if (opts.onLoadedSync) {
      opts.onLoadedSync(pc);
    }
  }

  /**
   * Creates an exact in-memory copy of an already loaded config (preserving volatile values,
   * CLI/ENV read-only flags, and extension templates) without reading from disk again.
   */
  static clone(source: PrivateConfigClass & IConfigClass): PrivateConfigClass & IConfigClass {
    return (source as unknown as {clone(): PrivateConfigClass & IConfigClass}).clone();
  }

  /**
   * The saved config, with the env and CLI settings on top.
   * Never writes back to disk over an existing config.json, so reading settings cannot overwrite a broken file.
   * @param throwOnError - throw if the file can't be fully read. Otherwise the rest of it is at its defaults, so saving it would lose settings.
   */
  static async original(showDetailedError = false, throwOnError = false): Promise<PrivateConfigClass & IConfigClass> {
    const pc = ConfigClassBuilder.attachPrivateInterface(new PrivateConfigClass());
    ExtensionConfigTemplateLoader.Instance.loadExtensionTemplates(pc);
    const opts = pc.__options as ConfigClassOptions<ServerConfig>;
    const configPath = opts.configPath ?? '';
    try {
      if (throwOnError) {
        PrivateConfigClass.markReadOnlyLoad(pc);
        await ExtensionConfigWrapper.loadStrictlyFromFile(pc, opts);
      } else if (configPath && !fs.existsSync(configPath)) {
        // make sure the config file exists by the time we load it.
        // TODO: remove this once typeconfig is fixed and can properly load defaults in arrays
        await pc.load();
        PrivateConfigClass.markReadOnlyLoad(pc);
        await pc.load({preventSaving: true});
      } else {
        // Never write back over an existing config.json during a permissive read
        // (e.g. GET /settings with --config-rewrite-cli=true or plaintext password migration).
        PrivateConfigClass.markReadOnlyLoad(pc);
        await pc.load({preventSaving: true});
      }

      // TODO make sure that all extensions are present even after loading them from file
    } catch (e) {
      if (e instanceof InternalConfigLoaderError) {
        console.error(LOG_TAG, e.message);
        throw e;
      }
      if (throwOnError) {
        const reason = ExtensionConfigWrapper.sanitizeReadError(e);
        if (e instanceof SyntaxError) {
          const pos = /(at position \d+(?: \(line \d+ column \d+\))?)/.exec(e.message)?.[1];
          console.error(LOG_TAG, `Can't read the config file ${configPath}: invalid JSON syntax${pos ? ' ' + pos : ''}`);
        } else {
          console.error(LOG_TAG, `Can't read the config file ${configPath}:`, e);
        }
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
