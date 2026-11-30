import {Config} from '../../../../src/common/config/private/Config';
import {Server} from '../../../../src/backend/server';
import * as path from 'node:path';
import * as fs from 'node:fs';
import * as http from 'node:http';
import {AddressInfo} from 'node:net';
import {once} from 'node:events';
import {mock} from 'node:test';
import * as chai from 'chai';
import {expect} from 'chai';
import {default as chaiHttp, request} from 'chai-http';
import AdmZip from 'adm-zip';
import {DBTestHelper} from '../../DBTestHelper';
import {TestHelper} from '../../../TestHelper';
import {ProjectPath} from '../../../../src/backend/ProjectPath';
import {ObjectManagers} from '../../../../src/backend/model/ObjectManagers';
import {ErrorCodes} from '../../../../src/common/entities/Error';
import {RateLimiter} from '../../../../src/backend/middlewares/RateLimiter';
import {SearchQueryDTO, SearchQueryTypes, TextSearch, TextSearchQueryMatchTypes} from '../../../../src/common/entities/SearchQueryDTO';
import {SafePath} from '../../../../src/backend/model/fileaccess/SafePath';
import {Logger} from '../../../../src/backend/Logger';

process.env['NODE_ENV'] = 'test';
chai.should();
chai.use(chaiHttp);

// to help WebStorm to handle the test cases
declare let describe: any;

/**
 * Downloading a single file and a zip (#1311, CUJ 19 and 32).
 * What a restricted user may download is checked in ProjectionLeak.spec.ts (original files, zip and random).
 */
const tmpDescribe = describe;
describe = DBTestHelper.describe();

describe('Gallery downloads', (sqlHelper: DBTestHelper) => {
  describe = tmpDescribe;

  const assets = path.join(__dirname, '../../assets');
  // accents, spaces and punctuation in the folder and file names
  const DIR = 'Árvíztűrő tükörfúrógép, 2024';
  const FILES: Record<string, string> = {
    'árvíztűrő tükörfúrógép.jpg': 'exiftool.jpg',
    'Árvíztűrő (1).jpg': 'wild-1-small.jpg',
    'my video.mp4': 'video.mp4',
  };
  const SUB_DIR = 'subfolder';
  const SUB_FILE = 'árvíztűrő.jpg';
  const DELETED = 'deleted photo.jpg';

  let galleryFolder: string;
  let server: Server;

  const createGallery = (): void => {
    fs.mkdirSync(path.join(galleryFolder, DIR, SUB_DIR), {recursive: true});
    for (const [name, source] of Object.entries(FILES)) {
      fs.copyFileSync(path.join(assets, source), path.join(galleryFolder, DIR, name));
    }
    fs.copyFileSync(path.join(assets, 'wild-2-small.jpg'), path.join(galleryFolder, DIR, SUB_DIR, SUB_FILE));
    fs.copyFileSync(path.join(assets, 'old_photo.jpg'), path.join(galleryFolder, DIR, DELETED));
  };

  before(async () => {
    // the zips count against the zip rate limit
    RateLimiter.reset();
    await sqlHelper.initDB();
    // initDB removes the tmp folder, so the gallery is created after it
    galleryFolder = path.join(TestHelper.TMP_DIR, 'download-gallery');
    createGallery();
    Config.Users.authenticationRequired = false;
    Config.Gallery.NavBar.enableDownloadZip = true;
    Config.Search.enabled = true;
    Config.Media.Video.enabled = true;
    Config.Media.folder = galleryFolder;
    Config.Media.tempFolder = path.join(TestHelper.TMP_DIR, 'download-temp');
    ProjectPath.reset();
    server = new Server(false);
    await server.onStarted.wait();

    const om = ObjectManagers.getInstance();
    await om.IndexingManager.indexDirectory(DIR, true);
    await om.IndexingManager.indexDirectory(path.join(DIR, SUB_DIR), true);
    // deleted from the disk after indexing: still in the DB until the next reindexing
    fs.unlinkSync(path.join(galleryFolder, DIR, DELETED));
  });

  after(async () => {
    await sqlHelper.clearDB();
    // initDB() reloads the rest of the config; later suites expect a login
    Config.Users.authenticationRequired = true;
    RateLimiter.reset();
  });

  interface Response {
    status: number;
    headers: Record<string, string>;
    body: Buffer;
  }

  const get = (url: string): Promise<Response> =>
    request.execute(server.Server).get(Config.Server.apiPath + url)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }) as unknown as Promise<Response>;

  const fileUrl = (...parts: string[]): string => '/gallery/content/' + parts.map(encodeURIComponent).join('/');
  const zipUrl = (query: SearchQueryDTO): string => '/gallery/zip/' + encodeURIComponent(JSON.stringify(query));
  // the query the zip button of a folder sends (see navigator.gallery.component.ts)
  const folderQuery = (dir: string): TextSearch => ({
    type: SearchQueryTypes.directory,
    matchType: TextSearchQueryMatchTypes.exact_match,
    value: './' + dir
  });

  describe('original file', () => {

    for (const [name, source] of Object.entries(FILES)) {
      it('should serve "' + name + '" unchanged (accents and spaces in the folder and file name)', async () => {
        const res = await get(fileUrl(DIR, name));

        res.should.have.status(200);
        expect(res.headers['content-type']).to.not.contain('application/json');
        expect(res.body.equals(fs.readFileSync(path.join(assets, source))), 'the original file').to.be.true;
      });
    }

    it('should answer 404 with a JSON error for a file that was deleted from disk but is still in the DB', async () => {
      const res = await get(fileUrl(DIR, DELETED));

      res.should.have.status(404);
      expect(res.headers['content-type']).to.contain('application/json');
      expect(JSON.parse(res.body.toString('utf8')).error.code, 'error in the body').to.equal(ErrorCodes.PATH_ERROR);
    });
  });

  describe('zip', () => {

    it('should zip exactly the media of the folder, with their original names', async () => {
      // the deleted file is still in the DB, so it is left out of this folder's zip with a query on its name
      const res = await get(zipUrl({
        type: SearchQueryTypes.AND,
        list: [folderQuery(DIR), {type: SearchQueryTypes.file_name, value: DELETED, negate: true} as TextSearch]
      } as SearchQueryDTO));

      res.should.have.status(200);
      expect(res.headers['content-type']).to.equal('application/zip');
      expect(res.headers['content-disposition']).to.match(/^attachment; filename="?SearchResults\.zip"?$/);
      const entries = new AdmZip(res.body).getEntries();
      // no subfolder content, no folders
      expect(entries.map(e => e.entryName).sort()).to.deep.equal(Object.keys(FILES).sort());
      for (const e of entries) {
        expect(e.getData().equals(fs.readFileSync(path.join(assets, FILES[e.entryName]))), e.entryName).to.be.true;
      }
    });

    it('should zip the subfolder with its non-ASCII file name', async () => {
      const res = await get(zipUrl(folderQuery(DIR + '/' + SUB_DIR)));

      res.should.have.status(200);
      expect(new AdmZip(res.body).getEntries().map(e => e.entryName)).to.deep.equal([SUB_FILE]);
    });

    it('should still zip the other files when a file of the folder was deleted from disk', async () => {
      const res = await get(zipUrl(folderQuery(DIR)));

      res.should.have.status(200);
      expect(res.headers['content-type']).to.equal('application/zip');
      expect(new AdmZip(res.body).getEntries().map(e => e.entryName).sort()).to.deep.equal(Object.keys(FILES).sort());
    });

    // the folder's files without the one deleted before the download
    const presentFilesQuery = (): SearchQueryDTO => ({
      type: SearchQueryTypes.AND,
      list: [folderQuery(DIR), {type: SearchQueryTypes.file_name, value: DELETED, negate: true} as TextSearch]
    } as SearchQueryDTO);

    it('should skip a file that is deleted while the zip is written', async () => {
      const gone = 'my video.mp4';
      const resolveExisting = SafePath.resolveExisting.bind(SafePath);
      // the file passes the existence check, then is gone when the archive reads it
      const safePath = mock.method(SafePath, 'resolveExisting', async (baseDir: string, untrustedPath: string) => {
        const resolved = await resolveExisting(baseDir, untrustedPath);
        return path.basename(resolved) === gone ? resolved + '.deleted' : resolved;
      });
      const loggedError = mock.method(Logger, 'error');
      try {
        const res = await get(zipUrl(presentFilesQuery()));

        res.should.have.status(200);
        expect(new AdmZip(res.body).getEntries().map(e => e.entryName).sort())
          .to.deep.equal(Object.keys(FILES).filter(f => f !== gone).sort());
        await new Promise(setImmediate);
        expect(loggedError.mock.calls.map(c => c.arguments.join(' '))).to.deep.equal([]);
      } finally {
        loggedError.mock.restore();
        safePath.mock.restore();
      }
    });

    it('should stop adding files when the client leaves during the download (AUD11)', async () => {
      const resolveExisting = SafePath.resolveExisting.bind(SafePath);
      let clientLeft = (): void => undefined;
      const left = new Promise<void>((resolve) => clientLeft = resolve);
      let calls = 0;
      // the second file is looked up only after the client has left
      const safePath = mock.method(SafePath, 'resolveExisting', async (baseDir: string, untrustedPath: string) => {
        if (++calls > 1) {
          await left;
        }
        return resolveExisting(baseDir, untrustedPath);
      });
      const loggedError = mock.method(Logger, 'error');
      const httpServer = server.Server.listen(0, '127.0.0.1');
      try {
        await once(httpServer, 'listening');
        const port = (httpServer.address() as AddressInfo).port;
        await new Promise<void>((resolve, reject) => {
          const req = http.get({host: '127.0.0.1', port, agent: false, path: Config.Server.apiPath + zipUrl(presentFilesQuery())}, (res) => {
            if (res.statusCode !== 200) {
              reject(new Error('status ' + res.statusCode));
            }
            // the first file is on its way: leave
            res.once('data', () => {
              req.destroy();
              resolve();
            });
          });
          req.on('error', () => undefined);
        });
        // closes once the server has seen the connection end
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
        clientLeft();
        await new Promise((resolve) => setTimeout(resolve, 100));

        expect(calls, 'files looked up for the zip').to.equal(2);
        expect(loggedError.mock.calls.map(c => c.arguments.join(' '))).to.deep.equal([]);
        // the server still answers
        const res = await get(zipUrl(folderQuery(DIR + '/' + SUB_DIR)));
        res.should.have.status(200);
      } finally {
        clientLeft();
        if (httpServer.listening) {
          httpServer.close();
        }
        loggedError.mock.restore();
        safePath.mock.restore();
      }
    });
  });
});
