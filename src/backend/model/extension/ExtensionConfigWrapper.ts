import {IConfigClass} from 'typeconfig/common';
import {PrivateConfigClass} from '../../../common/config/private/PrivateConfigClass';
import {ConfigClassBuilder} from 'typeconfig/node';
import {ExtensionConfigTemplateLoader} from './ExtensionConfigTemplateLoader';
import {NotificationManager} from '../NotifocationManager';
import {ServerConfig} from '../../../common/config/private/PrivateConfig';
import {ConfigClassOptions} from 'typeconfig/src/decorators/class/IConfigClass';
import {ConfigLoader} from 'typeconfig/src/ConfigLoader';
import * as fs from 'node:fs';


const LOG_TAG = '[ExtensionConfigWrapper]';

class InternalConfigLoaderError extends Error {
  constructor(missingMethod: string) {
    super(`Unsupported typeconfig internals: missing ${missingMethod}()`);
    this.name = 'InternalConfigLoaderError';
  }
}

class CliEnvConfigError extends Error {
  constructor(readonly inner: unknown) {
    super(inner instanceof Error ? inner.message : String(inner));
    this.name = 'CliEnvConfigError';
  }
}

/**
 * Wraps to the original config and makes sure all extension-related configs are loaded
 */
export class ExtensionConfigWrapper {

  private static readonly NON_OBJECT_ROOT_ERROR = 'configuration root must be a JSON object';
  private static readonly NON_OBJECT_DEFAULTS_ERROR = '__defaults must be a JSON object';
  private static readonly TYPECONFIG_TYPE_PHRASE = '(?:a boolean|an array|a Date|an? (?:unsigned )?integer|an? ratio|an? positive float)';
  private static saveQueue: Promise<void> = Promise.resolve();

  /**
   * Serializes read-modify-save operations on config.json so concurrent settings saves,
   * extension deletions, and settings reads cannot overwrite each other or observe half-written files.
   */
  private static async withConfigLock<T>(fn: () => Promise<T>): Promise<T> {
    const previous = ExtensionConfigWrapper.saveQueue;
    let release!: () => void;
    ExtensionConfigWrapper.saveQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private static matchSafeTypeconfigMessage(message: string): {category: string; logDetail: string} | null {
    const rangeMatch = /\b(should be (?:greater|less) than -?\d+(?:\.\d+)?)\b/i.exec(message);
    if (rangeMatch) {
      return {
        category: 'a numeric value is out of the allowed range',
        logDetail: `Value ${rangeMatch[1]}`,
      };
    }
    if (/should be (?:greater|less) than /i.test(message)) {
      return {
        category: 'a numeric value is out of the allowed range',
        logDetail: 'a numeric value is out of the allowed range',
      };
    }
    const enumMatch = /^([^\r\n]+? should be an Enum) from values:/.exec(message);
    if (enumMatch) {
      return {category: enumMatch[1], logDetail: enumMatch[1]};
    }
    const gotMatch = new RegExp(`^([^\\r\\n]+? should be ${ExtensionConfigWrapper.TYPECONFIG_TYPE_PHRASE}),\\s*got:`).exec(message);
    if (gotMatch) {
      return {category: gotMatch[1], logDetail: gotMatch[1]};
    }
    const typeMatch = new RegExp(`^([^\\r\\n]+? should be ${ExtensionConfigWrapper.TYPECONFIG_TYPE_PHRASE})$`).exec(message);
    if (typeMatch) {
      return {category: typeMatch[1], logDetail: typeMatch[1]};
    }
    const readonlyMatch = /^([^\r\n]+? is readonly)$/.exec(message);
    if (readonlyMatch) {
      return {category: 'invalid configuration value', logDetail: readonlyMatch[1]};
    }
    return null;
  }

  private static sanitizeReadError(e: unknown): string {
    if (e instanceof Error && (
      e.message === ExtensionConfigWrapper.NON_OBJECT_ROOT_ERROR ||
      e.message === ExtensionConfigWrapper.NON_OBJECT_DEFAULTS_ERROR
    )) {
      return e.message;
    }
    if (e instanceof SyntaxError) {
      return 'invalid JSON syntax';
    }
    if (e && typeof e === 'object' && 'code' in e && typeof (e as NodeJS.ErrnoException).code === 'string') {
      return 'file could not be read';
    }
    if (e instanceof Error) {
      const matched = ExtensionConfigWrapper.matchSafeTypeconfigMessage(e.message);
      if (matched) {
        return matched.category;
      }
    }
    return 'invalid configuration value';
  }

  private static sanitizeLogError(e: unknown): string {
    if (e instanceof SyntaxError) {
      const pos = /(at position \d+(?: \(line \d+ column \d+\))?)/.exec(e.message)?.[1];
      return `invalid JSON syntax${pos ? ' ' + pos : ''}`;
    }
    if (e && typeof e === 'object' && 'code' in e && typeof (e as NodeJS.ErrnoException).code === 'string') {
      return `${e instanceof Error ? e.name : 'Error'}: ${(e as NodeJS.ErrnoException).code}`;
    }
    if (e instanceof Error) {
      if (
        e.message === ExtensionConfigWrapper.NON_OBJECT_ROOT_ERROR ||
        e.message === ExtensionConfigWrapper.NON_OBJECT_DEFAULTS_ERROR
      ) {
        return `${e.name}: ${e.message}`;
      }
      const matched = ExtensionConfigWrapper.matchSafeTypeconfigMessage(e.message);
      if (matched) {
        return `${e.name}: ${matched.logDetail}`;
      }
      if (e.name === 'ConstraintError') {
        return `${e.name}: ${e.message.replace(/,\s*got:[\s\S]*$/, '')}`;
      }
      return `${e.name}: ${ExtensionConfigWrapper.sanitizeReadError(e)}`;
    }
    return ExtensionConfigWrapper.sanitizeReadError(e);
  }

  private static async readConfigFileOnce(configPath: string): Promise<string | null> {
    if (!configPath) {
      return null;
    }
    try {
      const content = await fs.promises.readFile(configPath, 'utf8');
      // An empty or whitespace-only config.json (e.g. `touch config.json` for a bind mount)
      // has no saved settings to lose; treat it like a fresh start rather than blocking saves.
      return content.trim().length === 0 ? null : content;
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
    opts: ConfigClassOptions<ServerConfig>,
    hashSource?: PrivateConfigClass
  ): Promise<{hadFilePlaintextPassword: boolean}> {
    const requiredMethods = [
      '__loadDefaultsFromFileContent',
      '__loadCLIENVDefaults',
      '__loadConfigFromFileContent',
      '__processRewritableInputs',
      '__processOptions',
      '__getENVAliases',
    ] as const;
    const rawLoader = pc as unknown as Record<string, unknown>;
    for (const method of requiredMethods) {
      if (typeof rawLoader[method] !== 'function') {
        throw new InternalConfigLoaderError(method);
      }
    }
    const rootConfig = rawLoader['__rootConfig'] as Record<string, unknown> | undefined;
    if (!rootConfig || typeof rootConfig['__inheritDefaultsFromParent'] !== 'function') {
      throw new InternalConfigLoaderError('__rootConfig.__inheritDefaultsFromParent');
    }
    if (typeof ConfigLoader.getCLIArgsAsObject !== 'function' || typeof ConfigLoader.getENVArgsAsObject !== 'function') {
      throw new InternalConfigLoaderError('ConfigLoader.getCLIArgsAsObject/getENVArgsAsObject');
    }
    const loader = pc as unknown as {
      __loadDefaultsFromFileContent(content: string): void;
      __loadCLIENVDefaults(): void;
      __loadConfigFromFileContent(content: string): void;
      __processRewritableInputs(): {shouldSave: boolean; cliParsed: boolean; envParsed: boolean};
      __processOptions(config: Record<string, unknown>): boolean;
      __getENVAliases(): {key: string; alias: string}[];
      __rootConfig: {
        __defaults: Record<string, unknown>;
        __inheritDefaultsFromParent(defaults: Record<string, unknown>): void;
      };
    };

    if (raw !== null) {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error(ExtensionConfigWrapper.NON_OBJECT_ROOT_ERROR);
      }
      if ('__defaults' in parsed) {
        const defaults = (parsed as Record<string, unknown>)['__defaults'];
        if (typeof defaults !== 'object' || defaults === null || Array.isArray(defaults)) {
          throw new Error(ExtensionConfigWrapper.NON_OBJECT_DEFAULTS_ERROR);
        }
      }
      loader.__loadDefaultsFromFileContent(raw);
    }

    try {
      loader.__loadCLIENVDefaults();
    } catch (e) {
      throw new CliEnvConfigError(e);
    }

    let hadFilePlaintextPassword = false;
    if (raw !== null) {
      loader.__loadConfigFromFileContent(raw);
      hadFilePlaintextPassword = pc.Users.enforcedUsers.some(u => Boolean(u.password));
    }

    try {
      const parsedInputs = loader.__processRewritableInputs();
      if (!parsedInputs.cliParsed) {
        loader.__processOptions(ConfigLoader.getCLIArgsAsObject());
      }
      if (!parsedInputs.envParsed) {
        loader.__processOptions(ConfigLoader.getENVArgsAsObject(loader.__getENVAliases()));
      }
    } catch (e) {
      throw new CliEnvConfigError(e);
    }

    loader.__rootConfig.__inheritDefaultsFromParent(loader.__rootConfig.__defaults);

    if (hashSource) {
      // Reuse bcrypt hashes already computed while hydrating the paired instance so both copies
      // stay identical (avoiding random-salt mismatches in SettingsMWs protected-account checks).
      for (let i = 0; i < pc.Users.enforcedUsers.length && i < hashSource.Users.enforcedUsers.length; ++i) {
        const target = pc.Users.enforcedUsers[i];
        const src = hashSource.Users.enforcedUsers[i];
        if (target.password && !target.encryptedPassword && src.name === target.name && src.encryptedPassword) {
          target.encryptedPassword = src.encryptedPassword;
        }
      }
    }

    if (opts.onLoaded) {
      await opts.onLoaded(pc);
    } else if (opts.onLoadedSync) {
      opts.onLoadedSync(pc);
    }
    return {hadFilePlaintextPassword};
  }

  private static handleStrictLoadError(e: unknown, configPath: string): never {
    if (e instanceof InternalConfigLoaderError) {
      console.error(LOG_TAG, e.message);
      throw e;
    }
    if (e instanceof CliEnvConfigError) {
      const inner = e.inner;
      const reason = ExtensionConfigWrapper.sanitizeReadError(inner);
      console.error(LOG_TAG, `Can't apply CLI/ENV config: ${ExtensionConfigWrapper.sanitizeLogError(inner)}`);
      throw new Error(`Can't apply command-line or environment configuration (${reason}). ` +
        'Nothing was saved, so none of its settings is lost. Fix the command-line flags or environment variables, then restart the app.');
    }
    const reason = ExtensionConfigWrapper.sanitizeReadError(e);
    console.error(LOG_TAG, `Can't read the config file ${configPath}: ${ExtensionConfigWrapper.sanitizeLogError(e)}`);
    throw new Error(`Can't read the config file (${reason}). ` +
      'Nothing was saved, so none of its settings is lost. Fix the file by hand, then restart the app.');
  }

  /**
   * Reads config.json once strictly and builds two independent instances with extension
   * templates attached (e.g. `original` and `transformer` for settings saves).
   */
  private static async loadOriginalPair(): Promise<[PrivateConfigClass & IConfigClass, PrivateConfigClass & IConfigClass]> {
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
      await ExtensionConfigWrapper.applyStrictlyFromContent(second, raw, opts, first);
      return [first, second];
    } catch (e) {
      ExtensionConfigWrapper.handleStrictLoadError(e, configPath);
    }
  }

  private static async loadOriginal(showDetailedError = false, throwOnError = false): Promise<PrivateConfigClass & IConfigClass> {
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
        // Validate strictly first so a fully valid config.json with newly added plaintext
        // enforced-user passwords can still be migrated on disk safely, while a broken file
        // falls back to read-only permissive loading and is never overwritten.
        const strict = ConfigClassBuilder.attachPrivateInterface(new PrivateConfigClass());
        ExtensionConfigTemplateLoader.Instance.loadExtensionTemplates(strict);
        PrivateConfigClass.markReadOnlyLoad(strict);
        let strictLoaded = false;
        try {
          const raw = await ExtensionConfigWrapper.readConfigFileOnce(configPath);
          const {hadFilePlaintextPassword} = await ExtensionConfigWrapper.applyStrictlyFromContent(strict, raw, opts);
          strictLoaded = true;
          if (hadFilePlaintextPassword) {
            try {
              await strict.save();
            } catch (saveErr) {
              console.error(LOG_TAG, `Failed to persist migrated enforced-user password: ${ExtensionConfigWrapper.sanitizeLogError(saveErr)}`);
            }
          }
        } catch {
          // Config file is broken or unreadable; fall back to permissive read-only load below.
        }
        if (strictLoaded) {
          return strict;
        }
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

  /**
   * Serializes a strict single-read config transaction with two independent hydrated instances
   * (`original` and `transformer`), preventing concurrent overwrites and partial-read data loss.
   */
  static withStrictPair<T>(
    fn: (original: PrivateConfigClass & IConfigClass, transformer: PrivateConfigClass & IConfigClass) => Promise<T>
  ): Promise<T> {
    return ExtensionConfigWrapper.withConfigLock(async () => {
      const [original, transformer] = await ExtensionConfigWrapper.loadOriginalPair();
      return await fn(original, transformer);
    });
  }

  /**
   * Serializes a strict single-read config transaction with one hydrated instance
   * (e.g. removing an extension from config.json).
   */
  static withStrictConfig<T>(
    fn: (original: PrivateConfigClass & IConfigClass) => Promise<T>
  ): Promise<T> {
    return ExtensionConfigWrapper.withConfigLock(async () => {
      const original = await ExtensionConfigWrapper.loadOriginal(false, true);
      return await fn(original);
    });
  }

  /**
   * The saved config, with the env and CLI settings on top.
   * Serialized with config writes; never writes back over an unreadable or invalid config.json,
   * while still persisting plaintext enforced-user password migration when the file validates strictly in full.
   * @param throwOnError - throw if the file can't be fully read. Otherwise the rest of it is at its defaults, so saving it would lose settings.
   */
  static original(showDetailedError = false, throwOnError = false): Promise<PrivateConfigClass & IConfigClass> {
    return ExtensionConfigWrapper.withConfigLock(() => ExtensionConfigWrapper.loadOriginal(showDetailedError, throwOnError));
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
