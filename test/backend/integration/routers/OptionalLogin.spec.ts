import {expect} from 'chai';
import {setTimeout as delay} from 'node:timers/promises';
import {request} from 'chai-http';
import {Config} from '../../../../src/common/config/private/Config';
import {CustomHeaders} from '../../../../src/common/CustomHeaders';
import {ErrorCodes} from '../../../../src/common/entities/Error';
import {QueryParams} from '../../../../src/common/QueryParams';
import {SearchQueryTypes, TextSearchQueryMatchTypes} from '../../../../src/common/entities/SearchQueryDTO';
import {UserRoles} from '../../../../src/common/entities/UserDTO';
import {RateLimiter} from '../../../../src/backend/middlewares/RateLimiter';
import {ObjectManagers} from '../../../../src/backend/model/ObjectManagers';
import {Server} from '../../../../src/backend/server';
import {DBTestHelper} from '../../DBTestHelper';
import {RouteTestingHelper} from './RouteTestingHelper';

DBTestHelper.describe()('Optional login', (db) => {
  let server: Server;
  const credentials = {username: 'optional-account', password: 'optional-test-password'};
  const api = (path: string) => Config.Server.apiPath + path;

  beforeEach(async () => {
    await db.initDB();
    RateLimiter.reset();
    Config.Users.authenticationRequired = false;
    Config.Users.unAuthenticatedUserRole = UserRoles.Guest;
    server = new Server(false);
    await server.onStarted.wait();
  });
  afterEach(db.clearDB);

  const createAccount = (role: UserRoles) => ObjectManagers.getInstance().UserManager.createUser({
    id: null, name: credentials.username, password: credentials.password, role,
  });

  // the client has to notice the end of an account session (frontend: ErrorInterceptor), not silently become the visitor
  // the Accept header of Angular's HttpClient; <img> asks for images
  const APP_ACCEPT = 'application/json, text/plain, */*';
  const IMAGE_ACCEPT = 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8';
  const appGet = (agent: ReturnType<typeof request.agent>, path: string) => agent.get(api(path)).set('Accept', APP_ACCEPT);
  const expectSessionEnded = async (agent: ReturnType<typeof request.agent>) => {
    const ended = await appGet(agent, '/gallery/content/');
    expect(ended.status).to.equal(401);
    expect(ended.body.error.code).to.equal(ErrorCodes.NOT_AUTHENTICATED);
  };
  const revokeSession = async (agent: ReturnType<typeof request.agent>, accountId: number) => {
    expect((await agent.post(api('/user/login')).send({loginCredential: credentials})).status).to.equal(200);
    await ObjectManagers.getInstance().UserManager.updateSettings(accountId, {newPassword: credentials.password}, UserRoles.Admin);
  };

  for (const role of [UserRoles.Guest, UserRoles.Admin]) {
    it('restores the account and returns to visitor ' + UserRoles[role] + ' after logout', async () => {
      Config.Users.unAuthenticatedUserRole = role;
      await createAccount(UserRoles.Admin);
      const agent = request.agent(server.Server);
      try {
        const visitor = await agent.get(api('/user/me'));
        expect(visitor.status).to.equal(200);
        expect(visitor.body.result).to.include({name: UserRoles[role], role});
        expect(visitor.body.result).not.to.have.property('id');
        const visitorToken = RouteTestingHelper.getCsrfToken(visitor);
        expect(visitorToken).not.to.be.empty;
        expect((await agent.get(api('/user/list'))).status).to.equal(403);

        const login = await agent.post(api('/user/login')).send({loginCredential: credentials});
        expect(login.status).to.equal(200);
        expect(login.body.result).to.include({name: credentials.username, role: UserRoles.Admin});
        expect(login.body.result.id).to.be.a('number');
        expect((await agent.get(api('/user/me'))).body.result).to.deep.equal(login.body.result);
        expect((await agent.get(api('/user/list'))).status).to.equal(200);

        expect((await agent.post(api('/user/logout'))).status).to.equal(403);
        const token = RouteTestingHelper.getCsrfToken(login);
        expect(token).not.to.equal(visitorToken);
        expect((await agent.post(api('/user/logout')).set(CustomHeaders.csrfToken, visitorToken)).status).to.equal(403);
        expect((await agent.post(api('/user/logout')).set(CustomHeaders.csrfToken, token)).status).to.equal(200);
        expect((await agent.get(api('/user/me'))).body.result).to.deep.equal(visitor.body.result);
        expect((await agent.get(api('/user/list'))).status).to.equal(403);
      } finally {
        await agent.close();
      }
    });
  }

  it('uses a signed-in account’s role even when a visitor would have more rights', async () => {
    Config.Users.unAuthenticatedUserRole = UserRoles.Admin;
    await createAccount(UserRoles.User);
    const agent = request.agent(server.Server);
    try {
      expect((await agent.post(api('/user/login')).send({loginCredential: credentials})).status).to.equal(200);
      expect((await agent.get(api('/user/me'))).body.result.role).to.equal(UserRoles.User);
      const list = await agent.get(api('/user/list'));
      expect(list.status).to.equal(403);
      expect(list.body.error.code).to.equal(ErrorCodes.NOT_AUTHORISED);
    } finally {
      await agent.close();
    }
  });

  it('enforces CSRF and request origin on writes allowed to the visitor role', async () => {
    Config.Users.unAuthenticatedUserRole = UserRoles.Admin;
    const agent = request.agent(server.Server);
    const endpoint = api('/albums/saved-searches');
    try {
      const firstWrite = await agent.put(endpoint);
      expect(firstWrite.status).to.equal(403);
      expect(firstWrite.body.error.message).to.include('CSRF');
      const me = await agent.get(api('/user/me'));
      const token = RouteTestingHelper.getCsrfToken(me);
      expect(token).not.to.be.empty;
      expect((await agent.put(endpoint).set(CustomHeaders.csrfToken, 'incorrect')).status).to.equal(403);
      expect((await agent.put(endpoint).set(CustomHeaders.csrfToken, token).set('Sec-Fetch-Site', 'cross-site')).status).to.equal(403);
      // With a valid token the request reaches the album handler and gets its input error.
      const permitted = await agent.put(endpoint).set(CustomHeaders.csrfToken, token);
      expect(permitted.status).to.equal(400);
      expect(permitted.body.error.code).to.equal(ErrorCodes.INPUT_ERROR);
      expect((await agent.post(api('/user/login')).set('Origin', 'https://other.example')).status).to.equal(403);
    } finally {
      await agent.close();
    }
  });

  it('answers one 401 after an expired or revoked account session, then the visitor', async () => {
    const account = await createAccount(UserRoles.Admin);
    const expires = request.agent(server.Server);
    const revoked = request.agent(server.Server);
    const timeout = Config.Server.sessionTimeout;
    try {
      Config.Server.sessionTimeout = 1;
      expect((await expires.post(api('/user/login')).send({loginCredential: credentials})).status).to.equal(200);
      await delay(5);
      Config.Server.sessionTimeout = timeout;
      await expectSessionEnded(expires);
      expect((await expires.get(api('/user/me'))).body.result.role).to.equal(UserRoles.Guest);

      expect((await revoked.post(api('/user/login')).send({loginCredential: credentials})).status).to.equal(200);
      await ObjectManagers.getInstance().UserManager.updateSettings(account.id, {newPassword: 'changed'}, UserRoles.Admin);
      await expectSessionEnded(revoked);
      expect((await revoked.get(api('/user/me'))).body.result.role).to.equal(UserRoles.Guest);
    } finally {
      Config.Server.sessionTimeout = timeout;
      await expires.close();
      await revoked.close();
    }
  });

  it('keeps the ended-session 401 for the app when media requests come first', async () => {
    const account = await createAccount(UserRoles.Admin);
    const agent = request.agent(server.Server);
    try {
      await revokeSession(agent, account.id);
      // a thumbnail (<img>) cannot show the 401 to the app: it is served as the visitor and keeps the marker
      const thumbnail = await agent.get(api('/gallery/content/missing.jpg/240')).set('Accept', IMAGE_ACCEPT);
      expect(thumbnail.status).not.to.equal(401);
      expect((await agent.get(api('/gallery/content/')).set('Accept', IMAGE_ACCEPT)).status).not.to.equal(401);
      await expectSessionEnded(agent);
      // told once: the visitor from now on
      const visitor = await appGet(agent, '/user/me');
      expect(visitor.status).to.equal(200);
      expect(visitor.body.result.role).to.equal(UserRoles.Guest);
    } finally {
      await agent.close();
    }
  });

  it('drops the ended-session marker when a page is rendered or the user signs in again', async () => {
    const account = await createAccount(UserRoles.Admin);
    const rendered = request.agent(server.Server);
    const signedIn = request.agent(server.Server);
    try {
      await revokeSession(rendered, account.id);
      await rendered.get(api('/gallery/content/')).set('Accept', IMAGE_ACCEPT);
      // a reloaded page starts as the visitor (server-rendered user), so the app needs no 401 afterwards
      expect((await rendered.get('/')).status).to.equal(200);
      expect((await appGet(rendered, '/user/me')).body.result.role).to.equal(UserRoles.Guest);

      await revokeSession(signedIn, account.id);
      await signedIn.get(api('/gallery/content/')).set('Accept', IMAGE_ACCEPT);
      expect((await signedIn.post(api('/user/login')).send({loginCredential: credentials})).status).to.equal(200);
      const me = await appGet(signedIn, '/user/me');
      expect(me.status).to.equal(200);
      expect(me.body.result.role).to.equal(UserRoles.Admin);
    } finally {
      await rendered.close();
      await signedIn.close();
    }
  });

  it('requires the correct share session for an explicit password-protected link when sharing is enabled', async () => {
    Config.Users.unAuthenticatedUserRole = UserRoles.Admin;
    Config.Sharing.enabled = true;
    const account = await createAccount(UserRoles.Admin);
    const sharing = await ObjectManagers.getInstance().SharingManager.createSharing({
      id: null,
      sharingKey: 'optional-test-share',
      creator: account,
      expires: Date.now() + 60_000,
      timeStamp: Date.now(),
      password: 'share-password',
      preventDownload: true,
      searchQuery: null,
      directoryQuery: {type: SearchQueryTypes.directory, value: 'test', matchType: TextSearchQueryMatchTypes.exact_match},
    });
    const share = '?' + QueryParams.gallery.sharingKey_query + '=' + sharing.sharingKey;
    const agent = request.agent(server.Server);
    try {
      const visitor = await agent.get(api('/user/me'));
      const missing = await agent.get(api('/user/me') + share);
      expect(missing.status).to.equal(401);
      expect(missing.body.error.code).to.equal(ErrorCodes.NOT_AUTHENTICATED_SHARING);

      const login = await agent.post(api('/share/login') + share).send({password: 'share-password'});
      expect(login.status).to.equal(200);
      expect(RouteTestingHelper.getCsrfToken(login)).not.to.equal(RouteTestingHelper.getCsrfToken(visitor));
      const me = await agent.get(api('/user/me') + share);
      expect(me.body.result).to.include({usedSharingKey: sharing.sharingKey, role: UserRoles.LimitedGuest, preventDownload: true});
    } finally {
      await agent.close();
    }
  });
});
