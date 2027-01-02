import {Config} from '../../../../src/common/config/private/Config';
import {Server} from '../../../../src/backend/server';
import {LoginCredential} from '../../../../src/common/entities/LoginCredential';
import {UserDTO, UserRoles} from '../../../../src/common/entities/UserDTO';
import {SQLConnection} from '../../../../src/backend/model/database/SQLConnection';
import {ObjectManagers} from '../../../../src/backend/model/ObjectManagers';
import {QueryParams} from '../../../../src/common/QueryParams';
import {SearchQueryTypes, SomeOfSearchQuery, TextSearch} from '../../../../src/common/entities/SearchQueryDTO';
import {Utils} from '../../../../src/common/Utils';
import {SuperAgentStatic} from 'superagent';
import {RouteTestingHelper} from './RouteTestingHelper';
import {RateLimiter} from '../../../../src/backend/middlewares/RateLimiter';
import {CookieNames} from '../../../../src/common/CookieNames';
import {CustomHeaders} from '../../../../src/common/CustomHeaders';
import {ErrorCodes} from '../../../../src/common/entities/Error';
import {DatabaseType, DirectorySearchConfig} from '../../../../src/common/config/private/PrivateConfig';
import * as chai from "chai";
import {default as chaiHttp, request} from "chai-http";
import {DBTestHelper} from '../../DBTestHelper';
import {UserEntity} from '../../../../src/backend/model/database/enitites/UserEntity';
import {ProjectPath} from '../../../../src/backend/ProjectPath';
import * as fs from 'node:fs';
import * as path from 'node:path';

process.env['NODE_ENV'] = 'test';
const should = chai.should();
chai.use(chaiHttp);

describe('UserRouter', () => {
  const sqlHelper = new DBTestHelper(DatabaseType.sqlite);

  const testUser: UserDTO = {
    id: 1,
    name: 'test',
    password: 'test',
    projectionKey: DBTestHelper.defaultSession.user.projectionKey,
    role: UserRoles.User
  };
  const {password, ...expectedUser} = testUser;
  let server: Server;
  const setUp = async (albumRole: UserRoles = undefined!) => {
    RateLimiter.reset();
    await sqlHelper.initDB();
    if (albumRole !== undefined) {
      Config.Users.authenticationRequired = true;
      Config.Album.readAccessMinRole = albumRole;
    }

    server = new Server(false);
    await server.onStarted.wait();
    await ObjectManagers.getInstance().init();
    testUser.id = (await ObjectManagers.getInstance().UserManager.createUser(Utils.clone(testUser))).id;
    expectedUser.id = testUser.id;
    await SQLConnection.close();
  };
  const tearDown = async () => {
    await sqlHelper.clearDB()
  };



  const login = async (srv: Server): Promise<any> => {
    const result = await (request.execute(srv.Server) as SuperAgentStatic)
      .post(Config.Server.apiPath + '/user/login')
      .send({
        loginCredential: {
          password: testUser.password,
          username: testUser.name,
          rememberMe: false
        } as LoginCredential
      });

    RouteTestingHelper.shouldBeValidUIUser(result, expectedUser);
    return result;
  };


  describe('/POST user/login', () => {
    beforeEach(setUp);
    afterEach(tearDown);
    it('it should login', async () => {
      Config.Users.authenticationRequired = true;
      await login(server);

    });
    it('logs in when authentication is optional', async () => {
      Config.Users.authenticationRequired = false;
      await login(server);
    });

    // #1305: renderError keeps the status of the rate limiter, it is not the 500 of GENERAL_ERROR
    it('answers too many login attempts with 429 and Retry-After', async () => {
      Config.Users.authenticationRequired = true;
      const origDisabled = process.env['DISABLE_RATE_LIMITING'];
      delete process.env['DISABLE_RATE_LIMITING'];
      try {
        let result;
        for (let i = 0; i < 11; ++i) {
          result = await request.execute(server.Server)
            .post(Config.Server.apiPath + '/user/login')
            .send({loginCredential: {username: testUser.name, password: 'wrong'}});
        }
        result!.should.have.status(429);
        should.exist(result!.headers['retry-after']);
        should.equal(result!.body.error?.code, ErrorCodes.GENERAL_ERROR);
        should.equal(result!.body.result, null);
      } finally {
        if (origDisabled !== undefined) {
          process.env['DISABLE_RATE_LIMITING'] = origDisabled;
        }
        RateLimiter.reset();
      }
    });

    it('rejects a wrong password with the credential error', async () => {
      Config.Users.authenticationRequired = true;
      const result = await request.execute(server.Server)
        .post(Config.Server.apiPath + '/user/login')
        .send({loginCredential: {username: testUser.name, password: 'wrong'}});
      result.should.have.status(401);
      should.equal(result.body.error?.code, ErrorCodes.CREDENTIAL_NOT_FOUND);
      should.equal(result.body.result, null);
    });

    // remember me checked: the cookie survives a browser restart; unchecked: a session cookie, ends with the browser session
    const sessionCookie = async (rememberMe: boolean): Promise<string> => {
      const result = await request.execute(server.Server)
        .post(Config.Server.apiPath + '/user/login')
        .send({loginCredential: {username: testUser.name, password: testUser.password, rememberMe} as LoginCredential});
      RouteTestingHelper.shouldBeValidUIUser(result, expectedUser);
      const cookies = result.headers['set-cookie'] as unknown as string[];
      const cookie = cookies.find(c => c.startsWith(CookieNames.session + '='));
      should.exist(cookie);
      return cookie!;
    };

    it('sets a persistent session cookie with remember me', async () => {
      Config.Users.authenticationRequired = true;
      const cookie = await sessionCookie(true);
      const expires = cookie.match(/;\s*expires=([^;]+)/i);
      should.exist(expires, cookie);
      const lifetime = new Date(expires![1]).getTime() - Date.now();
      // whole seconds in the header
      lifetime.should.be.within(Config.Server.sessionTimeout - 60000, Config.Server.sessionTimeout + 1000);
      cookie.should.match(/;\s*httponly/i);
      cookie.should.match(/;\s*samesite=lax/i);
    });

    it('sets a browser session cookie without remember me', async () => {
      Config.Users.authenticationRequired = true;
      const cookie = await sessionCookie(false);
      cookie.should.not.match(/;\s*expires=/i);
      cookie.should.not.match(/;\s*max-age=/i);
      cookie.should.match(/;\s*httponly/i);
    });

    it('should login with a "some of" block query, set for the user or for everyone', async () => {
      Config.Users.authenticationRequired = true;
      const blockQuery = {
        type: SearchQueryTypes.SOME_OF, min: 2, list: ['a', 'b', 'c'].map(value => ({type: SearchQueryTypes.keyword, value} as TextSearch))
      } as SomeOfSearchQuery;
      const loginStatus = async (name: string): Promise<number> => (await request.execute(server.Server)
        .post(Config.Server.apiPath + '/user/login')
        .send({loginCredential: {username: name, password: 'pass', rememberMe: false} as LoginCredential})).status;
      const um = ObjectManagers.getInstance().UserManager;
      await um.createUser({name: 'blocked', password: 'pass', role: UserRoles.User, overrideAllowBlockList: true, blockQuery} as Partial<UserDTO> as UserDTO);
      await um.createUser({name: 'boss', password: 'pass', role: UserRoles.Admin} as UserDTO);
      const defaultQuery = Config.Users.blockQuery;
      const status: Record<string, number> = {user: await loginStatus('blocked')};
      Config.Users.blockQuery = blockQuery;
      try {
        status['global'] = await loginStatus('boss');
      } finally {
        Config.Users.blockQuery = defaultQuery;
      }
      status.should.deep.equal({user: 200, global: 200});
    });

    it('uses a single signed session cookie and does not rewrite it on immediate follow-up requests', async () => {
      Config.Users.authenticationRequired = true;
      const loginRes = await request.execute(server.Server)
        .post(Config.Server.apiPath + '/user/login')
        .send({loginCredential: {username: testUser.name, password: testUser.password, rememberMe: true} as LoginCredential});
      RouteTestingHelper.shouldBeValidUIUser(loginRes, expectedUser);

      const loginCookies = (loginRes.headers['set-cookie'] as unknown as string[]) || [];
      const sessionCookies = loginCookies.filter(c => c.startsWith(CookieNames.session + '='));
      const sigCookies = loginCookies.filter(c => c.startsWith(CookieNames.session + '.sig='));
      sessionCookies.should.have.length(1);
      sigCookies.should.have.length(0);

      const cookiePair = sessionCookies[0].split(';')[0];
      await new Promise(resolve => setTimeout(resolve, 10));

      const meRes = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Cookie', cookiePair);
      RouteTestingHelper.shouldBeValidUIUser(meRes, expectedUser);
      const meCookies = (meRes.headers['set-cookie'] as unknown as string[]) || [];
      meCookies.filter(c => c.startsWith(CookieNames.session)).should.have.length(0);

      const albumsRes = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/albums')
        .set('Cookie', cookiePair);
      albumsRes.should.have.status(200);
      const albumsCookies = (albumsRes.headers['set-cookie'] as unknown as string[]) || [];
      albumsCookies.filter(c => c.startsWith(CookieNames.session)).should.have.length(0);
    });

    it('should login with an invalid directory list, also if it is set for everyone', async () => {
      Config.Users.authenticationRequired = true;
      await ObjectManagers.getInstance().UserManager.createUser({name: 'boss', password: 'pass', role: UserRoles.Admin} as UserDTO);
      Config.Users.blockDirectoryList = [new DirectorySearchConfig('')];
      try {
        const result = await request.execute(server.Server)
          .post(Config.Server.apiPath + '/user/login')
          .send({loginCredential: {username: 'boss', password: 'pass', rememberMe: false} as LoginCredential});
        result.should.have.status(200);
      } finally {
        Config.Users.blockDirectoryList = [];
      }
    });

  });

  describe('fresh install', () => {
    beforeEach(setUp);
    afterEach(tearDown);

    for (const required of [true, false]) {
      it('generates a password ' + (required ? 'when login is required' : 'on an optional-login install') +
        ' even when the default-user warning is suppressed', async () => {
        Config.Users.authenticationRequired = required;
        const bootstrapFile = path.join(ProjectPath.getAbsolutePath(Config.Database.dbFolder), 'admin-bootstrap.txt');
        fs.rmSync(bootstrapFile, {force: true});
        await (await SQLConnection.getConnection()).getRepository(UserEntity).clear();
        // the tests themselves get admin/admin: create the first admin as a real install does
        const env = process.env['NODE_ENV'];
        const suppress = Config.Users.suppressDefUserWarn;
        process.env['NODE_ENV'] = 'production';
        Config.Users.suppressDefUserWarn = true;
        try {
          await SQLConnection.init();
        } finally {
          process.env['NODE_ENV'] = env;
          Config.Users.suppressDefUserWarn = suppress;
        }

        const password = /^Password: (.+)$/m.exec(fs.readFileSync(bootstrapFile, 'utf8'))![1];
        password.should.not.equal('admin');
        const loginAs = (pw: string) => request.execute(server.Server)
          .post(Config.Server.apiPath + '/user/login')
          .send({loginCredential: {username: 'admin', password: pw, rememberMe: false} as LoginCredential});

        const wrong = await loginAs('admin');
        wrong.should.have.status(401);
        should.equal(wrong.body.error?.code, ErrorCodes.CREDENTIAL_NOT_FOUND);

        const res = await loginAs(password);
        res.should.have.status(200);
        should.equal(res.body.error, null);
        res.body.result.name.should.equal('admin');
        res.body.result.role.should.equal(UserRoles.Admin);
      });
    }
  });


  describe('management role limits', () => {
    let previousAlbumRole: UserRoles;
    let previousAuth: boolean;

    beforeEach(async () => {
      previousAlbumRole = Config.Album.readAccessMinRole;
      previousAuth = Config.Users.authenticationRequired;
      await setUp(UserRoles.Admin);
    });

    afterEach(async () => {
      Config.Album.readAccessMinRole = previousAlbumRole;
      Config.Users.authenticationRequired = previousAuth;
      await tearDown();
    });

    const headersFor = async (username: string, password: string) => {
      const loginResult = await request.execute(server.Server).post(Config.Server.apiPath + '/user/login')
        .send({loginCredential: {username, password}});
      loginResult.should.have.status(200);
      const cookies = (loginResult.headers['set-cookie'] as unknown as string[]).map(cookie => cookie.split(';')[0]);
      const token = cookies.find(cookie => cookie.startsWith(CookieNames.csrfToken + '='))!.split('=')[1];
      return {Cookie: cookies.join('; '), 'X-CSRF-TOKEN': token};
    };

    it('guards changes and deletion of higher-role accounts while allowing administration of lower roles', async () => {
      const manager = ObjectManagers.getInstance().UserManager;
      await manager.createUser({name: 'manager', role: UserRoles.Admin, password: 'pass'} as UserDTO);
      const developer = await manager.createUser({name: 'developer', role: UserRoles.Developer, password: 'pass'} as UserDTO);
      const headers = await headersFor('manager', 'pass');
      const api = () => request.execute(server.Server);
      const userUrl = Config.Server.apiPath + '/user/';
      for (const operation of [
        () => api().post(userUrl + developer.id + '/role').send({newRole: UserRoles.Admin}),
        () => api().post(userUrl + developer.id + '/settings').send({settings: {newPassword: 'changed'}}),
        () => api().delete(userUrl + developer.id)
      ]) {
        const result = await operation().set(headers);
        should.equal(result.body.error?.code, ErrorCodes.NOT_AUTHORISED);
        result.should.have.status(403);
      }
      const allowed = await api().post(userUrl + testUser.id + '/role').send({newRole: UserRoles.Admin}).set(headers);
      should.equal(allowed.body.error, null);
      should.equal((await manager.findOne({id: testUser.id}))!.role, UserRoles.Admin);
      should.equal((await manager.findOne({id: developer.id}))!.role, UserRoles.Developer);
    });

    // #1315: before, the second admin let the admin lower their own role (notSelfRequestOr2Admins)
    it('does not let an admin lower their own role, even when there is another admin', async () => {
      const manager = ObjectManagers.getInstance().UserManager;
      const admin = await manager.createUser({name: 'manager', role: UserRoles.Admin, password: 'pass'} as UserDTO);
      await manager.createUser({name: 'other_admin', role: UserRoles.Admin, password: 'pass'} as UserDTO);
      const headers = await headersFor('manager', 'pass');
      const result = await request.execute(server.Server)
        .post(Config.Server.apiPath + '/user/' + admin.id + '/role').send({newRole: UserRoles.User}).set(headers);
      result.should.have.status(403);
      should.equal(result.body.error?.code, ErrorCodes.NOT_AUTHORISED);
      should.equal((await manager.findOne({id: admin.id}))!.role, UserRoles.Admin);
    });

    it('requires the configured role to list albums and Admin to write albums', async () => {
      const headers = await headersFor(testUser.name, testUser.password!);
      const api = () => request.execute(server.Server);
      const albums = Config.Server.apiPath + '/albums';
      for (const operation of [() => api().get(albums), () => api().put(albums + '/saved-searches'), () => api().delete(albums + '/1')]) {
        const result = await operation().set(headers);
        result.should.have.status(403);
        should.equal(result.body.error?.code, ErrorCodes.NOT_AUTHORISED);
      }
      await ObjectManagers.getInstance().UserManager.createUser({name: 'manager', role: UserRoles.Admin, password: 'pass'} as UserDTO);
      const adminHeaders = await headersFor('manager', 'pass');
      const allowed = await api().get(albums).set(adminHeaders);
      should.equal(allowed.body.error, null);
      allowed.should.have.status(200);
    });

    it('unlinks the pair only with CSRF and sufficient role, then ends the target session', async () => {
      const manager = ObjectManagers.getInstance().UserManager;
      const identity = {oidcIssuer: 'https://idp.example', oidcSubject: 'test-sub'};
      const admin = await manager.createUser({name: 'manager', role: UserRoles.Admin, password: 'pass', ...identity} as UserDTO);
      const target = await manager.createUser({name: 'linked_user', role: UserRoles.User, password: 'pass', ...identity} as UserDTO);
      const developer = await manager.createUser({name: 'developer', role: UserRoles.Developer, password: 'pass', ...identity} as UserDTO);
      const adminHeaders = await headersFor(admin.name, 'pass');
      const targetHeaders = await headersFor(target.name, 'pass');
      const api = () => request.execute(server.Server);
      const unlink = (id: number) => api().delete(Config.Server.apiPath + '/user/' + id + '/oidc');
      const missingCsrf = await unlink(target.id).set('Cookie', adminHeaders.Cookie);
      should.equal(missingCsrf.body.error?.code, ErrorCodes.NOT_AUTHORISED);
      missingCsrf.body.error.message.should.contain('CSRF');
      // the code is kept, the status tells that it is forbidden
      missingCsrf.should.have.status(403);
      (await unlink(target.id).set(targetHeaders)).should.have.status(403);
      (await unlink(developer.id).set(adminHeaders)).should.have.status(403);
      (await unlink(admin.id).set(adminHeaders)).should.have.status(403);
      should.equal((await manager.findOne({id: target.id}))!.oidcSubject, identity.oidcSubject);

      const response = await unlink(target.id).set(adminHeaders);
      response.should.have.status(200);
      should.equal(response.body.error, null);
      const updated = await manager.findOne({id: target.id});
      should.equal(updated!.oidcIssuer, null);
      should.equal(updated!.oidcSubject, null);
      (await api().get(Config.Server.apiPath + '/user/me').set(targetHeaders)).should.have.status(401);
    });

    it('uses the configured visitor role and disables account management without password protection', async () => {
      Config.Users.authenticationRequired = false;
      const api = () => request.execute(server.Server);
      Config.Users.unAuthenticatedUserRole = UserRoles.Guest;
      const visitor = await api().get(Config.Server.apiPath + '/user/me');
      visitor.should.have.status(200);
      should.equal(visitor.body.result.role, UserRoles.Guest);
      (await api().get(Config.Server.apiPath + '/user/list')).should.have.status(403);

      Config.Users.unAuthenticatedUserRole = UserRoles.Admin;
      const userList = await api().get(Config.Server.apiPath + '/user/list');
      should.equal(userList.body.error?.code, ErrorCodes.USER_MANAGEMENT_DISABLED);
      Config.Users.unAuthenticatedUserRole = UserRoles.Guest;
    });

    it('should not let an admin change an existing user by creating one with its id', async () => {
      const um = ObjectManagers.getInstance().UserManager;
      const dev = {name: 'developer', password: 'dev', role: UserRoles.Developer} as UserDTO;
      const devId = (await um.createUser(Utils.clone(dev))).id;
      const before = Utils.clone(await um.findOne({id: devId}));
      await um.createUser({name: 'manager', role: UserRoles.Admin, password: 'pass'} as UserDTO);
      const adminHeaders = await headersFor('manager', 'pass');

      const create = (newUser: object) => request.execute(server.Server)
        .put(Config.Server.apiPath + '/user').set(adminHeaders).send({newUser});
      await create({id: devId, name: 'taken over', password: 'new pass', role: UserRoles.Admin});
      await create({id: String(devId), name: 'taken over 2', password: 'new pass', role: UserRoles.Admin});
      const res = await create({id: devId, name: dev.name, password: 'new pass', role: UserRoles.User});
      res.body.error.code.should.equal(ErrorCodes.USER_CREATION_ERROR);

      chai.expect(await um.findOne({id: devId})).to.deep.equal(before);
      chai.expect(await um.findOne({name: dev.name, password: 'dev'})).to.not.equal(null);
    });

    it('should create a user only with the fields an admin may set', async () => {
      const um = ObjectManagers.getInstance().UserManager;
      await um.createUser({name: 'manager', role: UserRoles.Admin, password: 'pass'} as UserDTO);
      const adminHeaders = await headersFor('manager', 'pass');
      const allowed = {
        name: 'new user',
        role: UserRoles.User,
        overrideAllowBlockList: true,
        allowQuery: {type: SearchQueryTypes.any_text, value: 'cat'},
        blockQuery: {type: SearchQueryTypes.any_text, value: 'dog'},
        allowDirectoryList: [{type: SearchQueryTypes.directory, value: 'public'}],
        blockDirectoryList: [{type: SearchQueryTypes.directory, value: 'private'}]
      };

      const res = await request.execute(server.Server)
        .put(Config.Server.apiPath + '/user')
        .set(adminHeaders)
        .send({newUser: {...allowed, password: 'pass', oidcIssuer: 'https://idp', oidcSubject: '123'}});
      should.equal(res.body.error, null);

      const stored = await um.findOne({name: allowed.name, password: 'pass'});
      chai.expect(stored).to.deep.include({...allowed, oidcIssuer: null, oidcSubject: null});
    });
  });

  describe('/GET user/me', () => {
    beforeEach(setUp);
    afterEach(tearDown);
    it('it should GET the authenticated user', async () => {
      Config.Users.authenticationRequired = true;

      const loginRes = await login(server);

      const result = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me')
        .set('Cookie', loginRes.res.headers['set-cookie']);

      RouteTestingHelper.shouldBeValidUIUser(result, expectedUser);
    });

    it('it should not authenticate', async () => {
      Config.Users.authenticationRequired = true;

      const result = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me');

      result.should.have.status(401);
    });

    it('it should authenticate as user with sharing key', async () => {
      Config.Users.authenticationRequired = true;
      Config.Sharing.enabled = true;
      Config.Sharing.passwordRequired = true;

      const sharingKey = (await RouteTestingHelper.createSharing(testUser, 'pass')).sharingKey;


      const loginRes = await login(server);
      const q: Record<string, string> = {};
      q[QueryParams.gallery.sharingKey_query] = sharingKey;
      const result = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me?' + QueryParams.gallery.sharingKey_query + '=' + sharingKey)
        .set('Cookie', loginRes.res.headers['set-cookie']);

      // should return with logged in user, not limited sharing one
      RouteTestingHelper.shouldBeValidUIUser(result, expectedUser);
    });


    it('it should authenticate with sharing key', async () => {
      Config.Users.authenticationRequired = true;
      Config.Sharing.enabled = true;
      Config.Sharing.passwordRequired = false;
      const sharing = (await RouteTestingHelper.createSharing(testUser));


      const q: Record<string, string> = {};
      q[QueryParams.gallery.sharingKey_query] = sharing.sharingKey;
      const result = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me?' + QueryParams.gallery.sharingKey_query + '=' + sharing.sharingKey);

      RouteTestingHelper.shouldBeValidUIUser(result, RouteTestingHelper.getExpectedSharingUserForUI(sharing));
    });

    it('it should not authenticate with sharing key without password', async () => {
      Config.Users.authenticationRequired = true;
      Config.Sharing.enabled = true;
      Config.Sharing.passwordRequired = true;
      const sharing = (await RouteTestingHelper.createSharing(testUser, 'pass_secret'));


      const q: Record<string, string> = {};
      q[QueryParams.gallery.sharingKey_query] = sharing.sharingKey;
      const result = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me?' + QueryParams.gallery.sharingKey_query + '=' + sharing.sharingKey);

      result.should.have.status(401);
      result.body.should.be.a('object');
      result.body.error.should.be.a('object');
      should.equal(result.body.error.code, ErrorCodes.NOT_AUTHENTICATED_SHARING);
    });

    it('it should authenticate as guest', async () => {
      Config.Users.authenticationRequired = false;

      const result = await request.execute(server.Server)
        .get(Config.Server.apiPath + '/user/me');

      const expectedGuestUser = {
        name: UserRoles[Config.Users.unAuthenticatedUserRole],
        projectionKey: DBTestHelper.defaultSession.user.projectionKey,
        role: Config.Users.unAuthenticatedUserRole
      } as UserDTO;


      RouteTestingHelper.shouldBeValidUIUser(result, expectedGuestUser);
    });
  });

  describe('/POST user/logout', () => {
    beforeEach(setUp);
    afterEach(tearDown);

    it('it should log out the user', async () => {
      Config.Users.authenticationRequired = true;
      const agent = request.agent(server.Server);
      const loginRes = await agent.post(Config.Server.apiPath + '/user/login')
        .send({loginCredential: {password: testUser.password, username: testUser.name, rememberMe: false} as LoginCredential});
      RouteTestingHelper.shouldBeValidUIUser(loginRes, expectedUser);

      const res = await agent.post(Config.Server.apiPath + '/user/logout')
        .set(CustomHeaders.csrfToken, RouteTestingHelper.getCsrfToken(loginRes));
      res.should.have.status(200);

      const me = await agent.get(Config.Server.apiPath + '/user/me');
      me.should.have.status(401);
      agent.close();
    });

    it('it should log out the sharing user', async () => {
      Config.Users.authenticationRequired = true;
      Config.Sharing.enabled = true;
      Config.Sharing.passwordRequired = false;
      const sharing = (await RouteTestingHelper.createSharing(testUser, 'pass_secret'));
      const agent = request.agent(server.Server);

      const loginRes = await agent.post(Config.Server.apiPath + '/share/login?' + QueryParams.gallery.sharingKey_query + '=' + sharing.sharingKey)
        .send({password: 'pass_secret'});
      RouteTestingHelper.shouldBeValidUIUser(loginRes, RouteTestingHelper.getExpectedSharingUserForUI(sharing));

      const res = await agent.post(Config.Server.apiPath + '/user/logout')
        .set(CustomHeaders.csrfToken, RouteTestingHelper.getCsrfToken(loginRes));
      res.should.have.status(200);

      // password protected sharing needs a new login
      const me = await agent.get(Config.Server.apiPath + '/user/me?' + QueryParams.gallery.sharingKey_query + '=' + sharing.sharingKey);
      me.should.have.status(401);
      should.equal(me.body.error.code, ErrorCodes.NOT_AUTHENTICATED_SHARING);
      agent.close();
    });
  });
});
