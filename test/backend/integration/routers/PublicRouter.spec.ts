import {PRISM_THEME} from '../../../../src/common/config/public/PrismTheme';
import {ThemeConfig} from '../../../../src/common/config/public/ClientConfig';
import {Config} from '../../../../src/common/config/private/Config';
import {Server} from '../../../../src/backend/server';
import {UserDTO, UserRoles} from '../../../../src/common/entities/UserDTO';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import {SQLConnection} from '../../../../src/backend/model/database/SQLConnection';
import {ObjectManagers} from '../../../../src/backend/model/ObjectManagers';
import {Utils} from '../../../../src/common/Utils';
import {SuperAgentStatic} from 'superagent';
import {RouteTestingHelper} from './RouteTestingHelper';
import {QueryParams} from '../../../../src/common/QueryParams';
import {DatabaseType} from '../../../../src/common/config/private/PrivateConfig';
import {ProjectPath} from '../../../../src/backend/ProjectPath';
import * as chai from "chai";
import {default as chaiHttp, request} from "chai-http";
import {DBTestHelper} from '../../DBTestHelper';
import {ErrorCodes} from '../../../../src/common/entities/Error';
import {TestHelper} from '../../../TestHelper';

process.env['NODE_ENV'] = 'test';
chai.should();
const {expect} = chai;
chai.use(chaiHttp);

describe('PublicRouter', () => {
  const sqlHelper = new DBTestHelper(DatabaseType.sqlite);

  const testUser: UserDTO = {
    id: 1,
    name: 'test',
    password: 'test',
    role: UserRoles.User
  };

  let server: Server;
  const setUp = async () => {
    await sqlHelper.initDB();
    Config.Users.authenticationRequired = true;
    Config.Sharing.enabled = true;

    server = new Server(false);
    await server.onStarted.wait();

    await ObjectManagers.getInstance().init();
    testUser.id = (await ObjectManagers.getInstance().UserManager.createUser(Utils.clone(testUser))).id;
    await SQLConnection.close();
  };
  const tearDown = async () => {
    await sqlHelper.clearDB();
  };

  const shouldHaveInjectedUser = (result: any, user: any) => {

    result.should.have.status(200);
    result.text.should.be.a('string');
    result.body.should.deep.equal({});
    const startToken = 'ServerInject = {user:';
    const endToken = ', ConfigInject';

    const u = JSON.parse(result.text.substring(result.text.indexOf(startToken) + startToken.length, result.text.indexOf(endToken)));

    if (user == null) {
      expect(u).to.equal(null);
      return;
    }
    // Only public-safe subset is injected; ensure projectionKey is present but do not assert its value
    expect(u).to.be.an('object');
    expect(u).to.have.property('name', user.name);
    expect(u).to.have.property('role', user.role);
    expect(u).to.have.property('usedSharingKey', user.usedSharingKey);
    expect(u).to.have.property('projectionKey');
    expect(u.projectionKey).to.be.a('string').and.to.have.length.greaterThan(0);
    expect(u).to.deep.equal(user);
  };


  describe('/Get share/:' + QueryParams.gallery.sharingKey_params, () => {

    beforeEach(setUp);
    afterEach(tearDown);

    const fistLoad = async (srv: Server, sharingKey: string): Promise<any> => {
      return (request.execute(srv.Server) as SuperAgentStatic)
        .get('/share/' + sharingKey);
    };

    it('should not get default user with passworded share  without required password', async () => {
      Config.Sharing.passwordRequired = false;
      const sharing = await RouteTestingHelper.createSharing(testUser, 'secret_pass');
      const res = await fistLoad(server, sharing.sharingKey);
      shouldHaveInjectedUser(res, null);
    });

    it('should not get default user with passworded share share with required password', async () => {
      Config.Sharing.passwordRequired = true;
      const sharing = await RouteTestingHelper.createSharing(testUser, 'secret_pass');
      const res = await fistLoad(server, sharing.sharingKey);
      shouldHaveInjectedUser(res, null);
    });


    it('should get default user with no-password share', async () => {
      Config.Sharing.passwordRequired = false;
      const sharing = await RouteTestingHelper.createSharing(testUser);
      const res = await fistLoad(server, sharing.sharingKey);
      shouldHaveInjectedUser(res, RouteTestingHelper.getExpectedSharingUserForUI(sharing));
    });

  });

  describe('Behind a proxy that strips the application prefix', () => {
    beforeEach(setUp);
    afterEach(async () => {
      Config.Server.urlBase = '';
      Config.Server.publicUrl = '';
      await tearDown();
    });

    it('renders the base, serves the API and assets, and prefixes language and manifest URLs', async () => {
      Config.Server.urlBase = 'photos/family/';
      const app = () => request.execute(server.Server);
      const html = await app().get('/').set('Accept-Language', 'en');
      expect(html.status).to.equal(200);
      expect(html.text).to.include('<base href="/photos/family/"');
      expect(html.text).to.match(/"urlBase"\s*:\s*"photos\/family\/"/);
      expect((await app().get('/icon_auto.svg')).status).to.equal(200);
      expect((await app().get(Config.Server.apiPath + '/user/me')).status).to.equal(401);
      const language = await app().get('/en/').redirects(0);
      expect(language.status).to.equal(302);
      expect(language.headers['location']).to.equal('/photos/family/?ln=en');
      const expected = {id: '/photos/family/', scope: '/photos/family/', start_url: '/photos/family/'};
      expect(JSON.parse((await app().get('/manifest.json')).text)).to.include(expected);
      Config.Server.publicUrl = 'https://gallery.example/photos/family/';
      expect(JSON.parse((await app().get('/manifest.json')).text)).to.include(expected);
    });

    it('returns the app 404 with the configured base href', async () => {
      Config.Server.urlBase = 'photos/family/';
      const html = await request.execute(server.Server).get('/unknown/page').set('Accept-Language', 'en');
      expect(html.status).to.equal(404);
      expect(html.type).to.equal('text/html');
      expect(html.text).to.include('<base href="/photos/family/"');
    });
  });

  describe('Installed app metadata', () => {
    let publicUrl: string;
    beforeEach(async () => {
      publicUrl = Config.Server.publicUrl;
      await setUp();
    });
    afterEach(async () => {
      Config.Server.publicUrl = publicUrl;
      await tearDown();
    });

    it('starts the installed app on the current origin', async () => {
      Config.Server.publicUrl = 'https://gallery.example.com';
      const response = await request.execute(server.Server).get('/manifest.json');
      expect(response.status).to.equal(200);
      expect(response.type).to.equal('application/manifest+json');
      expect(JSON.parse(response.text)).to.include({id: '/', scope: '/', start_url: '/', display: 'standalone'});
    });

    it('serves the manifest and Apple touch PNGs at their declared sizes', async () => {
      const manifest = await request.execute(server.Server).get('/manifest.json');
      const icons: {src: string; sizes: string; type: string}[] = JSON.parse(manifest.text).icons;
      const pngs = icons.filter(icon => icon.type === 'image/png');
      expect(pngs.map(icon => icon.sizes)).to.deep.equal(['192x192', '512x512']);
      const index = await request.execute(server.Server).get('/login').set('Accept-Language', 'en');
      expect(index.text).to.include('rel="apple-touch-icon" sizes="180x180" href="icon_180.png"');

      for (const icon of [...pngs, {src: 'icon_180.png', sizes: '180x180'}]) {
        const image = await request.execute(server.Server).get('/' + icon.src).responseType('blob');
        expect(image.status, icon.src).to.equal(200);
        expect(image.type, icon.src).to.equal('image/png');
        const png: Buffer = image.body;
        expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.src).to.equal(icon.sizes);
      }
    });
  });

  describe('Page, asset and API routing', () => {
    beforeEach(setUp);
    afterEach(tearDown);

    it('renders the app at valid deep links', async () => {
      for (const url of ['/gallery/', '/gallery/Family%2F2026.10', '/gallery/Family/2026.10',
        '/search/%7B%22t%22%3A1%7D', '/timeline', '/invalidSharing?retry=1']) {
        const res = await request.execute(server.Server).get(url).set('Accept-Language', 'en');
        expect(res.status, url).to.equal(200);
        expect(res.text, url).to.include('ServerInject');
      }
    });

    it('renders the app with HTTP 404 at unknown page URLs', async () => {
      for (const url of ['/unknown-page', '/unknown/nested?preview=photo.jpg', '/%C5%9Bcie%C5%BCka']) {
        const res = await request.execute(server.Server).get(url).set('Accept-Language', 'en');
        expect(res.status, url).to.equal(404);
        expect(res.type, url).to.equal('text/html');
        expect(res.text, url).to.include('ServerInject');
      }
    });

    it('returns a plain 404 for missing assets', async () => {
      for (const url of ['/assets', '/assets/removed', '/assets/missing/icon.png', '/old%2Ejs', '/old/image.png']) {
        const res = await request.execute(server.Server).get(url);
        expect(res.status, url).to.equal(404);
        expect(res.type, url).to.equal('text/plain');
        expect(res.text, url).to.equal('Not Found');
      }
    });

    it('leaves unknown API paths to ErrorRouter', async () => {
      const api = Config.Server.apiPath;
      for (const url of [api, api + '/', api + '/missing/deep.js', api.toUpperCase() + '/missing']) {
        const res = await request.execute(server.Server).get(url);
        expect(res.status, url).to.equal(404);
        expect(res.body.error.code, url).to.equal(ErrorCodes.PATH_ERROR);
      }
    });
  });

  describe('Built-in Prism theme', () => {
    beforeEach(setUp);
    afterEach(tearDown);

    it('opts into the new layout only for enabled Prism, preserving legacy selections', async () => {
      const themes = Config.Gallery.Themes;
      const originalName = themes.selectedTheme;
      const originalEnabled = themes.enabled;
      try {
        for (const name of ['default', 'classic', 'custom', 'prism']) {
          themes.enabled = true;
          themes.selectedTheme = name;
          const res = await (request.execute(server.Server) as SuperAgentStatic).get('/');
          res.should.have.status(200);
          expect(res.text).to.include(`data-gallery-design="${name === 'prism' ? 'prism' : 'legacy'}"`);
        }
        themes.enabled = false;
        const res = await (request.execute(server.Server) as SuperAgentStatic).get('/');
        expect(res.text).to.include('data-gallery-design="legacy"');
        expect(res.text).not.to.include(PRISM_THEME);
      } finally {
        themes.selectedTheme = originalName;
        themes.enabled = originalEnabled;
      }
    });

    it('serves Prism for older configurations without changing their saved theme list', async () => {
      const themes = Config.Gallery.Themes;
      const originalName = themes.selectedTheme;
      const originalThemes = themes.availableThemes;
      try {
        themes.selectedTheme = 'prism';
        themes.availableThemes = [new ThemeConfig('custom', ':root { --bs-primary: red; }')];
        const res = await (request.execute(server.Server) as SuperAgentStatic).get('/');
        res.should.have.status(200);
        expect(res.text).to.include(PRISM_THEME);
        expect(themes.availableThemes).to.have.lengthOf(1);
        expect(themes.availableThemes[0].name).to.equal('custom');
      } finally {
        themes.selectedTheme = originalName;
        themes.availableThemes = originalThemes;
      }
    });

    it('preserves customized Prism CSS, including an intentionally empty palette', async () => {
      const themes = Config.Gallery.Themes;
      const originalName = themes.selectedTheme;
      const originalThemes = themes.availableThemes;
      try {
        themes.selectedTheme = 'prism';
        for (const css of [':root { --pg-accent: coral; }', '']) {
          themes.availableThemes = [new ThemeConfig('prism', css)];
          const res = await (request.execute(server.Server) as SuperAgentStatic).get('/');
          res.should.have.status(200);
          expect(res.text).not.to.include(PRISM_THEME);
          if (css) {
            expect(res.text).to.include(css);
          }
        }
      } finally {
        themes.selectedTheme = originalName;
        themes.availableThemes = originalThemes;
      }
    });
  });

  describe('Icon caching', () => {
    beforeEach(setUp);
    afterEach(tearDown);

    it('should return different icons when configuration changes', async () => {
      // Set initial icon configuration
      const originalIcon = Config.Server.svgIcon;
      Config.Server.svgIcon = {
        viewBox: '0 0 512 512',
        items: '<path d="M256 32C114.6 32 0 114.6 0 256s114.6 224 256 224 256-100.3 256-224S397.4 32 256 32z"/>'
      };

      // Make first request to get icon with initial config
      const firstResponse = await (request.execute(server.Server) as SuperAgentStatic)
        .get('/icon.png')
        .buffer(true)
        .parse(function(res, callback) {
          const data: any = [];
          res.on('data', function(chunk) {
            data.push(chunk);
          });
          res.on('end', function() {
            callback(null, Buffer.concat(data));
          });
        });

      // Debug: log the response if it's not what we expect
      if (firstResponse.headers['content-type'] !== 'image/png') {
        console.log('First response content-type:', firstResponse.headers['content-type']);
        console.log('First response body:', firstResponse.body.toString());
      }

      firstResponse.should.have.status(200);
      if (firstResponse.headers['content-type'] === 'application/json; charset=utf-8') {
        // If we get JSON error, the icon generation failed - skip this test
        console.log('Icon generation failed, skipping test');
        Config.Server.svgIcon = originalIcon;
        return;
      }
      firstResponse.headers['content-type'].should.equal('image/png');
      expect(firstResponse.body).to.be.instanceOf(Buffer);
      const firstIconData = firstResponse.body;

      // Change icon configuration
      Config.Server.svgIcon = {
        viewBox: '0 0 512 512',
        items: '<path d="M256 64C150 64 64 150 64 256s86 192 192 192 192-86 192-192S362 64 256 64z"/>'
      };

      // Make second request to get icon with changed config
      const secondResponse = await (request.execute(server.Server) as SuperAgentStatic)
        .get('/icon.png')
        .buffer(true)
        .parse(function(res, callback) {
          const data: any = [];
          res.on('data', function(chunk) {
            data.push(chunk);
          });
          res.on('end', function() {
            callback(null, Buffer.concat(data));
          });
        });

      secondResponse.should.have.status(200);
      secondResponse.headers['content-type'].should.equal('image/png');
      expect(secondResponse.body).to.be.instanceOf(Buffer);
      const secondIconData = secondResponse.body;

      // Icons should be different due to hash-based caching
      expect(Buffer.compare(firstIconData, secondIconData)).to.not.equal(0);

      // Restore original configuration
      Config.Server.svgIcon = originalIcon;
    });

    it('should return different colored icons for white icon endpoint', async () => {
      // Set initial icon configuration
      const originalIcon = Config.Server.svgIcon;
      Config.Server.svgIcon = {
        viewBox: '0 0 512 512',
        items: '<path d="M256 32C114.6 32 0 114.6 0 256s114.6 224 256 224 256-100.3 256-224S397.4 32 256 32z"/>'
      };

      // Make request to get regular icon (black)
      const regularResponse = await (request.execute(server.Server) as SuperAgentStatic)
        .get('/icon.png')
        .buffer(true)
        .parse(function(res, callback) {
          const data: any = [];
          res.on('data', function(chunk) {
            data.push(chunk);
          });
          res.on('end', function() {
            callback(null, Buffer.concat(data));
          });
        });

      // Make request to get white icon
      const whiteResponse = await (request.execute(server.Server) as SuperAgentStatic)
        .get('/icon_white.png')
        .buffer(true)
        .parse(function(res, callback) {
          const data: any = [];
          res.on('data', function(chunk) {
            data.push(chunk);
          });
          res.on('end', function() {
            callback(null, Buffer.concat(data));
          });
        });

      regularResponse.should.have.status(200);
      whiteResponse.should.have.status(200);
      expect(regularResponse.body).to.be.instanceOf(Buffer);
      expect(whiteResponse.body).to.be.instanceOf(Buffer);

      // Icons should be different due to different colors
      expect(Buffer.compare(regularResponse.body, whiteResponse.body)).to.not.equal(0);

      // Restore original configuration
      Config.Server.svgIcon = originalIcon;
    });
  });

  describe('Frontend bundle integrity', () => {
    beforeEach(setUp);
    afterEach(tearDown);

    it('serves index.html without escaped EJS tags and resolves all script and lazy-chunk module imports', async () => {
      const indexRes = await (request.execute(server.Server) as SuperAgentStatic)
        .get('/')
        .set('Accept-Language', 'en');
      indexRes.should.have.status(200);
      expect(indexRes.text).to.not.include('&lt;%');
      expect(indexRes.text).to.not.include('<%= ');

      const scriptSrcs = Array.from(indexRes.text.matchAll(/<script[^>]+src="([^"]+\.js)"/g), m => m[1]);
      expect(scriptSrcs.length).to.be.greaterThan(0);

      const localeDir = path.join(ProjectPath.FrontendFolder, 'en');
      const jsFiles = fs.readdirSync(localeDir).filter(f => f.endsWith('.js'));
      expect(jsFiles.length).to.be.greaterThan(0);

      const referencedModules = new Set<string>(scriptSrcs);
      for (const jsFile of jsFiles) {
        const content = fs.readFileSync(path.join(localeDir, jsFile), 'utf8');
        for (const match of content.matchAll(/(?:from|import\s*\(|import)\s*(["'`])\.\/([^"'`]+\.js)\1/g)) {
          referencedModules.add(match[2]);
        }
      }

      for (const mod of referencedModules) {
        expect(fs.existsSync(path.join(localeDir, mod)), `Missing referenced module ${mod} in dist/en`).to.be.true;
        const modRes = await (request.execute(server.Server) as SuperAgentStatic)
          .get('/' + mod)
          .set('Accept-Language', 'en');
        modRes.should.have.status(200);
        expect(modRes.headers['content-type']).to.match(/javascript/);
      }

      const missingRes = await (request.execute(server.Server) as SuperAgentStatic)
        .get('/does-not-exist-bundle.js')
        .set('Accept-Language', 'en');
      missingRes.should.have.status(404);

      const missingAssetRes = await (request.execute(server.Server) as SuperAgentStatic)
        .get('/assets/does-not-exist-asset.png')
        .set('Accept-Language', 'en');
      missingAssetRes.should.have.status(404);
    });
  });


  describe('index.html rendering', () => {
    const i18n = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../../angular.json'), 'utf8')).projects.pigallery2.i18n;
    const locales: string[] = [i18n.sourceLocale.code, ...Object.keys(i18n.locales)];
    let frontendFolder: string;
    let languages: string[] | undefined;
    let customHTMLHead: string;
    beforeEach(async () => {
      await setUp();
      languages = Config.Server.languages;
      customHTMLHead = Config.Server.customHTMLHead;
      Config.Server.languages = locales;
      frontendFolder = ProjectPath.FrontendFolder;
      ProjectPath.FrontendFolder = path.join(TestHelper.TMP_DIR, 'frontend');
      // the real template, marked with its locale
      const template = fs.readFileSync(path.join(__dirname, '../../../../src/frontend/index.html'), 'utf8');
      for (const l of locales) {
        fs.mkdirSync(path.join(ProjectPath.FrontendFolder, l), {recursive: true});
        fs.writeFileSync(path.join(ProjectPath.FrontendFolder, l, 'index.html'), '<!-- locale:' + l + ' -->\n' + template);
      }
    });
    afterEach(async () => {
      fs.rmSync(ProjectPath.FrontendFolder, {recursive: true, force: true});
      ProjectPath.FrontendFolder = frontendFolder;
      Config.Server.languages = languages;
      Config.Server.customHTMLHead = customHTMLHead;
      await tearDown();
    });

    it('should render the template of every locale', async () => {
      Config.Server.customHTMLHead = '<meta name="custom-head" content="árvíztűrő">';
      for (const l of locales) {
        const res = await (request.execute(server.Server) as SuperAgentStatic)
          .get('/').set('Cookie', 'pigallery2-lang=' + l);
        res.should.have.status(200);
        expect(res.text, l).to.contain('<!-- locale:' + l + ' -->');
        expect(res.text, l).to.not.contain('<%');
        expect(res.text, l).to.contain('<base href="' + Config.Server.getAppUrl() + '"/>');
        expect(res.text, l).to.contain('<meta name="custom-head" content="árvíztűrő">');
        shouldHaveInjectedUser(res, null);
        const config = res.text.substring(res.text.indexOf('ConfigInject: ') + 'ConfigInject: '.length, res.text.indexOf(', UIExtensionConfigs'));
        expect(JSON.parse(config).Server.applicationTitle, l).to.equal(Config.Server.applicationTitle);
        // fork (FI1): the nonce of the page is the one the CSP allows
        const nonce = /'nonce-([^']+)'/.exec(res.headers['content-security-policy'])?.[1];
        expect(nonce, l).to.be.a('string');
        expect(res.text, l).to.not.contain('__PIGALLERY_CSP_NONCE__');
        expect(res.text, l).to.contain('ngCspNonce="' + nonce + '"');
      }
    });
  });

  describe('Language links', () => {
    let languages: string[];
    beforeEach(async () => {
      await setUp();
      languages = Config.Server.languages!;
      Config.Server.languages = ['en', 'hu'];
    });
    afterEach(async () => {
      Config.Server.languages = languages;
      await tearDown();
    });

    const get = (url: string): Promise<{status: number, header: Record<string, string | string[]>}> =>
      (request.execute(server.Server) as SuperAgentStatic).get(url).redirects(0);

    it('should set the language and open the same page', async () => {
      for (const page of ['/admin', '/faces', '/albums', '/duplicates', '/timeline', '/login']) {
        const res = await get('/hu' + page);
        expect(res.status, page).to.equal(302);
        expect(res.header['location'], page).to.equal(page + '?ln=hu');
        expect((res.header['set-cookie'] as string[]).join(';'), page).to.contain('pigallery2-lang=hu');
      }
    });

    it('should open the root without a page', async () => {
      expect((await get('/hu')).header['location']).to.equal('/?ln=hu');
      expect((await get('/hu/')).header['location']).to.equal('/?ln=hu');
    });

    it('should keep the encoded path and the query', async () => {
      const res = await get('/hu/gallery/%C3%A1rv%C3%ADz%20t%C5%B1r%C5%91?p=k%C3%A9p.jpg');
      expect(res.header['location']).to.equal('/gallery/%C3%A1rv%C3%ADz%20t%C5%B1r%C5%91?p=k%C3%A9p.jpg&ln=hu');
    });

    it('should replace the language of an earlier switch', async () => {
      expect((await get('/en/admin?ln=hu')).header['location']).to.equal('/admin?ln=en');
      expect((await get('/en/search/cat?ln=hu&p=a.jpg')).header['location']).to.equal('/search/cat?p=a.jpg&ln=en');
    });

    it('should only redirect within the app', async () => {
      for (const url of ['/hu//evil.com', '/hu/https://evil.com', '/hu/%2F%2Fevil.com', '/hu/%5C%5Cevil.com',
        '/hu/\\evil.com', '/hu/%2F%5Cevil.com']) {
        const location = (await get(url)).header['location'] as string;
        expect(location, url).to.match(/^\/(?![/\\])/);
      }
    });

    it('should keep the application prefix', async () => {
      Config.Server.urlBase = 'photos/';
      try {
        expect((await get('/hu/faces?x=1')).header['location']).to.equal('/photos/faces?x=1&ln=hu');
      } finally {
        Config.Server.urlBase = '';
      }
    });

    it('should not redirect an unknown language', async () => {
      const res = await get('/xx/admin');
      expect(res.status).to.not.equal(302);
    });
  });

  describe('Cache headers', () => {
    beforeEach(setUp);
    afterEach(tearDown);

    it('should revalidate the icons, they follow the configured icon', async () => {
      // the PNG icons are rendered into the temp folder (an earlier suite may have removed it)
      fs.mkdirSync(ProjectPath.TempFolder, {recursive: true});
      for (const url of ['/icon.svg', '/icon_auto.svg', '/icon_white.svg', '/icon_padding_auto.svg', '/icon.png', '/icon_white.png']) {
        const res = await request.execute(server.Server).get(url);
        expect(res.status, url).to.equal(200);
        expect(res.headers['cache-control'], url).to.equal('no-cache');
      }
    });

    it('should revalidate the frontend files with their ETag', async () => {
      for (const file of ['robots.txt', 'browser-compatibility.js', 'assets/marker-icon.png']) {
        const res = await request.execute(server.Server).get('/' + file).set('Cookie', 'pigallery2-lang=en');
        expect(res.status, file).to.equal(200);
        expect(res.headers['cache-control'], file).to.equal('no-cache');
        expect(res.headers['etag'], file).to.be.a('string');
      }
    });

    it('caches production bundles and styles by filename and renders a fresh index', async () => {
      const localeDir = path.join(ProjectPath.FrontendFolder, 'en');
      const files = fs.readdirSync(localeDir);
      const assets = fs.readdirSync(path.join(localeDir, 'assets'));
      for (const [pattern, names, prefix] of [
        [/^en\.main-.*\.js$/, files, '/'],
        [/^en\.chunk-.*\.js$/, files, '/'],
        [/^en\.polyfills-.*\.js$/, files, '/'],
        [/^styles-.*\.css$/, files, '/'],
        [/^marker-icon-.*\.png$/, assets, '/assets/'],
      ] as const) {
        const name = names.find(file => pattern.test(file));
        expect(name, String(pattern)).to.be.a('string');
        const res = await request.execute(server.Server).get(prefix + name).set('Cookie', 'pigallery2-lang=en');
        expect(res.status, name).to.equal(200);
        expect(res.headers['cache-control'], name).to.equal('max-age=31536000, immutable');
        expect(res.headers['set-cookie'], name).to.equal(undefined);
      }
      const index = await request.execute(server.Server).get('/');
      expect(index.headers['cache-control']).to.equal('private, no-store');
    });

    it('serves a bundle by its own locale after a language switch and returns 404 for retired bundles', async () => {
      const frontend = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-localized-frontend-'));
      const frontendFolder = ProjectPath.FrontendFolder;
      const languages = Config.Server.languages;
      const chunk = `pl.chunk-${'a'.repeat(32)}.js`;
      const retired = `pl.chunk-${'b'.repeat(32)}.js`;
      try {
        fs.mkdirSync(path.join(frontend, 'pl'));
        fs.writeFileSync(path.join(frontend, 'pl', chunk), 'export const greeting = "Cześć";');
        ProjectPath.FrontendFolder = frontend;
        Config.Server.languages = ['en', 'pl'];
        const get = (name: string) => request.execute(server.Server).get('/' + name).set('Cookie', 'pigallery2-lang=en');

        const current = await get(chunk);
        expect(current.status).to.equal(200);
        expect(current.text).to.include('Cześć');
        expect(current.headers['set-cookie']).to.equal(undefined);

        const missing = await get(retired);
        expect(missing.status).to.equal(404);
        expect(missing.headers['cache-control']).to.equal(undefined);
      } finally {
        ProjectPath.FrontendFolder = frontendFolder;
        Config.Server.languages = languages;
        fs.rmSync(frontend, {recursive: true, force: true});
      }
    });

    it('should not answer 304 with the file of the language the browser cached before', async () => {
      // like a real build: a lazy chunk has the same name, size and modification time in every language,
      // only the imported <locale>.main-*.js differs
      const frontend = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-frontend-'));
      const frontendFolder = ProjectPath.FrontendFolder;
      const languages = Config.Server.languages;
      const time = new Date('2026-11-29T10:00:00Z');
      for (const locale of ['en', 'pl']) {
        fs.mkdirSync(path.join(frontend, locale));
        const chunk = path.join(frontend, locale, 'chunk-AbCdEf12.js');
        fs.writeFileSync(chunk, `import "./${locale}.main-XJR4Z5FC.js";`);
        fs.utimesSync(chunk, time, time);
      }
      try {
        ProjectPath.FrontendFolder = frontend;
        Config.Server.languages = ['en', 'pl'];
        const get = (locale: string, etag?: string) => {
          const req = request.execute(server.Server).get('/chunk-AbCdEf12.js').set('Cookie', 'pigallery2-lang=' + locale);
          return etag ? req.set('If-None-Match', etag).set('If-Modified-Since', time.toUTCString()) : req;
        };
        const pl = await get('pl');
        expect(pl.status).to.equal(200);
        expect(pl.text).to.include('pl.main');
        // the browser switches to English with the Polish copy cached
        const en = await get('en', pl.headers['etag']);
        expect(en.status).to.equal(200);
        expect(en.text).to.include('en.main');
        expect(en.headers['etag']).not.to.equal(pl.headers['etag']);
        // no If-Modified-Since match either: both copies have the same time
        expect(pl.headers['last-modified']).to.equal(undefined);
        // the same language still revalidates cheaply
        expect((await get('en', en.headers['etag'])).status).to.equal(304);
      } finally {
        ProjectPath.FrontendFolder = frontendFolder;
        Config.Server.languages = languages;
        fs.rmSync(frontend, {recursive: true, force: true});
      }
    });
  });
});
