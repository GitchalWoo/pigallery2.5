import {expect} from 'chai';
import * as path from 'node:path';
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
import {ProjectPath} from '../../../../src/backend/ProjectPath';
import {DBTestHelper} from '../../DBTestHelper';
import {RouteTestingHelper} from './RouteTestingHelper';

DBTestHelper.describe()('Optional login', (db) => {
  let server: Server;
  const credentials = {username: 'optional-account', password: 'optional-test-password'};
  const api = (p: string) => Config.Server.apiPath + p;

  beforeEach(async () => {
    await db.initDB();
    RateLimiter.reset();
    Config.Users.authenticationRequired = false;
    Config.Users.unAuthenticatedUserRole = UserRoles.Guest;
    // other specs leave a temporary media folder behind; the gallery requests here need an existing one
    Config.Media.folder = path.join(__dirname, '../../assets');
    ProjectPath.reset();
    server = new Server(false);
    await server.onStarted.wait();
  });
  afterEach(async () => {
    // later specs expect required login
    Config.Users.authenticationRequired = true;
    Config.Users.unAuthenticatedUserRole = UserRoles.Admin;
    await db.clearDB();
  });

  const createAccount = (role: UserRoles) => ObjectManagers.getInstance().UserManager.createUser({
    id: null, name: credentials.username, password: credentials.password, role,
  });

  // The app names its account (frontend: AccountInterceptor) and has to notice when that account's session ended
  // (ErrorInterceptor), not silently become the visitor. Media and downloads carry no header.
  type Agent = ReturnType<typeof request.agent>;
  const IMAGE_ACCEPT = 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8';
  const appGet = (agent: Agent, path: string, accountId: number) =>
    agent.get(api(path)).set('Accept', 'application/json, text/plain, */*').set(CustomHeaders.account, String(accountId));
  const mediaGet = (agent: Agent, path: string) => agent.get(api(path)).set('Accept', IMAGE_ACCEPT);
  const expectSessionEnded = async (agent: Agent, accountId: number) => {
    const ended = await appGet(agent, '/gallery/content/', accountId);
    expect(ended.status).to.equal(401);
    expect(ended.body.error.code).to.equal(ErrorCodes.NOT_AUTHENTICATED);
  };
  const expectVisitor = async (agent: Agent) => {
    const me = await agent.get(api('/user/me'));
    expect(me.status).to.equal(200);
    expect(me.body.result.role).to.equal(UserRoles.Guest);
    expect(me.body.result).not.to.have.property('id');
  };
  const signIn = async (agent: Agent) => {
    const login = await agent.post(api('/user/login')).send({loginCredential: credentials});
    expect(login.status).to.equal(200);
    return login;
  };
  const revoke = (accountId: number) =>
    ObjectManagers.getInstance().UserManager.updateSettings(accountId, {newPassword: credentials.password}, UserRoles.Admin);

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

  it('answers 401 to the app after an expired or revoked account session, the visitor otherwise', async () => {
    const account = await createAccount(UserRoles.Admin);
    const expires = request.agent(server.Server);
    const revoked = request.agent(server.Server);
    const timeout = Config.Server.sessionTimeout;
    try {
      Config.Server.sessionTimeout = 1;
      await signIn(expires);
      await delay(5);
      Config.Server.sessionTimeout = timeout;
      await expectSessionEnded(expires, account.id);
      // no session state: the app gets the 401 until it drops the account
      await expectSessionEnded(expires, account.id);
      await expectVisitor(expires);

      await signIn(revoked);
      await ObjectManagers.getInstance().UserManager.updateSettings(account.id, {newPassword: 'changed'}, UserRoles.Admin);
      await expectSessionEnded(revoked, account.id);
      await expectVisitor(revoked);
    } finally {
      Config.Server.sessionTimeout = timeout;
      await expires.close();
      await revoked.close();
    }
  });

  it('serves media as the visitor without taking the app\'s 401, also when the responses overlap', async () => {
    const account = await createAccount(UserRoles.Admin);
    const agent = request.agent(server.Server);
    const slowMedia = request.agent(server.Server);
    try {
      const staleCookie = ([] as string[]).concat((await signIn(agent)).headers['set-cookie']).map((c) => c.split(';')[0]).join('; ');
      await revoke(account.id);
      // a thumbnail and an app request start with the same ended session
      const [thumbnail, app] = await Promise.all([
        mediaGet(agent, '/gallery/content/missing.jpg/240'),
        appGet(agent, '/gallery/content/', account.id)
      ]);
      expect(thumbnail.status).not.to.equal(401);
      expect(app.status).to.equal(401);
      // a slow media response writes the ended session back after the app handled its 401: no spurious 401
      const late = await slowMedia.get(api('/gallery/content/')).set('Cookie', staleCookie).set('Accept', IMAGE_ACCEPT);
      expect(late.status).to.equal(200);
      const visitor = await slowMedia.get(api('/user/me')).set('Cookie', staleCookie);
      expect(visitor.body.result.role).to.equal(UserRoles.Guest);
      await expectVisitor(agent);
    } finally {
      await agent.close();
      await slowMedia.close();
    }
  });

  it('tells every open tab of the account, whatever the other tabs loaded first', async () => {
    const account = await createAccount(UserRoles.Admin);
    // tabs share the cookie jar
    const browser = request.agent(server.Server);
    try {
      await signIn(browser);
      await revoke(account.id);
      await mediaGet(browser, '/gallery/content/');
      // a new tab renders as the visitor
      expect((await browser.get('/')).status).to.equal(200);
      await expectVisitor(browser);
      // the first tab still shows the account: its next request is told
      await expectSessionEnded(browser, account.id);

      // signing out in one tab ends the account in the others too
      await signIn(browser);
      const signedIn = await browser.get(api('/user/me'));
      const token = RouteTestingHelper.getCsrfToken(signedIn);
      expect((await browser.post(api('/user/logout')).set(CustomHeaders.csrfToken, token)).status).to.equal(200);
      await expectSessionEnded(browser, account.id);
      // a new sign-in serves the account again
      await signIn(browser);
      const me = await appGet(browser, '/user/me', account.id);
      expect(me.body.result.role).to.equal(UserRoles.Admin);
      expect((await appGet(browser, '/gallery/content/', account.id)).status).to.equal(200);
    } finally {
      await browser.close();
    }
  });

  it('never runs a write of an ended account session as the visitor', async () => {
    Config.Users.unAuthenticatedUserRole = UserRoles.Admin;
    const account = await createAccount(UserRoles.Admin);
    const client = request.agent(server.Server);
    try {
      const token = RouteTestingHelper.getCsrfToken(await signIn(client));
      await revoke(account.id);
      // an API client without the account header (Accept: */*)
      const write = await client.put(api('/albums/saved-searches')).set('Accept', '*/*').set(CustomHeaders.csrfToken, token);
      expect(write.status).to.equal(401);
      expect(write.body.error.code).to.equal(ErrorCodes.NOT_AUTHENTICATED);
    } finally {
      await client.close();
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
