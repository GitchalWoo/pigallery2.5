import {PrivateConfigClass} from '../../../common/config/private/PrivateConfigClass';
import {Logger} from '../../Logger';
import {NotificationManager} from '../NotifocationManager';
import {SQLConnection} from '../database/SQLConnection';
import {errorMessage} from '../../../common/entities/Error';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {FFmpegFactory} from '../FFmpegFactory';
import {
  ClientAlbumConfig,
  ClientFacesConfig,
  ClientMapConfig,
  ClientMetaFileConfig,
  ClientPhotoConfig,
  ClientRandomPhotoConfig,
  ClientSearchConfig,
  ClientSharingConfig,
  MapLayers,
  MapProviders,
  NavBarConfig,
  NavigationLinkConfig,
  NavigationLinkTypes,
} from '../../../common/config/public/ClientConfig';
import {
  DatabaseType,
  ServerAlbumCoverConfig,
  ServerDataBaseConfig,
  ServerJobConfig,
  ServerLogConfig,
  ServerPhotoConfig,
  ServerUserCloudflareAccessConfig,
  ServerVideoConfig,
} from '../../../common/config/private/PrivateConfig';
import {CloudflareAccessAuthService} from '../../middlewares/user/CloudflareAccessAuthService';
import {SearchListQuery, SearchQueryDTO, SearchQueryTypes, TextSearch,} from '../../../common/entities/SearchQueryDTO';
import {SearchQueryUtils} from '../../../common/SearchQueryUtils';
import {JobRepository} from '../jobs/JobRepository';
import {ConfigClassBuilder} from '../../../../node_modules/typeconfig/node';
import {Config} from '../../../common/config/private/Config';
import {SupportedFormats} from '../../../common/SupportedFormats';
import {MediaRendererInput, PhotoWorker, ThumbnailSourceType} from '../fileaccess/PhotoWorker';

const LOG_TAG = '[ConfigDiagnostics]';

/**
 * Startup retry for a MySQL/MariaDB server that is not reachable yet: 1 s, 2 s, 4 s, 8 s, then 10 s,
 * waiting about a minute in total (9 attempts). This stays within the image HEALTHCHECK's 60 s start period.
 */
export const DATABASE_STARTUP_RETRY = {
  initialDelayMs: 1000,
  maxDelayMs: 10000,
  maxTotalWaitMs: 60000,
};

// mysql2 and Node network error codes of a server that is starting, restarting or not up yet.
const TRANSIENT_DATABASE_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'PROTOCOL_CONNECTION_LOST',
  'ER_SERVER_SHUTDOWN',
]);

export class ConfigDiagnostics {
  private static adjustConfigWarn = 'To fix it, edit the setting on this admin page, or edit config.json directly (or delete config.json to let the app recreate it with default values).';
  // Process-level codec/tool probe caches: libvips decoders are fixed for the process lifetime,
  // and keying by renderer/binary paths ensures stubbed or reconfigured paths are always re-probed.
  private static photoFormatSupportCache = new WeakMap<object, Map<string, boolean>>();
  private static verifiedFfmpegKey = new WeakMap<object, string>();

  static testAlbumsConfig(
    _albumConfig: ClientAlbumConfig,
    _original: PrivateConfigClass
  ): void {
    Logger.debug(LOG_TAG, 'Testing album config');
    // nothing to check
  }

  static checkReadWritePermission(path: string): Promise<void> {
    return new Promise((resolve, reject) => {
      fs.access(path, fs.constants.R_OK | fs.constants.W_OK, (err) => {
        if (err) {
          return reject(err);
        }
        return resolve();
      });
    });
  }

  static async testDatabase(
    databaseConfig: ServerDataBaseConfig
  ): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing database config');
    await SQLConnection.tryConnection(databaseConfig);
    if (databaseConfig.type === DatabaseType.sqlite) {
      try {
        await this.checkReadWritePermission(
          SQLConnection.getSQLiteDB(databaseConfig)
        );
      } catch {
        throw new Error(
          'Cannot read or write sqlite storage file: ' +
          SQLConnection.getSQLiteDB(databaseConfig)
        );
      }
    }
  }

  /**
   * True for errors that a MySQL/MariaDB server still starting up (or not yet reachable) causes.
   * A wrong password or a missing database is not one of them: retrying would only hide the mistake.
   */
  static isTransientDatabaseError(err: unknown): boolean {
    const seen = new Set<unknown>();
    const check = (e: unknown): boolean => {
      if (typeof e !== 'object' || e === null || seen.has(e)) {
        return false;
      }
      seen.add(e);
      if ('code' in e && typeof e.code === 'string' && TRANSIENT_DATABASE_ERROR_CODES.has(e.code)) {
        return true;
      }
      // Node reports a failed connection to every address of a host as an AggregateError.
      if ('errors' in e && Array.isArray(e.errors) && e.errors.some(check)) {
        return true;
      }
      return 'cause' in e && check(e.cause);
    };
    return check(err);
  }

  /** The message, or the code of an error without one (Node's AggregateError for `localhost`). */
  static describeError(err: unknown): string {
    const message = errorMessage(err);
    if (message) {
      return message;
    }
    return typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string' ? err.code : String(err);
  }

  /**
   * Tests the database at server startup. A MySQL/MariaDB server that is still starting up
   * (for example a database container started together with this one) gets retried with a
   * growing delay, for at most `DATABASE_STARTUP_RETRY.maxTotalWaitMs`; any other error fails at once.
   */
  static async waitForDatabase(
    databaseConfig: ServerDataBaseConfig,
    deps: {
      test: (config: ServerDataBaseConfig) => Promise<void>,
      sleep: (ms: number) => Promise<void>
    } = {
      test: (config) => ConfigDiagnostics.testDatabase(config),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
    }
  ): Promise<void> {
    let waited = 0;
    let delay = DATABASE_STARTUP_RETRY.initialDelayMs;
    for (let attempt = 1; ; attempt++) {
      try {
        await deps.test(databaseConfig);
        if (attempt > 1) {
          Logger.info(LOG_TAG, `Database is reachable (attempt ${attempt}).`);
        }
        return;
      } catch (err) {
        if (databaseConfig.type !== DatabaseType.mysql ||
          !ConfigDiagnostics.isTransientDatabaseError(err) ||
          waited + delay > DATABASE_STARTUP_RETRY.maxTotalWaitMs) {
          if (attempt > 1) {
            Logger.warn(LOG_TAG, `Database is still unreachable after ${attempt} attempts.`);
          }
          throw err;
        }
        Logger.warn(LOG_TAG, `Database is not reachable yet (attempt ${attempt}): ${ConfigDiagnostics.describeError(err)}. ` +
          `Retrying in ${delay / 1000}s.`);
        await deps.sleep(delay);
        waited += delay;
        delay = Math.min(delay * 2, DATABASE_STARTUP_RETRY.maxDelayMs);
      }
    }
  }

  static async testJobsConfig(
    jobsConfig: ServerJobConfig
  ): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing jobs config');
    for (let i = 0; i < jobsConfig.scheduled.length; ++i) {
      const j = jobsConfig.scheduled[i];
      if (!JobRepository.Instance.exists(j.name)) {
        throw new Error(`Unknown Job: "${j.name}". The app does not support this job. Please remove it from the config.`);
      }
    }
  }

  static async testMetaFileConfig(
    metaFileConfig: ClientMetaFileConfig,
    config: PrivateConfigClass
  ): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing meta file config');
    if (metaFileConfig.gpx === true && config.Map.enabled === false) {
      throw new Error('*.gpx meta files are not supported without MAP');
    }
  }


  static testVideoConfig(videoConfig: ServerVideoConfig,
                         config: PrivateConfigClass): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing video config with ffmpeg test');
    return new Promise((resolve, reject) => {
      try {

        if (config.Media.Video.enabled === true) {
          if (videoConfig.transcoding.fps <= 0) {
            throw new Error('fps should be grater than 0');
          }
        }
        if (videoConfig.enabled === true) {
          const ffmpegGetter = Reflect.get(FFmpegFactory, 'get') as object;
          const ffmpegKey = `${FFmpegFactory.getFfmpegPath()}\0${FFmpegFactory.getFfprobePath()}`;
          if (ConfigDiagnostics.verifiedFfmpegKey.get(ffmpegGetter) === ffmpegKey) {
            return resolve();
          }
          const ffmpeg = FFmpegFactory.get();
          ffmpeg().getAvailableCodecs((err: Error | null) => {
            if (err) {
              return reject(
                new Error(
                  'Error accessing ffmpeg, cant find executable: ' +
                  err.toString(),
                  {cause: err}
                )
              );
            }
            ffmpeg(__dirname + '/blank.jpg').ffprobe().then(() => {
              ConfigDiagnostics.verifiedFfmpegKey.set(ffmpegGetter, ffmpegKey);
              resolve();
            }, (err2: unknown) => {
                return reject(
                  new Error(
                    'Error accessing ffmpeg-probe, cant find executable: ' +
                    String(err2),
                    {cause: err2}
                  )
                );
            });
          });
        } else {
          return resolve();
        }
      } catch (e) {
        return reject(new Error('unknown video error: ' + String(e)));
      }
    });
  }


  static async testSharp(): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing sharp package');
    const sharp = require('sharp') as typeof import('sharp');
    sharp();
  }

  static async testLogConfig(logConfig: ServerLogConfig): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing log config');
    if (!logConfig || !logConfig.file) {
      return;
    }
    const target = Logger.resolveLogFilePath(logConfig.file);
    if (fs.existsSync(target)) {
      const stat = fs.statSync(target);
      if (stat.isDirectory()) {
        throw new Error(`Log file path points to a directory: ${target}`);
      }
      await this.checkReadWritePermission(target);
      return;
    }
    let dir = path.dirname(target);
    while (!fs.existsSync(dir)) {
      const parent = path.dirname(dir);
      if (parent === dir) {
        break;
      }
      dir = parent;
    }
    await this.checkReadWritePermission(dir);
  }

  static async testTempFolder(folder: string): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing temp folder');
    await this.checkReadWritePermission(folder);
  }

  static async testImageFolder(folder: string): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing images folder');
    if (!fs.existsSync(folder)) {
      throw new Error('Images folder not exists: \'' + folder + '\'');
    }
    try {
      await fs.promises.access(folder, fs.constants.R_OK);
    } catch (err) {
      throw new Error('Error during getting read access to images folder: ' + errorMessage(err), {cause: err});
    }
  }


  static async testPhotoConfig(
    photoConfig: ServerPhotoConfig
  ): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing thumbnail config');


    if (photoConfig.personFaceMargin < 0 || photoConfig.personFaceMargin > 1) {
      throw new Error('personFaceMargin should be between 0 and 1');
    }

    if (isNaN(photoConfig.iconSize) || photoConfig.iconSize <= 0) {
      throw new Error(
        'IconSize has to be >= 0 integer, got: ' + photoConfig.iconSize
      );
    }

    if (!photoConfig.thumbnailSizes.length) {
      throw new Error('At least one thumbnail size is needed');
    }
    for (const item of photoConfig.thumbnailSizes) {
      if (isNaN(item) || item <= 0) {
        throw new Error('Thumbnail size has to be >= 0 integer, got: ' + item);
      }
    }
  }

  static async testTasksConfig(
    _task: ServerJobConfig,
    _config: PrivateConfigClass
  ): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing tasks config');
    return;
  }

  static async testFacesConfig(
    faces: ClientFacesConfig,
    config: PrivateConfigClass
  ): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing faces config');
    if (faces.enabled === true) {
      if (config.Search.enabled === false) {
        throw new Error('Faces support needs enabled search');
      }
    }
  }

  static async testSearchConfig(
    _search: ClientSearchConfig,
    _config: PrivateConfigClass
  ): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing search config');
    //nothing to check
  }

  static async testSharingConfig(
    sharing: ClientSharingConfig,
    config: PrivateConfigClass
  ): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing sharing config');
    if (
      sharing.enabled === true &&
      config.Users.authenticationRequired === false
    ) {
      throw new Error('In case of no authentication, sharing is not supported');
    }
  }

  static async testRandomPhotoConfig(
    _sharing: ClientRandomPhotoConfig,
    _config: PrivateConfigClass
  ): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing random photo config');
    //nothing to check
  }

  static async testMapConfig(map: ClientMapConfig): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing map config');
    if (map.enabled === false) {
      return;
    }
    if (
      map.mapProvider === MapProviders.Mapbox &&
      (!map.mapboxAccessToken || map.mapboxAccessToken.length === 0)
    ) {
      throw new Error('Mapbox needs a valid api key.');
    }
    if (
      map.mapProvider === MapProviders.Custom &&
      (!map.customLayers || map.customLayers.length === 0)
    ) {
      throw new Error('Custom maps need at least one valid layer');
    }
    if (map.mapProvider === MapProviders.Custom) {
      map.customLayers.forEach((l: MapLayers) => {
        if (!l.url || l.url.length === 0) {
          throw new Error('Custom maps url need to be a valid layer');
        }
      });
    }
  }

  static testNavigationLink(link: NavigationLinkConfig, what = 'NavBar link'): void {
    if (!link || !NavigationLinkTypes[link.type]) {
      throw new Error(`${what} has unknown type: ${JSON.stringify(link?.type)}`);
    }
    if (link.type === NavigationLinkTypes.search) {
      if (!link.SearchQuery) {
        throw new Error(`${what} is a search link without a search query`);
      }
      SearchQueryUtils.validateSearchQuery(link.SearchQuery, what + ' SearchQuery');
    }
    if (link.type === NavigationLinkTypes.url && (!link.url || link.url.trim().length === 0)) {
      throw new Error(`${what} is an url link without an url`);
    }
  }

  static async testNavBarConfig(navBar: NavBarConfig): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing navbar config');
    (navBar.links || []).forEach((l, i) => ConfigDiagnostics.testNavigationLink(l, `NavBar link #${i + 1} (${l.name})`));
  }

  /**
   * Drops the links that the client could not navigate to.
   * Falls back to the default links if nothing is left.
   */
  static removeInvalidNavigationLinks(navBar: NavBarConfig): void {
    const valid = (navBar.links || []).filter((l) => {
      try {
        ConfigDiagnostics.testNavigationLink(l);
        return true;
      } catch {
        return false;
      }
    });
    if (valid.length === 0) {
      const pc = ConfigClassBuilder.attachPrivateInterface(new PrivateConfigClass());
      navBar.links = pc.Gallery.NavBar.links;
      return;
    }
    navBar.links = valid;
  }

  static async testUsersConfig(config: PrivateConfigClass): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing users config');
    SearchQueryUtils.validateSearchQuery(config.Users.allowQuery, 'Media allow list');
    SearchQueryUtils.validateSearchQuery(config.Users.blockQuery, 'Media block list');
    SearchQueryUtils.validateDirectoryList(config.Users.allowDirectoryList, 'Directory allow list');
    SearchQueryUtils.validateDirectoryList(config.Users.blockDirectoryList, 'Directory block list');
  }

  static testCloudflareAccessConfig(cloudflareAccess: ServerUserCloudflareAccessConfig): void {
    Logger.debug(LOG_TAG, 'Testing Cloudflare Access config');
    CloudflareAccessAuthService.validateConfig(cloudflareAccess);
  }

  /**
   * True if the query has a directory search. In the media allow/block lists these only filter the media,
   * the directories are listed anyway (since the directory allow/block lists were added, #1205).
   */
  static hasDirectorySearch(query: SearchQueryDTO): boolean {
    if (!query) {
      return false;
    }
    if (query.type === SearchQueryTypes.directory) {
      return !!(query as TextSearch).value?.trim();
    }
    return ((query as SearchListQuery).list || []).some(q => ConfigDiagnostics.hasDirectorySearch(q));
  }

  /**
   * The media lists used to hide the directories of a directory search too. They don't anymore:
   * warn, so the admin can move them to the directory lists.
   */
  static warnDirectorySearchInMediaLists(config: PrivateConfigClass): void {
    const lists = [['Users.allowQuery', config.Users.allowQuery], ['Users.blockQuery', config.Users.blockQuery]] as const;
    for (const [name, query] of lists) {
      if (ConfigDiagnostics.hasDirectorySearch(query)) {
        NotificationManager.warning(name + ' has a directory search. It only hides the photos and videos of those folders, ' +
          'the folders are still listed. To hide folders, use Users.allowDirectoryList / Users.blockDirectoryList ' +
          '(see docs/user-guide/user-rights.md).');
      }
    }
  }

  static async testAlbumCoverConfig(settings: ServerAlbumCoverConfig): Promise<void> {
    Logger.debug(LOG_TAG, 'Testing cover config');
    SearchQueryUtils.validateSearchQuery(settings.SearchQuery, 'SearchQuery');
  }

  /**
   * Removes unsupported image formats.
   * It is possible that some OS support one or the other image formats (like macOS does with HEIC),
   * but others do not.
   * Those formats are added to the config but dynamically removed.
   * @param config
   */
  static async removeUnsupportedPhotoExtensions(config: ClientPhotoConfig): Promise<void> {
    Logger.verbose(LOG_TAG, 'Checking for supported image formats');

    const sharp = require('sharp') as typeof import('sharp');
    let text = '';
    for (const f of Object.keys(sharp.format) as (keyof typeof sharp.format)[]) {
      const format = sharp.format[f];
      text += `${f}: {\n\tid:${JSON.stringify(format.id)},\n\tinput:${JSON.stringify(format.input)},\n\toutput:${JSON.stringify(format.output)}}\n`;
    }
    Logger.silly(LOG_TAG, 'Sharp supports:\n' + text);
    Logger.silly(LOG_TAG, 'Sharp versions:' + JSON.stringify(sharp.versions));

    const rendererKey = Reflect.get(PhotoWorker, 'renderFromImage') as object;
    let formatCache = ConfigDiagnostics.photoFormatSupportCache.get(rendererKey);
    if (!formatCache) {
      formatCache = new Map<string, boolean>();
      ConfigDiagnostics.photoFormatSupportCache.set(rendererKey, formatCache);
    }

    let removedSome = false;
    let i = config.supportedFormats.length;
    while (i--) {
      const ext = config.supportedFormats[i].toLowerCase();
      const cached = formatCache.get(ext);
      if (cached !== undefined) {
        if (!cached) {
          config.supportedFormats.splice(i, 1);
          removedSome = true;
        }
        continue;
      }
      const testImage = path.join(__dirname, 'image_formats', 'test.' + ext);
      // Check if a test available for this image format.
      // if not probably because it is trivial
      if (!fs.existsSync(testImage)) {
        Logger.debug(LOG_TAG, `❕ ${ext} image format has no test. skipping.`);
        formatCache.set(ext, true);
        continue;
      }
      try {
        await PhotoWorker.renderFromImage({
            type: ThumbnailSourceType.Photo,
            mediaPath: testImage,
            size: 10,
            useLanczos3: Config.Media.Photo.useLanczos3,
            quality: Config.Media.Photo.quality,
            smartSubsample: Config.Media.Photo.smartSubsample,
          } as MediaRendererInput, true
        );
        Logger.debug(LOG_TAG, `✔️ ${ext} image formats tested successfully.`);
        formatCache.set(ext, true);
      } catch (e) {
        Logger.verbose(e);
        Logger.verbose(LOG_TAG, `❌ ${ext} image format tested failed, removing it from config.`);
        formatCache.set(ext, false);
        config.supportedFormats.splice(i, 1);
        removedSome = true;
      }
    }
    if (removedSome) {
      // the indexer reads the formats from SupportedFormats, not from the config
      SupportedFormats.init();
    }
  }

  static async testConfig(config: PrivateConfigClass): Promise<void> {

    await ConfigDiagnostics.testDatabase(config.Database);
    await ConfigDiagnostics.testLogConfig(config.Server.Log);
    await ConfigDiagnostics.testSharp();
    await ConfigDiagnostics.testTempFolder(config.Media.tempFolder);
    await ConfigDiagnostics.testVideoConfig(config.Media.Video, config);
    await ConfigDiagnostics.testMetaFileConfig(config.MetaFile, config);
    ConfigDiagnostics.testAlbumsConfig(config.Album, config);
    await ConfigDiagnostics.testImageFolder(config.Media.folder);
    await ConfigDiagnostics.testPhotoConfig(config.Media.Photo);
    await ConfigDiagnostics.testSearchConfig(config.Search, config);
    await ConfigDiagnostics.testAlbumCoverConfig(config.AlbumCover);
    await ConfigDiagnostics.testNavBarConfig(config.Gallery.NavBar);
    await ConfigDiagnostics.testFacesConfig(config.Faces, config);
    await ConfigDiagnostics.testTasksConfig(config.Jobs, config);
    await ConfigDiagnostics.testSharingConfig(config.Sharing, config);
    await ConfigDiagnostics.testUsersConfig(config);
    ConfigDiagnostics.testCloudflareAccessConfig(config.Users.cloudflareAccess);
    await ConfigDiagnostics.testRandomPhotoConfig(config.Sharing, config);
    await ConfigDiagnostics.testMapConfig(config.Map);
    await ConfigDiagnostics.testJobsConfig(config.Jobs);
  }


  /**
   * @param options.waitForDatabase retry a MySQL/MariaDB server that is still starting up
   * (server startup only: a settings save or `--run-diagnostics` should answer at once)
   */
  static async runDiagnostics(options: { waitForDatabase?: boolean } = {}): Promise<void> {

    if (process.env['NODE_ENV'] === 'debug') {
      NotificationManager.warning('You are running the application with NODE_ENV=debug. This exposes a lot of debug information that can be a security vulnerability. Set NODE_ENV=production, when you finished debugging.');
    }

    ConfigDiagnostics.warnDirectorySearchInMediaLists(Config);

    if(!global.gc){
      Logger.debug(LOG_TAG, 'Garbage collector is not available, the app won\'t be able to manually trigger it to save RAM.');
    }

    try {
      if (options.waitForDatabase) {
        await ConfigDiagnostics.waitForDatabase(Config.Database);
      } else {
        await ConfigDiagnostics.testDatabase(Config.Database);
      }
    } catch (ex) {
      Logger.warn(LOG_TAG, '[SQL error]', ConfigDiagnostics.describeError(ex));
      Logger.error(
        LOG_TAG,
        'Error during initializing SQL DB, check DB connection and settings'
      );
      process.exit(1);
    }

    try {
      await ConfigDiagnostics.testSharp();
    } catch (ex) {

      Logger.warn(
        LOG_TAG,
        '[Thumbnail hardware acceleration] module error: ',
        String(ex)
      );
      Logger.warn(
        LOG_TAG,
        'Thumbnail hardware acceleration is not possible.' +
        ' \'sharp\' node module is not found.' +
        ' Falling back temporally to JS based thumbnail generation'
      );
      process.exit(1);
    }

    try {
      await ConfigDiagnostics.testTempFolder(Config.Media.tempFolder);
    } catch (ex) {
      NotificationManager.error('Thumbnail folder error', String(ex));
      Logger.error(LOG_TAG, 'Thumbnail folder error', String(ex));
    }

    try {
      await ConfigDiagnostics.testLogConfig(Config.Server.Log);
    } catch (ex) {
      const errorText = 'Log file setting is invalid or not writable; logging only to the console. ' + ConfigDiagnostics.adjustConfigWarn;
      NotificationManager.warning(errorText, String(ex));
      Logger.warn(LOG_TAG, errorText, String(ex));
    }

    try {
      await ConfigDiagnostics.testVideoConfig(Config.Media.Video, Config);
    } catch (ex) {
      const errorText = 'Video support error, switching off..' + ConfigDiagnostics.adjustConfigWarn;
      NotificationManager.warning(errorText,
        String(ex)
      );
      Logger.warn(
        LOG_TAG,errorText,
        String(ex)
      );
      Config.Media.Video.enabled = false;
    }

    try {
      await ConfigDiagnostics.testMetaFileConfig(
        Config.MetaFile,
        Config
      );
    } catch (ex) {
      const errorText = 'Meta file support error, switching off gpx..' + ConfigDiagnostics.adjustConfigWarn;
      NotificationManager.warning(errorText,
        String(ex)
      );
      Logger.warn(
        LOG_TAG, errorText,
        String(ex)
      );
      Config.MetaFile.gpx = false;
    }

    try {
       ConfigDiagnostics.testAlbumsConfig(Config.Album, Config);
    } catch (ex) {
      const errorText = 'Albums support error, switching off..' + ConfigDiagnostics.adjustConfigWarn;
      NotificationManager.warning(errorText,
        String(ex)
      );
      Logger.warn(
        LOG_TAG, errorText,
        String(ex)
      );
      Config.Album.enabled = false;
    }

    try {
      await ConfigDiagnostics.testImageFolder(Config.Media.folder);
    } catch (ex) {
      NotificationManager.error('Images folder error', String(ex));
      Logger.error(LOG_TAG, 'Images folder error', String(ex));
    }
    try {
      await ConfigDiagnostics.testPhotoConfig(
        Config.Media.Photo
      );
    } catch (ex) {
      NotificationManager.error('Thumbnail settings error', String(ex));
      Logger.error(LOG_TAG, 'Thumbnail settings error', String(ex));
    }

    try {
      await ConfigDiagnostics.testSearchConfig(Config.Search, Config);
    } catch (ex) {
      const errorText = 'Search is not supported with these settings. Disabling temporally. ' + ConfigDiagnostics.adjustConfigWarn;
      NotificationManager.warning(errorText,
        String(ex)
      );
      Logger.warn(
        LOG_TAG, errorText,
        String(ex)
      );
      Config.Search.enabled = false;
    }

    try {
      await ConfigDiagnostics.testAlbumCoverConfig(Config.AlbumCover);
    } catch (ex) {
      const errorText = 'Cover settings are not valid, resetting search query' + ConfigDiagnostics.adjustConfigWarn;
      NotificationManager.warning(errorText,
        String(ex)
      );
      Logger.warn(
        LOG_TAG, errorText,
        String(ex)
      );
      Config.AlbumCover.SearchQuery = {
        type: SearchQueryTypes.any_text,
        value: '',
      } as TextSearch;
    }

    try {
      await ConfigDiagnostics.testNavBarConfig(Config.Gallery.NavBar);
    } catch (ex) {
      const errorText = 'Some NavBar links are not valid, they are hidden until you fix them. ' + ConfigDiagnostics.adjustConfigWarn;
      NotificationManager.warning(errorText,
        String(ex)
      );
      Logger.warn(
        LOG_TAG, errorText,
        String(ex)
      );
      ConfigDiagnostics.removeInvalidNavigationLinks(Config.Gallery.NavBar);
    }

    try {
      await ConfigDiagnostics.testFacesConfig(Config.Faces, Config);
    } catch (ex) {
      const errorText = 'Faces are not supported with these settings. Disabling temporally. ' + ConfigDiagnostics.adjustConfigWarn;
      NotificationManager.warning(errorText,
        String(ex)
      );
      Logger.warn(
        LOG_TAG, errorText,
        String(ex)
      );
      Config.Faces.enabled = false;
    }

    try {
      await ConfigDiagnostics.testTasksConfig(Config.Jobs, Config);
    } catch (ex) {
      const errorText = 'Some Tasks are not supported with these settings. Disabling temporally. ' + ConfigDiagnostics.adjustConfigWarn;
      NotificationManager.warning(errorText,
        String(ex)
      );
      Logger.warn(
        LOG_TAG, errorText,
        String(ex)
      );
      Config.Faces.enabled = false;
    }

    try {
      await ConfigDiagnostics.testSharingConfig(Config.Sharing, Config);
    } catch (ex) {
      const errorText = 'Sharing is not supported with these settings. Disabling temporally. ' + ConfigDiagnostics.adjustConfigWarn;
      NotificationManager.warning(errorText,
        String(ex)
      );
      Logger.warn(
        LOG_TAG, errorText,
        String(ex)
      );
      Config.Sharing.enabled = false;
    }

    try {
      await ConfigDiagnostics.testUsersConfig(Config);
    } catch (ex) {
      const err = String(ex);
      // The lists are kept: without them, everyone would see everything. So no adjustConfigWarn, that suggests to delete config.json.
      const errorText = 'The global allow or block lists are not valid. Users without their own lists may see an empty gallery until you fix them in the Users settings or in config.json.';
      NotificationManager.error(errorText, err);
      Logger.error(LOG_TAG, errorText, err);
    }

    try {
      ConfigDiagnostics.testCloudflareAccessConfig(Config.Users.cloudflareAccess);
    } catch (ex) {
      const err = String(ex);
      const errorText = 'Cloudflare Access settings are not valid. External tunnel requests will be rejected until fixed in Users settings or config.json.';
      NotificationManager.error(errorText, err);
      Logger.error(LOG_TAG, errorText, err);
    }

    try {
      await ConfigDiagnostics.testRandomPhotoConfig(
        Config.Sharing,
        Config
      );
    } catch (ex) {
      const errorText = 'Random Media is not supported with these settings. Disabling temporally.. ' + ConfigDiagnostics.adjustConfigWarn;
      NotificationManager.warning(
        errorText,
        String(ex)
      );
      Logger.warn(
        LOG_TAG,
        errorText,
        String(ex)
      );
      Config.Sharing.enabled = false;
    }

    try {
      await ConfigDiagnostics.testMapConfig(Config.Map);
    } catch (ex) {
      const errorText = 'Maps is not supported with these settings. Using open street maps temporally. ' + ConfigDiagnostics.adjustConfigWarn;
      NotificationManager.warning(
        errorText,
        String(ex)
      );
      Logger.warn(
        LOG_TAG,
        errorText,
        String(ex)
      );
      Config.Map.mapProvider = MapProviders.OpenStreetMap;
    }


    try {
      await ConfigDiagnostics.testJobsConfig(
        Config.Jobs,
      );
    } catch (ex) {
      const errorText = 'Jobs error. Resetting config to default for now to let the app start up. ' + ConfigDiagnostics.adjustConfigWarn;
      NotificationManager.warning(errorText,
        String(ex)
      );
      Logger.warn(
        LOG_TAG, errorText,
        String(ex)
      );
      const pc = ConfigClassBuilder.attachPrivateInterface(new PrivateConfigClass());
      Config.Jobs.scheduled = pc.Jobs.scheduled;
    }

    await this.removeUnsupportedPhotoExtensions(Config.Media.Photo);

    if(Config.Media.Photo.supportedFormats.length === 0){
      Logger.error(LOG_TAG, 'No supported image formats found. Something is off. Exiting...');
      process.exit(1);
    }


    if(Config.Media.Photo.supportedFormats.findIndex(v => v.toLowerCase() === 'jpg') === -1){
      Logger.error(LOG_TAG, 'JPG is not part of the supported image formats. Something is off. Exiting...');
      process.exit(1);
    }

  }

}
