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

class CliEnvConfigError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), {cause});
    this.name = 'CliEnvConfigError';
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

  private static sanitizeLogError(e: unknown): string {
    if (e instanceof SyntaxError) {
      const pos = /(at position \d+(?: \(line \d+ column \d+\))?)/.exec(e.message)?.[1];
      return `invalid JSON syntax${pos ? ' ' + pos : ''}`;
    }
    if (e instanceof Error) {
      return `${e.name}: ${e.message.replace(/,\s*got:[\s\S]*$/, '')}`;
    }
    return ExtensionConfigWrapper.sanitizeReadError(e);
  }

  private static async readConfigFileOnce(configPath: string): Promise<string | null> {
    if (!configPath) {
      return null;
    }
    try {
      return await fs.promises.readFile(configPath, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return null;
      }
      throw e;
    }
  }

  private static async applyStrictlyFromContent(
    pc: PrivateConfigClass & IConfigClass,
    raw: string | null,
    opts: ConfigClassOptions<ServerConfig>
  ): Promise<void> {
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

    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error(ExtensionConfigWrapper.NON_OBJECT_ROOT_ERROR);
      }
      loader.__loadDefaultsFromFileContent(raw);
    }

    try {
      loader.__loadCLIENVDefaults();
    } catch (e) {
      throw new CliEnvConfigError(e);
    }

    if (raw !== null) {
      loader.__loadConfigFromFileContent(raw);
    }

    let parsedInputs: {shouldSave: boolean; cliParsed: boolean; envParsed: boolean};
    try {
      parsedInputs = loader.__processRewritableInputs();
      loader.__finishLoading(parsedInputs);
    } catch (e) {
      throw new CliEnvConfigError(e);
    }

    if (opts.onLoaded) {
      await opts.onLoaded(pc);
    } else if (opts.onLoadedSync) {
      opts.onLoadedSync(pc);
    }
  }

  private static handleStrictLoadError(e: unknown, configPath: string): never {
    if (e instanceof InternalConfigLoaderError) {
      console.error(LOG_TAG, e.message);
      throw e;
    }
    if (e instanceof CliEnvConfigError) {
      const inner = e.cause ?? e;
      const reason = ExtensionConfigWrapper.sanitizeReadError(inner);
      console.error(LOG_TAG, `Can't apply CLI/ENV config: ${ExtensionConfigWrapper.sanitizeLogError(inner)}`);
      throw new Error(`Can't apply command-line or environment configuration (${reason}). ` +
        'Nothing was saved, so none of its settings is lost. Fix the command-line flags or environment variables, then restart the app.', {cause: inner});
    }
    const reason = ExtensionConfigWrapper.sanitizeReadError(e);
    console.error(LOG_TAG, `Can't read the config file ${configPath}: ${ExtensionConfigWrapper.sanitizeLogError(e)}`);
    throw new Error(`Can't read the config file (${reason}). ` +
      'Nothing was saved, so none of its settings is lost. Fix the file by hand, then restart the app.', {cause: e});
  }

  /**
   * Reads config.json once strictly and builds two independent instances with extension
   * templates attached (e.g. `original` and `transformer` for settings saves).
   */
  static async originalPair(): Promise<[PrivateConfigClass & IConfigClass, PrivateConfigClass & IConfigClass]> {
    const first = ConfigClassBuilder.attachPrivateInterface(new PrivateConfigClass());
    const second = ConfigClassBuilder.attachPrivateInterface(new PrivateConfigClass());
    ExtensionConfigTemplateLoader.Instance.loadExtensionTemplates(first);
    ExtensionConfigTemplateLoader.Instance.loadExtensionTemplates(second);
    PrivateConfigClass.markReadOnlyLoad(first);
    PrivateConfigClass.markReadOnlyLoad(second);
    const opts = first.__options as ConfigClassOptions<ServerConfig>;
    const configPath = opts.configPath ?? '';
    try {
      const raw = await ExtensionConfigWrapper.readConfigFileOnce(configPath);
      await ExtensionConfigWrapper.applyStrictlyFromContent(first, raw, opts);
      await ExtensionConfigWrapper.applyStrictlyFromContent(second, raw, opts);
      return [first, second];
    } catch (e) {
      ExtensionConfigWrapper.handleStrictLoadError(e, configPath);
    }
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
        const raw = await ExtensionConfigWrapper.readConfigFileOnce(configPath);
        await ExtensionConfigWrapper.applyStrictlyFromContent(pc, raw, opts);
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
      if (throwOnError) {
        ExtensionConfigWrapper.handleStrictLoadError(e, configPath);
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
