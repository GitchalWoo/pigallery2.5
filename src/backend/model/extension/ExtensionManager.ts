import {ProjectPath} from '../../ProjectPath';
import type {ReadableStream as NodeReadableStream} from 'node:stream/web';
import {getErrorCode, errorMessage} from '../../../common/entities/Error';
import {Config} from '../../../common/config/private/Config';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {Readable} from 'node:stream';
import {IObjectManager} from '../database/IObjectManager';
import {Logger} from '../../Logger';
import {IExtensionEvents, IServerExtension} from './IExtension';
import {ExtensionEvent} from './ExtensionEvent';
import * as express from 'express';
import {SQLConnection} from '../database/SQLConnection';
import {ExtensionObject} from './ExtensionObject';
import {ExtensionDecoratorObject} from './ExtensionDecorator';
import * as util from 'node:util';
import AdmZip from 'adm-zip';
import {ServerExtensionsEntryConfig} from '../../../common/config/private/subconfigs/ServerExtensionsConfig';
import {ExtensionRepository} from './ExtensionRepository';
import {ExtensionListItem} from '../../../common/entities/extension/ExtensionListItem';
import {ExtensionConfigTemplateLoader} from './ExtensionConfigTemplateLoader';
import {Utils} from '../../../common/Utils';
import {UIExtensionDTO} from '../../../common/entities/extension/IClientUIConfig';
import {ExtensionConfigWrapper} from './ExtensionConfigWrapper';
import {ExtensionPath} from './ExtensionPath';
import {SafePath} from '../fileaccess/SafePath';
import {IdleTimeout} from '../IdleTimeout';
const exec = util.promisify((require('node:child_process') as typeof import('node:child_process')).exec);
const LOG_TAG = '[ExtensionManager]';

export class ExtensionManager implements IObjectManager {
  /** A download that sends nothing for this long fails; a slow but steady one does not. */
  public static DOWNLOAD_IDLE_TIMEOUT_MS = 60_000;

  public static EXTENSION_API_PATH = Config.Server.apiPath + '/extension';
  public repository: ExtensionRepository = new ExtensionRepository();

  events!: IExtensionEvents; // set by initEvents(), which the constructor calls
  extObjects: Record<string, ExtensionObject<unknown>> = {};
  private readonly serverModules = new WeakMap<ExtensionObject<unknown>, Partial<IServerExtension<unknown>>>();
  private readonly reloads = new Map<string, Promise<void>>();

  constructor() {
    this.initEvents();
  }


  public async init() {
    this.extObjects = {};
    this.initEvents();
    if (!Config.Extensions.enabled) {
      return;
    }
    await this.initExtensions();
  }

  public handleRequest(req: express.Request, res: express.Response, next: express.NextFunction): void {
    if (!Config.Extensions.enabled) {
      return next();
    }
    const routers = Object.values(this.extObjects).map(ext => ext.router);
    const dispatch = (err?: unknown): void => {
      if (err && err !== 'router') {
        return next(err);
      }
      const router = routers.shift();
      if (router) {
        router(req, res, dispatch);
      } else {
        next();
      }
    };
    dispatch();
  }

  public async getExtensionListWithInstallStatus(): Promise<ExtensionListItem[]> {
    const extensionList = await this.repository.getExtensionList();

    // Add installed status to each extension
    return extensionList.map(extension => {
      // Check if the extension is installed by looking for its name in the installed extensions
      const isInstalled = Array.from(Config.Extensions.extensions.keys()).some(
        key => key.toLowerCase() === extension.id.toLowerCase()
      );

      return {
        ...extension,
        installed: isInstalled
      };
    });
  }

  public async cleanUp() {
    await this.cleanUpExtensions();
  }

  /**
   * Install an extension from the repository
   * @param extensionId - The repository extension ID (not to be confused with the unique internal extensionId used in extObjects)
   */
  public async installExtension(extensionId: string): Promise<void> {
    if (!Config.Extensions.enabled) {
      throw new Error('Extensions are disabled');
    }

    ExtensionPath.validateName(extensionId);
    await fs.promises.mkdir(ProjectPath.ExtensionFolder, {recursive: true});
    const extensionDir = ExtensionPath.folder(extensionId);

    Logger.debug(LOG_TAG, `Installing extension with ID: ${extensionId}`);

    // Get the extension list
    const extensionList = await this.repository.getExtensionList();

    // Find the extension with the given ID
    const extension = extensionList.find(ext => ext.id.toLowerCase() === extensionId.toLowerCase());

    if (!extension) {
      throw new Error(`Extension with ID ${extensionId} not found`);
    }

    if (!extension.zipUrl) {
      throw new Error(`Extension ${extensionId} does not have a zip URL`);
    }

    // Download the zip file
    const downloadDir = await fs.promises.mkdtemp(path.join(ProjectPath.ExtensionFolder, '.download-'));
    let createdDir = false;
    const hadConfig = Config.Extensions.extensions.keys().includes(extensionId);
    const initialObjectIds = new Set(Object.keys(this.extObjects));
    try {
      const zipFilePath = path.join(downloadDir, 'extension.zip');
      Logger.silly(LOG_TAG, `Downloading extension from ${extension.zipUrl} to ${zipFilePath}`);

      await this.downloadFile(extension.zipUrl, zipFilePath);

      // Create the extension directory
      try {
        // Only this successful mkdir gives us ownership for failure cleanup.
        await fs.promises.mkdir(extensionDir);
        createdDir = true;
      } catch (err) {
        if (getErrorCode(err) !== 'EEXIST') throw err;
        ExtensionPath.folder(extensionId);
      }

      // Unzip the file
      Logger.silly(LOG_TAG, `Unzipping extension to ${extensionDir}`);
      await this.unzipFile(zipFilePath, extensionDir);

      // Update the configuration
      Logger.silly(LOG_TAG, `Updating configuration for extension ${extensionId}`);

      ExtensionConfigTemplateLoader.Instance.loadSingleExtension(extensionId, Config);

      // Initialize the extension
      Logger.silly(LOG_TAG, `Initializing extension ${extensionId}`);
      await this.initSingleExtension(extensionId);
    } catch (err) {
      if (createdDir) {
        // Initialization may register an object before throwing. Release only
        // registrations belonging to this failed installation.
        for (const id of Object.keys(this.extObjects)) {
          if (!initialObjectIds.has(id) && this.extObjects[id].folder === extensionId) {
            try {
              await this.cleanUpSingleExtension(id);
            } catch (cleanupError) {
              Logger.warn(LOG_TAG, 'Failed extension initialization cleanup', errorMessage(cleanupError));
            } finally {
              delete this.extObjects[id];
            }
          }
        }
        // Never remove a directory that existed before this install attempt.
        const ownedDir = ExtensionPath.folder(extensionId);
        await fs.promises.rm(ownedDir, {recursive: true, force: true});
        ExtensionConfigTemplateLoader.Instance.forgetExtension(extensionId);
        if (!hadConfig) Config.Extensions.extensions.removeProperty(extensionId);
      }
      throw err;
    } finally {
      await fs.promises.rm(downloadDir, {recursive: true, force: true});
    }

    Logger.debug(LOG_TAG, `Extension ${extensionId} installed successfully`);
  }

  /**
   * Reload an extension by cleaning up and re-initializing it
   * @param configKey - The key used in Config.Extensions.extensions map (typically the folder name)
   */
  public async reloadExtension(configKey: string): Promise<void> {
    if (!Config.Extensions.enabled) {
      throw new Error('Extensions are disabled');
    }

    ExtensionPath.validateName(configKey);
    const extConf = Config.Extensions.extensions[configKey] as ServerExtensionsEntryConfig;
    if (!Config.Extensions.extensions.keys().includes(configKey) || !extConf) {
      throw new Error(`Extension with config key ${configKey} not found in configuration`);
    }
    ExtensionPath.folder(extConf.path);
    const pending = this.reloads.get(configKey);
    if (pending) {
      return pending;
    }
    const reload = this.reloadConfiguredExtension(configKey, extConf.path);
    this.reloads.set(configKey, reload);
    try {
      await reload;
    } finally {
      this.reloads.delete(configKey);
    }
  }

  private async reloadConfiguredExtension(configKey: string, folder: string): Promise<void> {
    Logger.debug(LOG_TAG, `Reloading extension with config key: ${configKey}`);
    const existing = Object.values(this.extObjects).find(ext => ext.folder === folder);
    if (existing) {
      await this.cleanUpSingleExtension(existing.extensionId);
    }
    await this.initSingleExtension(configKey);
    Logger.debug(LOG_TAG, `Extension ${configKey} reloaded successfully`);
  }

  /**
   * Delete an extension by cleaning up, removing its folder, and removing it from configuration
   * @param configKey - The key used in Config.Extensions.extensions map (typically the folder name)
   */
  public async deleteExtension(configKey: string): Promise<void> {
    if (!Config.Extensions.enabled) {
      throw new Error('Extensions are disabled');
    }

    const extPath = ExtensionPath.folder(configKey);
    Logger.debug(LOG_TAG, `Deleting extension with config key: ${configKey}`);

    // Verify config.json is strictly readable before stopping the extension or removing its
    // folder, without holding the global config lock while third-party cleanup/rm runs.
    await ExtensionConfigWrapper.withConfigLock(() => ExtensionConfigWrapper.original(false, true));

    // Find the unique extension ID by matching the folder name
    let uniqueExtensionId: string | null = null;
    for (const id of Object.keys(this.extObjects)) {
      if (this.extObjects[id].folder === configKey) {
        uniqueExtensionId = id;
        break;
      }
    }

    if (!uniqueExtensionId) {
      // The extension does not have an extension object, probably it had no init function
      Logger.silly(LOG_TAG, `Extension with config key ${configKey} not found in configuration`);
    } else {
      // Clean up the extension
      await this.cleanUpSingleExtension(uniqueExtensionId);
    }

    // Remove the extension folder
    if (fs.existsSync(extPath)) {
      Logger.silly(LOG_TAG, `Removing extension folder: ${extPath}`);
      fs.rmSync(extPath, { recursive: true, force: true });
    }

    // Re-read strictly under the lock before saving so any settings saved while cleanup ran
    // are preserved alongside removing this extension.
    await ExtensionConfigWrapper.withConfigLock(async () => {
      const original = await ExtensionConfigWrapper.original(false, true);
      original.Extensions.extensions.removeProperty(configKey);
      await original.save();
      Config.Extensions.extensions.removeProperty(configKey);
    });

    Logger.debug(LOG_TAG, `Extension ${configKey} deleted successfully`);
  }

  getUIExtensionConfigs(): UIExtensionDTO[] {
    return Object.values(this.extObjects)
      .filter(obj => !!obj.ui?.buttonConfigs?.length)
      .map(obj => ({
        mediaButtons: obj.ui.buttonConfigs,
        extensionBasePath: Utils.concatUrls('/extension', obj.extensionId)
      }));
  }

  private initEvents() {
    this.events = {
      gallery: {
        MetadataLoader: {
          loadPhotoMetadata: new ExtensionEvent(),
          loadVideoMetadata: new ExtensionEvent()
        },
        CoverManager: {
          getCoverForDirectory: new ExtensionEvent(),
          getCoverForAlbum: new ExtensionEvent(),
        },
        ProjectedCacheManager: {
          invalidateDirectoryCache: new ExtensionEvent(),
          getCacheForDirectory: new ExtensionEvent()
        },
        DiskManager: {
          excludeDir: new ExtensionEvent(),
          scanDirectory: new ExtensionEvent()
        },
        ImageRenderer: {
          render: new ExtensionEvent()
        },
        VideoConverter: {
          convert: new ExtensionEvent()
        }
      }
    };
    ExtensionDecoratorObject.init(this.events);
  }

  private createUniqueExtensionObject(extensionName: string, folderName: string): ExtensionObject<unknown> {
    let uniqueExtensionId = extensionName;
    if (this.extObjects[uniqueExtensionId]) {
      let i = 2;
      while (this.extObjects[`${extensionName}_${i}`]) {
        i++;
      }
      uniqueExtensionId = `${extensionName}_${i}`;
    }
    if (!this.extObjects[uniqueExtensionId]) {
      this.extObjects[uniqueExtensionId] = new ExtensionObject(uniqueExtensionId, extensionName, folderName, this.events);
    }
    return this.extObjects[uniqueExtensionId];
  }

  /**
   * Initialize a single extension
   * @param configKey The key used in Config.Extensions.extensions map (typically the folder name)
   * @returns Promise that resolves when the extension is initialized
   */
  private async initSingleExtension(configKey: string): Promise<void> {
    const extConf: ServerExtensionsEntryConfig = Config.Extensions.extensions[configKey] as ServerExtensionsEntryConfig;
    if (!extConf) {
      Logger.silly(LOG_TAG, `Skipping ${configKey} initiation. Extension config is missing.`);
      return;
    }
    const folderName = extConf.path;
    let extName = folderName;

    if (extConf.enabled === false) {
      Logger.silly(LOG_TAG, `Skipping ${folderName} initiation. Extension is disabled.`);
      return;
    }

    const extPath = ExtensionPath.folder(folderName);
    const serverExtPath = ExtensionPath.optionalEntry(extPath, 'server.js');
    const packageJsonPath = ExtensionPath.optionalEntry(extPath, 'package.json');

    if (!serverExtPath) {
      Logger.silly(LOG_TAG, `Skipping ${folderName} server initiation. server.js does not exists`);
      return;
    }

    // Native addons remain loaded. Reload only modules owned by this folder.
    const modulePrefix = fs.realpathSync(extPath) + path.sep;
    for (const filename of Object.keys(require.cache)) {
      if (filename.startsWith(modulePrefix) && !filename.endsWith('.node')) {
        delete require.cache[filename];
      }
    }

    if (packageJsonPath) {
      if (ExtensionPath.optionalEntry(extPath, 'node_modules', true)) {
        Logger.debug(LOG_TAG, `node_modules folder exists. Skipping "npm install".`);
      } else {
        Logger.silly(LOG_TAG, `Running: "npm install --prefer-offline --no-audit --progress=false --omit=dev" in ${extPath}`);
        await exec('npm install  --no-audit --progress=false --omit=dev', {
          cwd: extPath
        });
      }
      const pkg = require(packageJsonPath) as {name?: string};
      if (pkg.name) {
        extName = pkg.name;
      }
    }

    const ext = require(serverExtPath) as Partial<IServerExtension<unknown>>;
    if (typeof ext?.init === 'function') {
      Logger.debug(LOG_TAG, 'Running init on extension: ' + folderName);
      const extObj = this.createUniqueExtensionObject(extName, folderName);
      this.serverModules.set(extObj, ext);
      try {
        await ext.init(extObj);
      } catch (err) {
        try {
          await this.cleanUpSingleExtension(extObj.extensionId);
        } catch (cleanupError) {
          Logger.warn(LOG_TAG, 'Failed extension initialization cleanup', String(cleanupError));
        }
        throw err;
      }
    }
  }

  /**
   * Initialize all extensions
   */
  private async initExtensions() {
    for (const prop of Config.Extensions.extensions.keys()) {
      await this.initSingleExtension(prop);
    }

    if (Config.Extensions.cleanUpUnusedTables) {
      // Clean up tables after all Extension was initialized.
      await SQLConnection.removeUnusedTables();
    }
  }

  private async cleanUpSingleExtension(uniqueExtensionId: string): Promise<void> {
    const extObj = this.extObjects[uniqueExtensionId];
    if (!extObj) {
      Logger.silly(LOG_TAG, `Extension ${uniqueExtensionId} not found in extObjects, skipping cleanup`);
      return;
    }

    const ext = this.serverModules.get(extObj);
    try {
      if (typeof ext?.cleanUp === 'function') {
        Logger.debug(LOG_TAG, 'Running cleanUp on extension: ' + extObj.extensionName);
        await ext.cleanUp(extObj);
      }
    } finally {
      this.serverModules.delete(extObj);
      delete this.extObjects[uniqueExtensionId];
      extObj.clearRegistrations();
    }
  }

  private async cleanUpExtensions() {
    for (const uniqueExtensionId of Object.keys(this.extObjects)) {
      await this.cleanUpSingleExtension(uniqueExtensionId);
    }
  }

  private async downloadFile(url: string, outputPath: string): Promise<void> {
    outputPath = await SafePath.resolveForWrite(ProjectPath.ExtensionFolder, path.relative(ProjectPath.ExtensionFolder, outputPath));
    const timeout = new IdleTimeout(ExtensionManager.DOWNLOAD_IDLE_TIMEOUT_MS, `Extension download from ${url}`);
    try {
      const response = await fetch(url, {signal: timeout.signal});

      if (!response.ok || !response.body) {
        throw new Error(`Unexpected response ${response.statusText}`);
      }

      const nodeReadable = Readable.fromWeb(response.body as unknown as NodeReadableStream<Uint8Array>);
      // Pipe the response body to a file
      await pipeline(nodeReadable, timeout.progress(), fs.createWriteStream(outputPath, {flags: 'wx'}));
    } finally {
      timeout.clear();
    }
  }

  private async unzipFile(zipFilePath: string, outputPath: string): Promise<void> {
    zipFilePath = await SafePath.resolveExisting(ProjectPath.ExtensionFolder, path.relative(ProjectPath.ExtensionFolder, zipFilePath));
    outputPath = await SafePath.resolveExisting(ProjectPath.ExtensionFolder, path.relative(ProjectPath.ExtensionFolder, outputPath));
    const zip = new AdmZip(zipFilePath);
    const entries = zip.getEntries();
    // Validate the entire archive before writing anything. Reject links and paths
    // rather than relying on the ZIP library to rewrite dangerous entry names.
    for (const entry of entries) {
      const name = entry.entryName;
      const mode = (entry.attr >>> 16) & 0xf000;
      if (!name || name.includes('\\') || name.includes('\0') ||
          name.startsWith('/') || /^[a-zA-Z]:/.test(name) ||
          name.split('/').some(part => part === '..' || part === '.') ||
          (mode !== 0 && mode !== 0x8000 && mode !== 0x4000)) {
        throw new Error('Unsafe extension archive entry');
      }
      SafePath.resolve(outputPath, name);
    }

    const staging = await fs.promises.mkdtemp(path.join(outputPath, '.extract-'));
    try {
      // Use the existing ZIP library in a fresh private directory. Its extractor
      // handles directory creation and rejects pre-existing symlink traversal.
      zip.extractAllTo(staging, false);
      const names = await fs.promises.readdir(staging);
      let source = staging;
      if (names.length === 1 && (await fs.promises.lstat(path.join(staging, names[0]))).isDirectory()) {
        source = await SafePath.resolveExisting(staging, names[0]);
      }
      const files = await fs.promises.readdir(source);
      // Check all destinations before moving; do not overwrite installed files.
      for (const file of files) {
        const target = await SafePath.resolveForWrite(outputPath, file);
        try {
          await fs.promises.lstat(target);
        } catch (err) {
          if (getErrorCode(err) === 'ENOENT') continue;
          throw err;
        }
        throw new Error('Extension destination already exists');
      }
      for (const file of files) {
        const src = await SafePath.resolveExisting(source, file);
        const dest = await SafePath.resolveForWrite(outputPath, file);
        await fs.promises.rename(src, dest);
      }
    } finally {
      await fs.promises.rm(staging, {recursive: true, force: true});
    }
  }
}
