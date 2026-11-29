import {Config} from '../../../../src/common/config/private/Config';
import {Server} from '../../../../src/backend/server';
import {UserRoles} from '../../../../src/common/entities/UserDTO';
import {SQLConnection} from '../../../../src/backend/model/database/SQLConnection';
import {ObjectManagers} from '../../../../src/backend/model/ObjectManagers';
import * as chai from 'chai';
import {default as chaiHttp, request} from 'chai-http';
import {DBTestHelper} from '../../DBTestHelper';
import {MockOIDCServer} from '../../unit/middlewares/MockOIDCServer';
import {OIDCAuthService} from '../../../../src/backend/middlewares/user/OIDCAuthService';
import {RateLimiter} from '../../../../src/backend/middlewares/RateLimiter';
import {CustomHeaders} from '../../../../src/common/CustomHeaders';
import {RouteTestingHelper} from './RouteTestingHelper';

process.env['NODE_ENV'] = 'test';
const should = chai.should();
chai.use(chaiHttp);

DBTestHelper.describe()('OIDCRouter', (sqlHelper) => {
  const mockOidc = new MockOIDCServer();
  let server: Server;
  let issuerUrl: string;

  before(async () => {
    issuerUrl = await mockOidc.start();
  });

  after(async () => {
    await mockOidc.stop();
  });

  const setUp = async () => {
    RateLimiter.reset();
    OIDCAuthService.reset();
    await sqlHelper.initDB();
    server = new Server(false);
    await server.onStarted.wait();
    await ObjectManagers.getInstance().init();

    Config.loadSync();
    Config.Server.urlBase = '';
    Config.Users.authenticationRequired = true;
    Config.Users.unAuthenticatedUserRole = UserRoles.Guest;
    Config.Users.oidc.enabled = true;
    Config.Users.oidc.issuerUrl = issuerUrl;
    Config.Users.oidc.clientId = 'test-client-id';
    Config.Users.oidc.clientSecret = 'test-client-secret';
    Config.Users.oidc.redirectUri = 'http://localhost:8081/pgapi/auth/oidc/callback';
    Config.Users.oidc.scopes = ['openid', 'profile', 'email'];
    Config.Users.oidc.usernameClaim = 'preferred_username';
    Config.Users.oidc.emailClaim = 'email';
    Config.Users.oidc.allowedDomains = [];
    Config.Users.oidc.autoCreateUser = true;

    mockOidc.setClaims({
      sub: 'route-user-1',
      preferred_username: 'oidc_route_user',
      email: 'oidc_route_user@example.com'
    });
  };

  const tearDown = async () => {
    OIDCAuthService.reset();
    await ObjectManagers.reset();
    await SQLConnection.close();
    await sqlHelper.clearDB();
  };

  describe('When OIDC is disabled', () => {
    beforeEach(setUp);
    afterEach(tearDown);

    it('GET /auth/oidc/login should return 404', async () => {
      Config.Users.oidc.enabled = false;
      const res = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/auth/oidc/login');
      res.should.have.status(404);
    });

    it('GET /auth/oidc/callback should return 404', async () => {
      Config.Users.oidc.enabled = false;
      const res = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/auth/oidc/callback');
      res.should.have.status(404);
    });
  });

  describe('When OIDC is enabled', () => {
    beforeEach(setUp);
    afterEach(tearDown);

    it('GET /auth/oidc/login should redirect to IdP authorization URL and set session', async () => {
      const res = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/auth/oidc/login')
        .redirects(0);

      res.should.have.status(302);
      res.headers.should.have.property('location');
      const location = res.headers['location'];
      location.should.contain('/auth?');
      location.should.contain('client_id=test-client-id');
      location.should.contain('code_challenge=');
      location.should.contain('code_challenge_method=S256');

      res.headers.should.have.property('set-cookie');
    });

    for (const [base, redirect, required] of [['', '/', true], ['/photos/family/', '/photos/family/', true],
      ['', '/', false], ['/photos/family/', '/photos/family/', false]] as const) {
      it('restores the account with urlBase ' + JSON.stringify(base) + ' and login ' + (required ? 'required' : 'optional'), async () => {
        Config.Server.urlBase = base;
        Config.Users.authenticationRequired = required;
        const visitorBeforeLogin = required ? null : await request.execute(server.Server).get(Config.Server.apiPath + '/user/me');
        const visitorToken = visitorBeforeLogin && RouteTestingHelper.getCsrfToken(visitorBeforeLogin);
        // 1. Hit /auth/oidc/login to initiate flow and receive session cookie
        const login = request.execute(server.Server)
          .get(Config.Server.apiPath + '/auth/oidc/login')
          .redirects(0);
        if (visitorBeforeLogin) {
          visitorToken!.should.not.be.empty;
          login.set('Cookie', visitorBeforeLogin.headers['set-cookie']);
        }
        const loginRes = await login;

        loginRes.should.have.status(302);
        const sessionCookie = loginRes.headers['set-cookie'];
        sessionCookie.should.be.an('array').and.not.empty;

        const location = new URL(loginRes.headers['location']);
        const state = location.searchParams.get('state');
        should.exist(state);

        // 2. Hit /auth/oidc/callback with returned state and authorization code
        const cbRes = await request.execute(server.Server)
          .get(Config.Server.apiPath + '/auth/oidc/callback')
          .query({code: 'mock-auth-code', state})
          .set('Cookie', sessionCookie)
          .redirects(0);

        cbRes.should.have.status(302);
        cbRes.headers.should.have.property('location');
        cbRes.headers['location'].should.equal(redirect);

        // 3. Verify that the updated session cookie authenticates requests to /user/me
        const updatedCookie = cbRes.headers['set-cookie'] || sessionCookie;
        const meRes = await request.execute(server.Server)
          .get(Config.Server.apiPath + '/user/me')
          .set('Cookie', updatedCookie);

        meRes.should.have.status(200);
        meRes.body.should.be.a('object');
        should.equal(meRes.body.error, null);
        const user = meRes.body.result;
        user.should.have.property('name', 'oidc_route_user');
        user.should.have.property('role', UserRoles.Guest);
        user.should.have.property('id').that.is.a('number');
        user.should.not.have.property('password');

        if (!required) {
          const token = RouteTestingHelper.getCsrfToken(cbRes);
          token.should.not.be.empty;
          token.should.not.equal(visitorToken);
          RouteTestingHelper.getCsrfToken(meRes).should.equal(token);
          const rejected = await request.execute(server.Server)
            .post(Config.Server.apiPath + '/user/logout')
            .set('Cookie', updatedCookie)
            .set(CustomHeaders.csrfToken, visitorToken as string);
          rejected.should.have.status(403);
          const logout = await request.execute(server.Server)
            .post(Config.Server.apiPath + '/user/logout')
            .set('Cookie', meRes.headers['set-cookie'] || updatedCookie)
            .set(CustomHeaders.csrfToken, token);
          logout.should.have.status(200);
          const visitor = await request.execute(server.Server)
            .get(Config.Server.apiPath + '/user/me')
            .set('Cookie', logout.headers['set-cookie']);
          visitor.should.have.status(200);
          visitor.body.result.should.include({name: 'Guest', role: UserRoles.Guest});
          visitor.body.result.should.not.have.property('id');
        }
      });
    }
  });
});
