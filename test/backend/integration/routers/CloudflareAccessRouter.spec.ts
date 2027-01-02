import * as chai from 'chai';
import {expect} from 'chai';
import {default as chaiHttp, request} from 'chai-http';
import {Config} from '../../../../src/common/config/private/Config';
import {CloudflareAccessUserMappingConfig} from '../../../../src/common/config/private/PrivateConfig';
import {CustomHeaders} from '../../../../src/common/CustomHeaders';
import {UserRoles} from '../../../../src/common/entities/UserDTO';
import {PAT_DAY_MS, PersonalAccessTokenPreset} from '../../../../src/common/entities/PersonalAccessTokenDTO';
import {Server} from '../../../../src/backend/server';
import {ObjectManagers} from '../../../../src/backend/model/ObjectManagers';
import {SQLConnection} from '../../../../src/backend/model/database/SQLConnection';
import {RateLimiter} from '../../../../src/backend/middlewares/RateLimiter';
import {CloudflareAccessAuthService} from '../../../../src/backend/middlewares/user/CloudflareAccessAuthService';
import {DBTestHelper} from '../../DBTestHelper';
import {MockCloudflareAccessServer} from '../../unit/middlewares/MockCloudflareAccessServer';
import {RouteTestingHelper} from './RouteTestingHelper';

process.env['NODE_ENV'] = 'test';
chai.use(chaiHttp);

const EXTERNAL_HOST = 'photos.example.com';

const getCookieHeader = (res: { headers: Record<string, unknown> }): string => {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : (typeof raw === 'string' ? [raw] : []);
  return list.map(c => String(c).split(';')[0]).join('; ');
};

DBTestHelper.describe()('CloudflareAccessRouter (FI7a)', (sqlHelper) => {
  const mockCf = new MockCloudflareAccessServer();
  let server: Server;
  let issuerUrl: string;
  let aliceId: number;
  let bobId: number;

  before(async () => {
    issuerUrl = await mockCf.start();
  });

  after(async () => {
    await mockCf.stop();
  });

  const configureTunnelMode = () => {
    Config.Users.cloudflareAccess.enabled = true;
    Config.Users.cloudflareAccess.teamDomain = issuerUrl;
    Config.Users.cloudflareAccess.audTag = 'test-aud-tag';
    Config.Users.cloudflareAccess.externalHostname = EXTERNAL_HOST;
    // chai-http connects via loopback; putting loopback in tunnelPeerIps classifies requests as Tunnel traffic.
    Config.Users.cloudflareAccess.tunnelPeerIps = ['127.0.0.1', '::1'];
  };

  const configureLanMode = () => {
    Config.Users.cloudflareAccess.enabled = true;
    Config.Users.cloudflareAccess.teamDomain = issuerUrl;
    Config.Users.cloudflareAccess.audTag = 'test-aud-tag';
    Config.Users.cloudflareAccess.externalHostname = EXTERNAL_HOST;
    // Loopback is NOT in tunnelPeerIps, so chai-http requests arrive as direct LAN traffic.
    Config.Users.cloudflareAccess.tunnelPeerIps = ['10.89.0.15'];
  };

  beforeEach(async () => {
    RateLimiter.reset();
    CloudflareAccessAuthService.reset();
    CloudflareAccessAuthService.setJwksOptions({cooldownDuration: 0, timeoutDuration: 3000});
    mockCf.outageStatus = null;

    await sqlHelper.initDB();
    server = new Server(false);
    await server.onStarted.wait();
    await ObjectManagers.getInstance().init();

    Config.loadSync();
    Config.Server.urlBase = '';
    Config.Users.authenticationRequired = true;
    Config.Users.unAuthenticatedUserRole = UserRoles.Guest;
    Config.Users.oidc.enabled = true;
    Config.Sharing.enabled = true;

    const alice = await ObjectManagers.getInstance().UserManager.createUser({
      name: 'alice',
      password: 'alice-password',
      role: UserRoles.Admin,
    });
    const bob = await ObjectManagers.getInstance().UserManager.createUser({
      name: 'bob',
      password: 'bob-password',
      role: UserRoles.User,
    });
    aliceId = alice.id;
    bobId = bob.id;

    Config.Users.cloudflareAccess.userMappings = [
      new CloudflareAccessUserMappingConfig('cf-alice-github', aliceId, 'alice'),
      new CloudflareAccessUserMappingConfig('cf-alice-microsoft', aliceId, 'alice'),
      new CloudflareAccessUserMappingConfig('cf-bob', bobId, 'bob'),
    ];
  });

  afterEach(async () => {
    CloudflareAccessAuthService.reset();
    CloudflareAccessAuthService.setJwksOptions();
    Config.Users.cloudflareAccess.enabled = false;
    Config.Users.cloudflareAccess.userMappings = [];
    Config.Users.cloudflareAccess.tunnelPeerIps = [];
    await ObjectManagers.reset();
    await SQLConnection.close();
    await sqlHelper.clearDB();
  });

  describe('Tunnel ingress enforcement and JWT authentication', () => {
    beforeEach(configureTunnelMode);

    it('allows GET /heartbeat without a JWT', async () => {
      const res = await request.execute(server.Server).get('/heartbeat');
      expect(res.status).to.equal(200);
    });

    it('rejects tunnel requests with mismatched Host header (403) using a generic forbidden page', async () => {
      const jwt = mockCf.signJwt({sub: 'cf-alice-github', email: 'alice@gmail.com'});
      const apiRes = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Host', 'wrong.example.com')
        .set('Cf-Access-Jwt-Assertion', jwt);
      expect(apiRes.status).to.equal(403);

      const pageRes = await request.execute(server.Server)
        .get('/')
        .set('Host', 'wrong.example.com')
        .set('Cf-Access-Jwt-Assertion', jwt);
      expect(pageRes.status).to.equal(403);
      expect(pageRes.headers['content-type']).to.include('text/html');
      expect(pageRes.text).to.include('Access forbidden');
      expect(pageRes.text).to.not.include('Cloudflare Access account not linked');
      expect(pageRes.text).to.not.include('sign-in succeeded');
    });

    it('rejects missing, invalid, expired, and service JWTs on tunnel with 401 (no visitor fallback)', async () => {
      Config.Users.authenticationRequired = false;
      const now = Math.floor(Date.now() / 1000);

      const missing = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Host', EXTERNAL_HOST);
      expect(missing.status).to.equal(401);

      const missingPage = await request.execute(server.Server)
        .get('/')
        .set('Host', EXTERNAL_HOST);
      expect(missingPage.status).to.equal(401);

      const expired = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', mockCf.signJwt({sub: 'cf-alice-github', exp: now - 300}));
      expect(expired.status).to.equal(401);

      const serviceToken = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', mockCf.signJwt({type: 'service', common_name: 'ci-client'}));
      expect(serviceToken.status).to.equal(401);
    });

    it('rejects unmapped Cloudflare users with 403 without disclosing local accounts', async () => {
      const jwt = mockCf.signJwt({sub: 'cf-unmapped-person', email: 'stranger@example.com'});
      const apiRes = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', jwt);
      expect(apiRes.status).to.equal(403);
      expect(JSON.stringify(apiRes.body)).to.not.include('alice');
      expect(JSON.stringify(apiRes.body)).to.not.include('bob');

      const pageRes = await request.execute(server.Server)
        .get('/')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', jwt);
      expect(pageRes.status).to.equal(403);
      expect(pageRes.headers['content-type']).to.include('text/html');
      expect(pageRes.headers['cache-control']).to.equal('private, no-store');
      expect(pageRes.headers['x-content-type-options']).to.equal('nosniff');
      expect(pageRes.headers['content-security-policy']).to.match(/^default-src 'none'; style-src 'nonce-[^']+';/);
      expect(pageRes.text).to.include('Cloudflare Access account not linked');
      expect(pageRes.text).to.include('/cdn-cgi/access/get-identity');
      expect(pageRes.text).to.not.include('alice');
      expect(pageRes.text).to.not.include('bob');
    });

    it('returns 503 on tunnel when JWKS verification is unavailable', async () => {
      mockCf.outageStatus = 500;
      const jwt = mockCf.signJwt({sub: 'cf-alice-github', email: 'alice@gmail.com'});
      const res = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', jwt);
      expect(res.status).to.equal(503);
    });

    it('blocks alternate login endpoints and mixed Bearer PATs on the tunnel route', async () => {
      const jwt = mockCf.signJwt({sub: 'cf-alice-github', email: 'alice@gmail.com'});
      const pat = await ObjectManagers.getInstance().PersonalAccessTokenManager.create(
        aliceId,
        'agent-token',
        PersonalAccessTokenPreset.ReadOnly,
        PAT_DAY_MS
      );

      const mixedPat = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', jwt)
        .set('Authorization', `Bearer ${pat.secret}`);
      expect(mixedPat.status).to.equal(403);

      const pwLogin = await request.execute(server.Server)
        .post(Config.Server.apiPath + '/user/login')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', jwt)
        .send({loginCredential: {username: 'alice', password: 'alice-password'}});
      expect(pwLogin.status).to.equal(403);

      const oidcLogin = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/auth/oidc/login')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', jwt);
      expect(oidcLogin.status).to.equal(403);

      const shareLogin = await request.execute(server.Server)
        .post(Config.Server.apiPath + '/share/login')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', jwt)
        .send({password: 'secret'});
      expect(shareLogin.status).to.equal(403);
    });

    it('rejects unauthenticated tunnel requests to extension routes before reaching ExtensionManager', async () => {
      const res = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/extension/list')
        .set('Host', EXTERNAL_HOST);
      expect(res.status).to.equal(401);
    });

    it('bootstraps external session on GET /user/me and GET /, supports many-to-one subjects, and enforces CSRF on writes', async () => {
      const ghJwt = mockCf.signJwt({sub: 'cf-alice-github', email: 'alice@gmail.com'});
      const msJwt = mockCf.signJwt({sub: 'cf-alice-microsoft', email: 'alice@outlook.com'});

      // Direct non-bootstrap API GET without session -> 401
      const noSessionApi = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/list')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', ghJwt);
      expect(noSessionApi.status).to.equal(401);

      // Direct write without session -> 401 (never bootstraps on write)
      const directWrite = await request.execute(server.Server)
        .post(Config.Server.apiPath + '/user/logout')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', ghJwt);
      expect(directWrite.status).to.equal(401);

      // Bootstrap on GET /user/me with GitHub subject
      const meRes = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', ghJwt);
      expect(meRes.status).to.equal(200);
      expect(meRes.body.result.id).to.equal(aliceId);
      expect(meRes.body.result.name).to.equal('alice');
      expect(meRes.body.result.externalAuth).to.equal(true);
      expect(meRes.headers['clear-site-data']).to.be.undefined;

      const cookie = getCookieHeader(meRes);
      const csrf = RouteTestingHelper.getCsrfToken(meRes);
      expect(cookie).to.not.be.empty;
      expect(csrf).to.not.be.empty;

      // Subsequent protected API GET succeeds with matching session
      const listRes = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/list')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', ghJwt)
        .set('Cookie', cookie);
      expect(listRes.status).to.equal(200);

      // Write without CSRF header -> rejected by CSRFProtection (403)
      const writeNoCsrf = await request.execute(server.Server)
        .post(Config.Server.apiPath + '/user/logout')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', ghJwt)
        .set('Cookie', cookie);
      expect(writeNoCsrf.status).to.equal(403);

      // Write WITH CSRF header -> succeeds and clears browser cache via Clear-Site-Data
      const writeWithCsrf = await request.execute(server.Server)
        .post(Config.Server.apiPath + '/user/logout')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', ghJwt)
        .set('Cookie', cookie)
        .set(CustomHeaders.csrfToken, csrf);
      expect(writeWithCsrf.status).to.equal(200);
      expect(writeWithCsrf.headers['clear-site-data']).to.equal('"cache"');

      // Bootstrap on GET / with Microsoft subject maps to the same Alice account and injects externalAuth
      const pageRes = await request.execute(server.Server)
        .get('/')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', msJwt);
      expect(pageRes.status).to.equal(200);
      expect(pageRes.text).to.include('"name":"alice"');
      expect(pageRes.text).to.include('"externalAuth":true');
      expect(RouteTestingHelper.getCsrfToken(pageRes)).to.not.be.empty;
    });

    it('protects against account switches, rotates CSRF, and rejects stale PI-GALLERY2-ACCOUNT tabs', async () => {
      const aliceJwt = mockCf.signJwt({sub: 'cf-alice-github', email: 'alice@gmail.com'});
      const bobJwt = mockCf.signJwt({sub: 'cf-bob', email: 'bob@example.com'});

      // 1. Alice bootstraps session
      const aliceMe = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', aliceJwt);
      expect(aliceMe.status).to.equal(200);
      const aliceCookie = getCookieHeader(aliceMe);
      const aliceCsrf = RouteTestingHelper.getCsrfToken(aliceMe);

      // 2. Cloudflare switches to Bob while Alice's old tab sends a stale PI-GALLERY2-ACCOUNT header -> 401 + Clear-Site-Data
      const staleGet = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', bobJwt)
        .set('Cookie', aliceCookie)
        .set(CustomHeaders.account, String(aliceId));
      expect(staleGet.status).to.equal(401);
      expect(staleGet.headers['clear-site-data']).to.equal('"cache"');

      // 3. Non-bootstrap API GET with Alice's cookie + Bob's JWT -> 401 + Clear-Site-Data (even when clearing cookie)
      const nonBootstrapSwitch = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/list')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', bobJwt)
        .set('Cookie', aliceCookie);
      expect(nonBootstrapSwitch.status).to.equal(401);
      expect(nonBootstrapSwitch.headers['clear-site-data']).to.equal('"cache"');

      // 4. Write with Alice's cookie + Bob's JWT -> 401 + Clear-Site-Data (never switches session on a write)
      const writeDuringSwitch = await request.execute(server.Server)
        .post(Config.Server.apiPath + '/user/logout')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', bobJwt)
        .set('Cookie', aliceCookie)
        .set(CustomHeaders.csrfToken, aliceCsrf);
      expect(writeDuringSwitch.status).to.equal(401);
      expect(writeDuringSwitch.headers['clear-site-data']).to.equal('"cache"');

      // 5. Fresh reload / bootstrap on GET /user/me switches to Bob, emits Clear-Site-Data, and rotates CSRF token
      const bobMe = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', bobJwt)
        .set('Cookie', aliceCookie);
      expect(bobMe.status).to.equal(200);
      expect(bobMe.body.result.id).to.equal(bobId);
      expect(bobMe.body.result.name).to.equal('bob');
      expect(bobMe.body.result.externalAuth).to.equal(true);
      expect(bobMe.headers['clear-site-data']).to.equal('"cache"');

      const bobCookie = getCookieHeader(bobMe);
      const bobCsrf = RouteTestingHelper.getCsrfToken(bobMe);
      expect(bobCsrf).to.not.equal(aliceCsrf);

      // 6. Stale Alice tab sending explicit POST /user/logout bound to Alice's PI-GALLERY2-ACCOUNT
      //    using Bob's active cookie/CSRF must be rejected (401) and must NOT terminate Bob's session.
      const staleAliceLogout = await request.execute(server.Server)
        .post(Config.Server.apiPath + '/user/logout')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', bobJwt)
        .set('Cookie', bobCookie)
        .set(CustomHeaders.csrfToken, bobCsrf)
        .set(CustomHeaders.account, String(aliceId));
      expect(staleAliceLogout.status).to.equal(401);
      expect(staleAliceLogout.headers['clear-site-data']).to.equal('"cache"');

      // Bob's session is still active after Alice's rejected logout
      const bobStillActive = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', bobJwt)
        .set('Cookie', bobCookie)
        .set(CustomHeaders.account, String(bobId));
      expect(bobStillActive.status).to.equal(200);
      expect(bobStillActive.body.result.id).to.equal(bobId);

      // Old Alice CSRF token must fail against Bob's new session
      const writeOldCsrf = await request.execute(server.Server)
        .post(Config.Server.apiPath + '/user/logout')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', bobJwt)
        .set('Cookie', bobCookie)
        .set(CustomHeaders.csrfToken, aliceCsrf);
      expect(writeOldCsrf.status).to.equal(403);

      // New Bob CSRF token with Bob's account header succeeds
      const writeNewCsrf = await request.execute(server.Server)
        .post(Config.Server.apiPath + '/user/logout')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', bobJwt)
        .set('Cookie', bobCookie)
        .set(CustomHeaders.csrfToken, bobCsrf)
        .set(CustomHeaders.account, String(bobId));
      expect(writeNewCsrf.status).to.equal(200);
      expect(writeNewCsrf.headers['clear-site-data']).to.equal('"cache"');
    });
  });

  describe('LAN isolation, outage independence, and copied external cookie rejection', () => {
    it('keeps local password login and PAT working on LAN even during a Cloudflare JWKS outage', async () => {
      configureLanMode();
      mockCf.outageStatus = 503;

      // Local password login works normally and does not mark externalAuth or emit Clear-Site-Data on logout
      const loginRes = await request.execute(server.Server)
        .post(Config.Server.apiPath + '/user/login')
        .send({loginCredential: {username: 'alice', password: 'alice-password'}});
      expect(loginRes.status).to.equal(200);
      expect(loginRes.body.result.name).to.equal('alice');
      expect(loginRes.body.result.externalAuth).to.be.undefined;
      const lanCookie = getCookieHeader(loginRes);
      const lanCsrf = RouteTestingHelper.getCsrfToken(loginRes);
      const lanLogout = await request.execute(server.Server)
        .post(Config.Server.apiPath + '/user/logout')
        .set('Cookie', lanCookie)
        .set(CustomHeaders.csrfToken, lanCsrf);
      expect(lanLogout.status).to.equal(200);
      expect(lanLogout.headers['clear-site-data']).to.be.undefined;

      // Personal access token works normally on LAN
      const pat = await ObjectManagers.getInstance().PersonalAccessTokenManager.create(
        aliceId,
        'lan-token',
        PersonalAccessTokenPreset.ReadOnly,
        PAT_DAY_MS
      );
      const patRes = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/token/me')
        .set('Authorization', `Bearer ${pat.secret}`);
      expect(patRes.status).to.equal(200);
    });

    it('rejects unexpected Cf-Access-Jwt-Assertion headers on LAN with 403 and generic forbidden HTML', async () => {
      configureLanMode();
      const jwt = mockCf.signJwt({sub: 'cf-alice-github', email: 'alice@gmail.com'});

      const apiRes = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Cf-Access-Jwt-Assertion', jwt);
      expect(apiRes.status).to.equal(403);

      const pageRes = await request.execute(server.Server)
        .get('/')
        .set('Cf-Access-Jwt-Assertion', jwt);
      expect(pageRes.status).to.equal(403);
      expect(pageRes.headers['content-type']).to.include('text/html');
      expect(pageRes.text).to.include('Access forbidden');
      expect(pageRes.text).to.not.include('Cloudflare Access account not linked');
      expect(pageRes.text).to.not.include('sign-in succeeded');
    });

    it('discards copied Cloudflare external session cookies on LAN (both enabled and disabled) without retrying writes as visitor', async () => {
      // 1. Acquire a genuine signed Cloudflare external session cookie on the tunnel path
      configureTunnelMode();
      const jwt = mockCf.signJwt({sub: 'cf-alice-github', email: 'alice@gmail.com'});
      const tunnelMe = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Host', EXTERNAL_HOST)
        .set('Cf-Access-Jwt-Assertion', jwt);
      expect(tunnelMe.status).to.equal(200);
      const externalCookie = getCookieHeader(tunnelMe);
      const externalCsrf = RouteTestingHelper.getCsrfToken(tunnelMe);

      // 2. Replay that cookie on LAN while Cloudflare Access is enabled (and optional login is on!)
      configureLanMode();
      Config.Users.authenticationRequired = false;
      Config.Users.unAuthenticatedUserRole = UserRoles.Admin;

      // Protected account-management write must be rejected with 401, never falling back to Admin visitor
      const lanWrite = await request.execute(server.Server)
        .put(Config.Server.apiPath + '/user')
        .set('Cookie', externalCookie)
        .set(CustomHeaders.csrfToken, externalCsrf)
        .send({newUser: {name: 'attacker', password: 'pw', role: UserRoles.Admin}});
      expect(lanWrite.status).to.equal(401);

      // 3. Even if Cloudflare Access is later disabled, the copied external session cookie is still discarded
      Config.Users.cloudflareAccess.enabled = false;
      Config.Users.authenticationRequired = true;

      const lanMeAfterDisable = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Cookie', externalCookie);
      expect(lanMeAfterDisable.status).to.equal(401);
    });
  });
});
