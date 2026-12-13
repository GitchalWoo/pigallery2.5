import {expect} from 'chai';
import {request} from 'chai-http';
import {Config} from '../../../../src/common/config/private/Config';
import {CSPMode} from '../../../../src/common/config/private/PrivateConfig';
import {MapLayers, MapProviders} from '../../../../src/common/config/public/ClientConfig';
import {CustomHeaders} from '../../../../src/common/CustomHeaders';
import {ErrorCodes} from '../../../../src/common/entities/Error';
import {UserRoles} from '../../../../src/common/entities/UserDTO';
import {ExtensionManager} from '../../../../src/backend/model/extension/ExtensionManager';
import {ObjectManagers} from '../../../../src/backend/model/ObjectManagers';
import {RateLimiter} from '../../../../src/backend/middlewares/RateLimiter';
import {Server} from '../../../../src/backend/server';
import {DBTestHelper} from '../../DBTestHelper';
import {RouteTestingHelper} from './RouteTestingHelper';

DBTestHelper.describe()('HTTP security', (db) => {
  let server: Server;
  const api = () => Config.Server.apiPath;
  const app = () => request.execute(server.Server);

  beforeEach(db!.initDB);
  afterEach(db!.clearDB);

  const start = async (trustProxy = 'false'): Promise<void> => {
    RateLimiter.reset();
    Config.Server.trustProxy = trustProxy;
    Config.Users.authenticationRequired = true;
    server = new Server(false);
    await server.onStarted.wait();
  };

  it('sets the baseline headers on successful and rejected responses and can disable them', async () => {
    await start();
    const original = Config.Server.securityHeaders;
    const headers = {
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
      'x-frame-options': 'SAMEORIGIN',
      'cross-origin-opener-policy': 'same-origin',
      'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), fullscreen=(self), clipboard-write=(self)',
    };
    try {
      Config.Server.securityHeaders = true;
      expect((await app().get('/heartbeat')).headers).to.include(headers);
      const forbidden = await app().post(api() + '/user/login').set('Sec-Fetch-Site', 'cross-site');
      expect(forbidden.status).to.equal(403);
      expect(forbidden.headers).to.include(headers);

      Config.Server.securityHeaders = false;
      const disabled = await app().get('/heartbeat');
      for (const header of Object.keys(headers)) {
        expect(disabled.headers, header).not.to.have.property(header);
      }
    } finally {
      Config.Server.securityHeaders = original;
    }
  });

  // A client (a reverse proxy, a browser) reuses an idle connection: if the server closes it at that moment, the request fails
  // (ECONNRESET, or a 502 of the proxy). Node closes them after 5 s; reverse proxies keep theirs for 60 s by default (e.g. nginx).
  it('keeps idle connections open longer than a reverse proxy does', async () => {
    await start();
    expect(server.Server.keepAliveTimeout).to.be.greaterThan(60 * 1000);
    expect(server.Server.headersTimeout).to.be.greaterThan(server.Server.keepAliveTimeout);
  });

  it('emits HSTS only after opt-in on a request Express sees as secure', async () => {
    await start('loopback');
    const original = Config.Server.hsts;
    const hsts = 'strict-transport-security';
    const secure = () => app().get('/heartbeat').set('X-Forwarded-Proto', 'https');
    try {
      Config.Server.hsts = false;
      expect((await secure()).headers).not.to.have.property(hsts);
      Config.Server.hsts = true;
      expect((await secure()).headers[hsts]).to.equal('max-age=31536000');
      expect((await app().get('/heartbeat')).headers).not.to.have.property(hsts);
      server.app.set('trust proxy', false);
      expect((await secure()).headers).not.to.have.property(hsts);
    } finally {
      Config.Server.hsts = original;
    }
  });

  it('matches the HTML and header nonces and supports report-only, enforce and off', async () => {
    await start();
    const original = Config.Server.cspMode;
    const reportOnly = 'content-security-policy-report-only';
    const enforced = 'content-security-policy';
    const page = () => app().get('/login').set('Accept-Language', 'en');
    try {
      Config.Server.cspMode = CSPMode['report-only'];
      const first = await page();
      expect(first.status).to.equal(200);
      expect(first.headers).not.to.have.property(enforced);
      expect(first.headers['cache-control']).to.equal('private, no-store');
      const nonce = /'nonce-([^']+)'/.exec(first.headers[reportOnly])![1];
      expect(first.text).to.include(`ngcspnonce="${nonce}"`);
      expect(first.text).not.to.include('__PIGALLERY_CSP_NONCE__');
      const tags = [...first.text.matchAll(/<(?:style|script)\b[^>]*>/g)].map(match => match[0]);
      expect(tags.length).to.be.greaterThan(3);
      expect(tags.every(tag => tag.includes(`nonce="${nonce}"`))).to.equal(true);
      expect((await page()).headers[reportOnly]).not.to.include(nonce);

      Config.Server.cspMode = CSPMode.enforce;
      const enforcedPage = await page();
      expect(enforcedPage.headers).not.to.have.property(reportOnly);
      expect(enforcedPage.headers[enforced]).to.include("frame-ancestors 'self'; frame-src 'none'");
      expect((await app().get('/browser-compatibility.js')).headers).not.to.have.property(enforced);

      Config.Server.cspMode = CSPMode.off;
      const disabled = await page();
      expect(disabled.headers).not.to.have.property(enforced);
      expect(disabled.headers).not.to.have.property(reportOnly);
    } finally {
      Config.Server.cspMode = original;
    }
  });

  it('uses the configured map provider and adds only valid CSP origins to their directives', async () => {
    await start();
    const map = Config.Map;
    const originals = {enabled: map.enabled, mapProvider: map.mapProvider, customLayers: map.customLayers};
    const extra = Config.Server.CSP;
    const imageOrigins = extra.imageOrigins;
    const scriptOrigins = extra.scriptOrigins;
    const originalMode = Config.Server.cspMode;
    const images = async () => {
      const res = await app().get('/').set('Accept-Language', 'en');
      const directives = (res.headers['content-security-policy'] as string).split('; ');
      expect(directives.find(directive => directive.startsWith('script-src ')))
        .to.include('https://scripts.example').and.not.include('https://blog.example');
      return directives.find(directive => directive.startsWith('img-src '));
    };
    try {
      Config.Server.cspMode = CSPMode.enforce;
      extra.imageOrigins = ['https://blog.example', 'https://ignored.example; script-src *', 'https://*', 'https://ignored.example/path'];
      extra.scriptOrigins = ['https://scripts.example'];
      map.enabled = true;
      map.mapProvider = MapProviders.OpenStreetMap;
      const osm = await images();
      for (const subdomain of ['a', 'b', 'c']) {
        expect(osm).to.include(`https://${subdomain}.tile.openstreetmap.org`);
      }
      expect(osm).to.include('https://blog.example').and.not.include('ignored.example');
      expect(osm).not.to.include('https://*');

      map.mapProvider = MapProviders.Mapbox;
      expect(await images()).to.equal("img-src 'self' data: blob: https://api.mapbox.com https://blog.example");

      map.mapProvider = MapProviders.Custom;
      map.customLayers = [
        Object.assign(new MapLayers(), {url: 'https://{s}.tiles.example:8443/{z}/{x}/{y}.png?key=example'}),
        Object.assign(new MapLayers(), {url: '/tiles/{z}/{x}/{y}.png'}),
      ];
      expect(await images()).to.equal("img-src 'self' data: blob: https://a.tiles.example:8443 https://b.tiles.example:8443 https://c.tiles.example:8443 https://blog.example");
      map.enabled = false;
      expect(await images()).to.equal("img-src 'self' data: blob: https://blog.example");
    } finally {
      Object.assign(map, originals);
      extra.imageOrigins = imageOrigins;
      extra.scriptOrigins = scriptOrigins;
      Config.Server.cspMode = originalMode;
    }
  });

  it('checks POST, PUT and DELETE at the API pre-body and allows requests without metadata', async () => {
    await start();
    const endpoint = api() + '/unknown';
    for (const method of ['post', 'put', 'delete'] as const) {
      const write = () => app()[method](endpoint).set('Host', 'gallery.example:8080');
      expect((await write()).status).to.equal(404);
      expect((await write().set('Origin', 'http://GALLERY.example:8080')).status).to.equal(404);
      expect((await write().set('Sec-Fetch-Site', 'same-origin')).status).to.equal(404);
      for (const origin of ['https://gallery.example:8080', 'http://gallery.example', 'http://photos.example:8080',
        'null', 'http://gallery.example:8080/path', 'http://gallery.example:8080, http://photos.example']) {
        const rejected = await write().set('Origin', origin).type('json').send('{');
        expect(rejected.status, origin).to.equal(403);
        expect(rejected.body.error.code, origin).to.equal(ErrorCodes.NOT_AUTHORISED);
      }
      expect((await write().set('Sec-Fetch-Site', 'cross-site')).status).to.equal(403);
      expect((await write().set('Origin', 'http://gallery.example:8080').set('Sec-Fetch-Site', 'cross-site')).status).to.equal(403);
    }
    expect((await app().get('/heartbeat').set('Sec-Fetch-Site', 'cross-site')).status).to.equal(200);
  });

  it('uses the forwarded host and scheme only for a trusted peer and respects the stripped URL base', async () => {
    await start('loopback');
    const originalBase = Config.Server.urlBase;
    Config.Server.urlBase = '/photos';
    try {
      const write = () => app().put(api() + '/unknown').set({
        Host: 'backend.example:80',
        'X-Forwarded-Host': 'gallery.example:8443',
        'X-Forwarded-Proto': 'https',
      });
      expect((await write().set('Origin', 'https://gallery.example:8443')).status).to.equal(404);
      expect((await write().set('Origin', 'http://backend.example')).status).to.equal(403);
      expect((await write()).status).to.equal(404);

      server.app.set('trust proxy', '10.0.0.0/8');
      expect((await write().set('Origin', 'https://gallery.example:8443')).status).to.equal(403);
      expect((await write().set('Origin', 'http://backend.example')).status).to.equal(404);
      expect((await write()).status).to.equal(404);

      const callback = api() + '/auth/oidc/callback';
      expect((await app().post(callback + '?state=test').set('Sec-Fetch-Site', 'cross-site')).status).to.equal(404);
      expect((await app().post(callback + '/other').set('Sec-Fetch-Site', 'cross-site')).status).to.equal(403);
    } finally {
      Config.Server.urlBase = originalBase;
    }
  });

  it('still requires a valid CSRF token for authenticated writes without either Origin header', async () => {
    await start();
    const manager = ObjectManagers.getInstance().ExtensionManager;
    const handleRequest = manager.handleRequest;
    manager.handleRequest = (_req, res) => { res.sendStatus(204); };
    const username = 'http-security-user';
    const password = 'integration-test';
    await ObjectManagers.getInstance().UserManager.createUser({id: 1, name: username, password, role: UserRoles.User});
    const agent = request.agent(server.Server);
    try {
      const login = await agent.post(api() + '/user/login').send({loginCredential: {username, password}});
      expect(login.status).to.equal(200);
      const csrf = RouteTestingHelper.getCsrfToken(login);
      expect(csrf).not.to.be.empty;
      const extension = ExtensionManager.EXTENSION_API_PATH + '/test/mutation';
      for (const endpoint of [api() + '/user/logout', extension]) {
        const missing = await agent.post(endpoint);
        expect(missing.status).to.equal(403);
        expect(missing.body.error.message).to.include('missing CSRF token');
      }
      expect((await agent.post(extension).set(CustomHeaders.csrfToken, csrf).set('Sec-Fetch-Site', 'cross-site')).status).to.equal(403);
      expect((await agent.post(extension).set(CustomHeaders.csrfToken, csrf)).status).to.equal(204);
      expect((await agent.post(api() + '/user/logout').set(CustomHeaders.csrfToken, csrf)).status).to.equal(200);
    } finally {
      manager.handleRequest = handleRequest;
      await agent.close();
    }
  });
});
