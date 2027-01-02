import {expect} from 'chai';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import {ConfigDiagnostics} from '../../../../../src/backend/model/diagnostics/ConfigDiagnostics';
import {ProjectPath} from '../../../../../src/backend/ProjectPath';
import {DatabaseType, DirectorySearchConfig, ServerDataBaseConfig, ServerLogConfig} from '../../../../../src/common/config/private/PrivateConfig';
import {
  NavBarConfig,
  NavigationLinkConfig,
  NavigationLinkTypes
} from '../../../../../src/common/config/public/ClientConfig';
import {SearchListQuery, SearchQueryDTO, SearchQueryTypes, TextSearch} from '../../../../../src/common/entities/SearchQueryDTO';
import {TestHelper} from '../../../../TestHelper';
import {NotificationManager} from '../../../../../src/backend/model/NotifocationManager';
import {NotificationDTO} from '../../../../../src/common/entities/NotificationDTO';
import {PrivateConfigClass} from '../../../../../src/common/config/private/PrivateConfigClass';
import {Config} from '../../../../../src/common/config/private/Config';
import {SupportedFormats} from '../../../../../src/common/SupportedFormats';
import {MediaRendererInput, PhotoWorker} from '../../../../../src/backend/model/fileaccess/PhotoWorker';
import {FFmpegFactory} from '../../../../../src/backend/model/FFmpegFactory';
import {SQLConnection} from '../../../../../src/backend/model/database/SQLConnection';
import * as net from 'node:net';

declare const describe: any;
declare const it: any;
declare const beforeEach: any;
declare const afterEach: any;

describe('ConfigDiagnostics', () => {

  const validQuery = {type: SearchQueryTypes.any_text, value: 'cat'} as TextSearch;

  const navBar = (links: NavigationLinkConfig[]): NavBarConfig => {
    const nb = new NavBarConfig();
    nb.links = links;
    return nb;
  };

  describe('testNavigationLink', () => {

    it('should accept the built-in link types', () => {
      for (const t of [NavigationLinkTypes.gallery, NavigationLinkTypes.albums, NavigationLinkTypes.faces]) {
        expect(() => ConfigDiagnostics.testNavigationLink(new NavigationLinkConfig(t))).to.not.throw();
      }
    });

    it('should accept a search link with a query', () => {
      const link = new NavigationLinkConfig(NavigationLinkTypes.search, 'Cats', validQuery);
      expect(() => ConfigDiagnostics.testNavigationLink(link)).to.not.throw();
    });

    it('should reject a search link without a query (#1176)', () => {
      const link = new NavigationLinkConfig(NavigationLinkTypes.search, 'Cats');
      expect(() => ConfigDiagnostics.testNavigationLink(link)).to.throw(/without a search query/);
    });

    it('should reject a search link with an invalid query', () => {
      const link = new NavigationLinkConfig(NavigationLinkTypes.search, 'Cats', {} as SearchQueryDTO);
      expect(() => ConfigDiagnostics.testNavigationLink(link)).to.throw();
    });

    it('should reject an url link without an url', () => {
      expect(() => ConfigDiagnostics.testNavigationLink(new NavigationLinkConfig(NavigationLinkTypes.url, 'Home')))
        .to.throw(/without an url/);
      expect(() => ConfigDiagnostics.testNavigationLink(new NavigationLinkConfig(NavigationLinkTypes.url, 'Home', undefined, '  ')))
        .to.throw(/without an url/);
      expect(() => ConfigDiagnostics.testNavigationLink(new NavigationLinkConfig(NavigationLinkTypes.url, 'Home', undefined, 'github.com')))
        .to.not.throw();
    });

    it('should reject an unknown link type', () => {
      expect(() => ConfigDiagnostics.testNavigationLink({type: 99} as unknown as NavigationLinkConfig))
        .to.throw(/unknown type/);
      expect(() => ConfigDiagnostics.testNavigationLink(null!)).to.throw(/unknown type/);
    });
  });

  describe('testNavBarConfig', () => {

    it('should accept the default navbar', async () => {
      await ConfigDiagnostics.testNavBarConfig(new NavBarConfig());
    });

    it('should name the invalid link', async () => {
      const nb = navBar([
        new NavigationLinkConfig(NavigationLinkTypes.gallery),
        new NavigationLinkConfig(NavigationLinkTypes.search),
      ]);
      let error: unknown = null;
      try {
        await ConfigDiagnostics.testNavBarConfig(nb);
      } catch (e) {
        error = e;
      }
      expect(error).to.not.equal(null);
      expect(error).to.have.property('message').that.contain('NavBar link #2');
    });
  });

  describe('removeInvalidNavigationLinks', () => {

    it('should only drop the invalid links', () => {
      const nb = navBar([
        new NavigationLinkConfig(NavigationLinkTypes.search),
        new NavigationLinkConfig(NavigationLinkTypes.albums),
        new NavigationLinkConfig(NavigationLinkTypes.search, 'Cats', validQuery),
      ]);
      ConfigDiagnostics.removeInvalidNavigationLinks(nb);
      expect(nb.links.map(l => l.type)).to.deep.equal([NavigationLinkTypes.albums, NavigationLinkTypes.search]);
    });

    it('should restore the default links if none is valid (#1176)', () => {
      const nb = navBar([new NavigationLinkConfig(NavigationLinkTypes.search)]);
      ConfigDiagnostics.removeInvalidNavigationLinks(nb);
      expect(nb.links.map(l => l.type)).to.deep.equal(new NavBarConfig().links.map(l => l.type));
    });
  });

  describe('testLogConfig', () => {
    const dir = path.join(TestHelper.TMP_DIR, 'diag-log');
    const origDBFolder = ProjectPath.DBFolder;

    beforeEach(() => {
      fs.rmSync(dir, {recursive: true, force: true});
      fs.mkdirSync(dir, {recursive: true});
      ProjectPath.DBFolder = dir;
    });

    afterEach(() => {
      ProjectPath.DBFolder = origDBFolder;
      fs.rmSync(dir, {recursive: true, force: true});
    });

    it('should accept empty log file setting', async () => {
      const cfg = new ServerLogConfig();
      await ConfigDiagnostics.testLogConfig(cfg);
    });

    it('should accept a relative path inside the data folder', async () => {
      const cfg = new ServerLogConfig();
      cfg.file = path.join('logs', 'pigallery2.log');
      await ConfigDiagnostics.testLogConfig(cfg);
    });

    it('should reject a path escaping the data folder', async () => {
      const cfg = new ServerLogConfig();
      cfg.file = '../outside.log';
      let error: unknown = null;
      try {
        await ConfigDiagnostics.testLogConfig(cfg);
      } catch (e) {
        error = e;
      }
      expect(error).to.not.equal(null);
      expect(error).to.have.property('message').that.match(/escape|inside/i);
    });

    it('should reject a path pointing to an existing directory', async () => {
      const subDir = path.join(dir, 'existing-dir');
      fs.mkdirSync(subDir, {recursive: true});
      const cfg = new ServerLogConfig();
      cfg.file = 'existing-dir';
      let error: unknown = null;
      try {
        await ConfigDiagnostics.testLogConfig(cfg);
      } catch (e) {
        error = e;
      }
      expect(error).to.not.equal(null);
      expect(error).to.have.property('message').that.contain('directory');
    });
  });

  describe('warnDirectorySearchInMediaLists', () => {
    const configWith = (allowQuery: SearchQueryDTO, blockQuery: SearchQueryDTO): PrivateConfigClass =>
      ({Users: {allowQuery, blockQuery}} as unknown as PrivateConfigClass);
    const emptyQuery = {type: SearchQueryTypes.any_text, value: ''} as TextSearch;
    let saved: NotificationDTO[];

    beforeEach(() => {
      saved = NotificationManager.notifications;
      NotificationManager.notifications = [];
    });

    afterEach(() => {
      NotificationManager.notifications = saved;
    });

    it('warns when a media list hides folders with a directory search', () => {
      ConfigDiagnostics.warnDirectorySearchInMediaLists(configWith(emptyQuery, {
        type: SearchQueryTypes.OR,
        list: [validQuery, {type: SearchQueryTypes.directory, value: '/private'} as TextSearch]
      } as SearchQueryDTO));
      expect(NotificationManager.notifications.map(n => n.message)).to.have.length(1);
      expect(NotificationManager.notifications[0].message).to.contain('Users.blockQuery');
      expect(NotificationManager.notifications[0].message).to.contain('Users.blockDirectoryList');
    });

    it('does not warn for the default and non-directory media lists', () => {
      ConfigDiagnostics.warnDirectorySearchInMediaLists(configWith(emptyQuery, emptyQuery));
      ConfigDiagnostics.warnDirectorySearchInMediaLists(configWith(validQuery, {type: SearchQueryTypes.directory, value: ' '} as TextSearch));
      expect(NotificationManager.notifications).to.deep.equal([]);
    });
  });

  describe('testUsersConfig', () => {
    let origAllow: SearchQueryDTO;
    let origBlock: SearchQueryDTO;

    beforeEach(() => {
      origAllow = Config.Users.allowQuery;
      origBlock = Config.Users.blockQuery;
    });

    afterEach(() => {
      Config.Users.allowQuery = origAllow;
      Config.Users.blockQuery = origBlock;
    });

    const empty = {type: SearchQueryTypes.any_text, value: ''} as TextSearch;
    const or = (...list: SearchQueryDTO[]): SearchListQuery => ({type: SearchQueryTypes.OR, list});

    it('should accept the default, an empty and a valid allow and block query', async () => {
      await ConfigDiagnostics.testUsersConfig(Config);
      for (const key of ['allowQuery', 'blockQuery'] as const) {
        for (const q of [empty, validQuery, or(validQuery, {type: SearchQueryTypes.keyword, value: 'dog'} as TextSearch)]) {
          Config.Users[key] = q;
          await ConfigDiagnostics.testUsersConfig(Config);
        }
      }
    });

    it('should refuse an allow or block query with empty brackets', async () => {
      for (const [key, name] of [['allowQuery', 'Media allow list'], ['blockQuery', 'Media block list']] as const) {
        for (const q of [or(), or(validQuery, empty), or(validQuery, or())]) {
          Config.Users[key] = q;
          let err: unknown = null;
          try {
            await ConfigDiagnostics.testUsersConfig(Config);
          } catch (e) {
            err = e;
          }
          expect(err, key + JSON.stringify(q)).to.be.instanceOf(Error);
          expect((err as Error).message, key + JSON.stringify(q)).to.contain(name);
        }
        Config.Users[key] = empty;
      }
    });

    it('should keep the broken global allow and block lists and notify the admins during runDiagnostics', async () => {
      const savedNotifications = NotificationManager.notifications;
      const savedDbType = Config.Database.type;
      const savedDbFolder = Config.Database.dbFolder;
      const savedTempFolder = Config.Media.tempFolder;
      const savedPhotoFormats = [...Config.Media.Photo.supportedFormats];
      const savedVideoEnabled = Config.Media.Video.enabled;
      const savedGpx = Config.MetaFile.gpx;
      const savedAlbumEnabled = Config.Album.enabled;
      const savedSearchEnabled = Config.Search.enabled;
      const savedFacesEnabled = Config.Faces.enabled;
      const savedSharingEnabled = Config.Sharing.enabled;
      const savedMapProvider = Config.Map.mapProvider;
      const savedAllowDir = Config.Users.allowDirectoryList;
      const savedBlockDir = Config.Users.blockDirectoryList;
      const listNotifications = (): NotificationDTO[] =>
        NotificationManager.notifications.filter(n => n.message.includes('allow or block lists'));

      try {
        NotificationManager.notifications = [];
        Config.Database.type = DatabaseType.sqlite;
        Config.Database.dbFolder = TestHelper.TMP_DIR;
        Config.Media.tempFolder = path.join(TestHelper.TMP_DIR, 'tmp');
        fs.mkdirSync(Config.Media.tempFolder, {recursive: true});
        ProjectPath.reset();

        const before = listNotifications().length;
        await ConfigDiagnostics.runDiagnostics();
        expect(listNotifications().length).to.equal(before);

        const query: SearchListQuery = {type: SearchQueryTypes.OR, list: [validQuery, {type: SearchQueryTypes.AND, list: []} as SearchListQuery]};
        for (const [key, value, name] of [
          ['allowQuery', query, 'Media allow list'],
          ['blockQuery', query, 'Media block list'],
          ['allowDirectoryList', [new DirectorySearchConfig('')], 'Directory allow list'],
          ['blockDirectoryList', [new DirectorySearchConfig('')], 'Directory block list']
        ] as const) {
          Config.Users.allowQuery = empty;
          Config.Users.blockQuery = empty;
          Config.Users.allowDirectoryList = [];
          Config.Users.blockDirectoryList = [];
          Object.assign(Config.Users, {[key]: value});
          const saved = JSON.stringify(Config.Users[key]);
          const count = listNotifications().length;

          await ConfigDiagnostics.runDiagnostics();

          // without the list, everyone would see everything
          expect(JSON.stringify(Config.Users[key]), key).to.equal(saved);
          expect(listNotifications().length, key).to.equal(count + 1);
          expect(listNotifications().pop()!.details, key).to.contain(name);
        }
      } finally {
        Config.Users.allowDirectoryList = savedAllowDir;
        Config.Users.blockDirectoryList = savedBlockDir;
        Config.Database.type = savedDbType;
        Config.Database.dbFolder = savedDbFolder;
        Config.Media.tempFolder = savedTempFolder;
        Config.Media.Photo.supportedFormats = savedPhotoFormats;
        SupportedFormats.init();
        Config.Media.Video.enabled = savedVideoEnabled;
        Config.MetaFile.gpx = savedGpx;
        Config.Album.enabled = savedAlbumEnabled;
        Config.Search.enabled = savedSearchEnabled;
        Config.Faces.enabled = savedFacesEnabled;
        Config.Sharing.enabled = savedSharingEnabled;
        Config.Map.mapProvider = savedMapProvider;
        ProjectPath.reset();
        await SQLConnection.close();
        NotificationManager.notifications = savedNotifications;
      }
    });
  });

  describe('removeUnsupportedPhotoExtensions', () => {
    let photoFormats: string[];
    let videoFormats: string[];
    let transcoded: string[];
    let render: typeof PhotoWorker.renderFromImage;

    beforeEach(() => {
      photoFormats = Config.Media.Photo.supportedFormats;
      videoFormats = Config.Media.Video.supportedFormats;
      transcoded = Config.Media.Video.supportedFormatsWithTranscoding;
      render = PhotoWorker.renderFromImage;
    });

    afterEach(() => {
      PhotoWorker.renderFromImage = render;
      Config.Media.Photo.supportedFormats = photoFormats;
      Config.Media.Video.supportedFormats = videoFormats;
      Config.Media.Video.supportedFormatsWithTranscoding = transcoded;
      SupportedFormats.init();
    });

    it('stops indexing a photo format that sharp cannot decode', async () => {
      Config.Media.Photo.supportedFormats = ['jpg', 'png', 'heic'];
      SupportedFormats.init();
      PhotoWorker.renderFromImage = (input: MediaRendererInput) =>
        input.mediaPath.endsWith('.heic') ? Promise.reject(new Error('no decoder')) : Promise.resolve();

      await ConfigDiagnostics.removeUnsupportedPhotoExtensions(Config.Media.Photo);

      expect(Config.Media.Photo.supportedFormats).to.deep.equal(['jpg', 'png']);
      expect(SupportedFormats.Photos).to.not.include('heic');
      expect(SupportedFormats.WithDots.Photos).to.not.include('.heic');
    });

    it('keeps JPEG XL exactly when the installed libvips can decode it (real probe)', async function(this: Mocha.Context) {
      this.timeout(60000);

      const sharp = require('sharp') as {format: Record<string, {input: {file: boolean}}>};
      const canDecode = sharp.format['jxl']?.input?.file === true;
      Config.Media.Photo.supportedFormats = ['jpg', 'jxl'];
      SupportedFormats.init();

      await ConfigDiagnostics.removeUnsupportedPhotoExtensions(Config.Media.Photo);

      expect(Config.Media.Photo.supportedFormats).to.deep.equal(canDecode ? ['jpg', 'jxl'] : ['jpg']);
      expect(SupportedFormats.Photos.includes('jxl')).to.equal(canDecode);
    });

    it('caches format probes per renderer and re-probes when the renderer changes', async () => {
      const probed: string[] = [];
      PhotoWorker.renderFromImage = (input: MediaRendererInput) => {
        probed.push(path.basename(input.mediaPath));
        return input.mediaPath.endsWith('.heic') ? Promise.reject(new Error('no decoder')) : Promise.resolve();
      };

      Config.Media.Photo.supportedFormats = ['jpg', 'heic'];
      await ConfigDiagnostics.removeUnsupportedPhotoExtensions(Config.Media.Photo);
      expect(Config.Media.Photo.supportedFormats).to.deep.equal(['jpg']);
      expect(probed).to.deep.equal(['test.heic', 'test.jpg']);

      // Re-running with the same renderer reuses the cached probe results without calling sharp again.
      Config.Media.Photo.supportedFormats = ['jpg', 'heic'];
      await ConfigDiagnostics.removeUnsupportedPhotoExtensions(Config.Media.Photo);
      expect(Config.Media.Photo.supportedFormats).to.deep.equal(['jpg']);
      expect(probed).to.deep.equal(['test.heic', 'test.jpg']);

      // Replacing the renderer invalidates the cache and probes with the new function.
      const probedSecond: string[] = [];
      PhotoWorker.renderFromImage = (input: MediaRendererInput) => {
        probedSecond.push(path.basename(input.mediaPath));
        return Promise.resolve();
      };
      Config.Media.Photo.supportedFormats = ['jpg', 'heic'];
      await ConfigDiagnostics.removeUnsupportedPhotoExtensions(Config.Media.Photo);
      expect(Config.Media.Photo.supportedFormats).to.deep.equal(['jpg', 'heic']);
      expect(probedSecond).to.deep.equal(['test.heic', 'test.jpg']);
    });

    it('does not list the transcoded video formats twice after a re-init', () => {
      SupportedFormats.init();
      SupportedFormats.init();
      const expected = Config.Media.Video.supportedFormats.concat(Config.Media.Video.supportedFormatsWithTranscoding);
      expect(SupportedFormats.Videos).to.deep.equal(expected);
      expect(new Set(SupportedFormats.WithDots.Videos).size).to.equal(SupportedFormats.WithDots.Videos.length);
    });
  });

  describe('testVideoConfig', () => {
    let origGet: typeof FFmpegFactory.get;
    let origFfmpegPath: string;
    let origFfprobePath: string;

    beforeEach(() => {
      origGet = Reflect.get(FFmpegFactory, 'get') as typeof FFmpegFactory.get;
      origFfmpegPath = FFmpegFactory.getFfmpegPath();
      origFfprobePath = FFmpegFactory.getFfprobePath();
    });

    afterEach(() => {
      FFmpegFactory.get = origGet;
      FFmpegFactory.setFfmpegPath(origFfmpegPath);
      FFmpegFactory.setFfprobePath(origFfprobePath);
    });

    it('caches a successful probe for the same binary paths and re-probes on path change or failure', async () => {
      let codecChecks = 0;
      let probeChecks = 0;
      let shouldFail = false;

      FFmpegFactory.get = (() => {
        return () => ({
          getAvailableCodecs: (cb: (err: Error | null) => void) => {
            codecChecks++;
            cb(shouldFail ? new Error('missing ffmpeg') : null);
          },
          ffprobe: () => {
            probeChecks++;
            return Promise.resolve();
          },
        });
      }) as unknown as typeof FFmpegFactory.get;

      const cfg = new PrivateConfigClass();
      cfg.Media.Video.enabled = true;

      FFmpegFactory.setFfmpegPath('/fake/ffmpeg-a');
      FFmpegFactory.setFfprobePath('/fake/ffprobe-a');
      await ConfigDiagnostics.testVideoConfig(cfg.Media.Video, cfg);
      expect(codecChecks).to.equal(1);
      expect(probeChecks).to.equal(1);

      // Same factory + binary paths hits the cache.
      await ConfigDiagnostics.testVideoConfig(cfg.Media.Video, cfg);
      expect(codecChecks).to.equal(1);
      expect(probeChecks).to.equal(1);

      // Changing the binary path invalidates the cache; failures are never cached.
      shouldFail = true;
      FFmpegFactory.setFfmpegPath('/fake/ffmpeg-b');
      const err = await ConfigDiagnostics.testVideoConfig(cfg.Media.Video, cfg).then((): unknown => null, (e: unknown) => e);
      expect(err).to.be.instanceOf(Error);
      expect(codecChecks).to.equal(2);
      expect(probeChecks).to.equal(1);

      // Retrying the same path after fixing the failure probes again and succeeds.
      shouldFail = false;
      await ConfigDiagnostics.testVideoConfig(cfg.Media.Video, cfg);
      expect(codecChecks).to.equal(3);
      expect(probeChecks).to.equal(2);
    });
  });

  describe('testImageFolder', () => {
    // in the OS temp folder: chmod has no effect on some file systems the repo may be on
    const dir = path.join(os.tmpdir(), 'pg-diag-images-' + process.pid);

    beforeEach(() => {
      fs.rmSync(dir, {recursive: true, force: true});
      fs.mkdirSync(dir, {recursive: true});
    });

    afterEach(() => {
      fs.chmodSync(dir, 0o755);
      fs.rmSync(dir, {recursive: true, force: true});
    });

    it('accepts a readable folder', async () => {
      await ConfigDiagnostics.testImageFolder(dir);
    });

    it('rejects a missing folder with an error', async () => {
      const err = await ConfigDiagnostics.testImageFolder(path.join(dir, 'missing')).then((): unknown => null, (e: unknown) => e);
      expect(err).to.be.instanceOf(Error);
      expect((err as Error).message).to.contain('Images folder not exists');
    });

    it('waits for the read access check', async function(this: Mocha.Context) {
      if (process.getuid?.() === 0) {
        this.skip(); // root can read anything
      }
      fs.chmodSync(dir, 0o000);
      const err = await ConfigDiagnostics.testImageFolder(dir).then((): unknown => null, (e: unknown) => e);
      expect(err).to.be.instanceOf(Error);
      expect((err as Error).message).to.contain('read access');
    });
  });

  describe('waitForDatabase (FI4)', () => {

    const dbConfig = (type: DatabaseType): ServerDataBaseConfig => {
      const c = new ServerDataBaseConfig();
      c.type = type;
      return c;
    };
    const codeError = (code: string): Error => Object.assign(new Error(code), {code});

    // Fails `failures` times with `error`, then succeeds; records the delays instead of sleeping.
    const fakeDb = (failures: number, error: () => unknown) => {
      const calls = {tests: 0, sleeps: [] as number[]};
      return {
        calls,
        deps: {
          test: async () => {
            calls.tests++;
            if (calls.tests <= failures) {
              throw error();
            }
          },
          sleep: async (ms: number) => {
            calls.sleeps.push(ms);
          }
        }
      };
    };

    it('connects after MySQL comes up, with a growing delay', async () => {
      const db = fakeDb(5, () => codeError('ECONNREFUSED'));
      await ConfigDiagnostics.waitForDatabase(dbConfig(DatabaseType.mysql), db.deps);
      expect(db.calls.tests).to.equal(6);
      expect(db.calls.sleeps).to.deep.equal([1000, 2000, 4000, 8000, 10000]);
    });

    it('gives up after about a minute with the last error', async () => {
      const db = fakeDb(Infinity, () => codeError('ECONNREFUSED'));
      let err: unknown;
      try {
        await ConfigDiagnostics.waitForDatabase(dbConfig(DatabaseType.mysql), db.deps);
      } catch (e) {
        err = e;
      }
      expect((err as {code: string}).code).to.equal('ECONNREFUSED');
      expect(db.calls.sleeps).to.deep.equal([1000, 2000, 4000, 8000, 10000, 10000, 10000, 10000]);
      expect(db.calls.tests).to.equal(9);
    });

    it('fails at once on a wrong password or a missing database', async () => {
      for (const code of ['ER_ACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR']) {
        const db = fakeDb(Infinity, () => codeError(code));
        let err: unknown;
        try {
          await ConfigDiagnostics.waitForDatabase(dbConfig(DatabaseType.mysql), db.deps);
        } catch (e) {
          err = e;
        }
        expect((err as {code: string}).code).to.equal(code);
        expect(db.calls.tests).to.equal(1);
        expect(db.calls.sleeps).to.deep.equal([]);
      }
    });

    it('does not retry SQLite', async () => {
      const db = fakeDb(Infinity, () => codeError('ECONNREFUSED'));
      let err: unknown;
      try {
        await ConfigDiagnostics.waitForDatabase(dbConfig(DatabaseType.sqlite), db.deps);
      } catch (e) {
        err = e;
      }
      expect(err).to.be.instanceOf(Error);
      expect(db.calls.tests).to.equal(1);
    });

    it('finds the code in an AggregateError or a cause', () => {
      expect(ConfigDiagnostics.isTransientDatabaseError(
        new AggregateError([codeError('ECONNREFUSED'), codeError('ECONNREFUSED')]))).to.equal(true);
      expect(ConfigDiagnostics.isTransientDatabaseError(
        new Error('wrapped', {cause: codeError('ETIMEDOUT')}))).to.equal(true);
      expect(ConfigDiagnostics.isTransientDatabaseError(new Error('no code'))).to.equal(false);
      expect(ConfigDiagnostics.isTransientDatabaseError(null)).to.equal(false);
    });

    it('treats the real driver error of a closed MySQL port as transient', async () => {
      // a port that was free a moment ago: nothing listens there
      const port = await new Promise<number>((resolve) => {
        const srv = net.createServer().listen(0, '127.0.0.1', () => {
          const p = (srv.address() as net.AddressInfo).port;
          srv.close(() => resolve(p));
        });
      });
      for (const host of ['127.0.0.1', 'localhost']) {
        const c = dbConfig(DatabaseType.mysql);
        c.mysql!.host = host;
        c.mysql!.port = port;
        c.mysql!.username = 'nobody';
        let err: unknown;
        try {
          await SQLConnection.tryConnection(c);
        } catch (e) {
          err = e;
        }
        expect(err, host).to.not.equal(undefined);
        expect(ConfigDiagnostics.isTransientDatabaseError(err), host + ': ' + String(err)).to.equal(true);
        expect(ConfigDiagnostics.describeError(err), host).to.contain('ECONNREFUSED');
      }
    });
  });
});
