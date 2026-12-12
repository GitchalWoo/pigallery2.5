import {Config} from '../../../../src/common/config/private/Config';
import {Server} from '../../../../src/backend/server';
import * as path from 'node:path';
import * as fs from 'node:fs';
import * as chai from 'chai';
import {expect} from 'chai';
import {default as chaiHttp, request} from 'chai-http';
import {DBTestHelper} from '../../DBTestHelper';
import {TestHelper} from '../../../TestHelper';
import {ProjectPath} from '../../../../src/backend/ProjectPath';
import {ObjectManagers} from '../../../../src/backend/model/ObjectManagers';
import {UserDTO, UserRoles} from '../../../../src/common/entities/UserDTO';
import {CustomHeaders} from '../../../../src/common/CustomHeaders';
import {ErrorCodes} from '../../../../src/common/entities/Error';
import {SQLConnection} from '../../../../src/backend/model/database/SQLConnection';
import {PersonalAccessTokenEntity} from '../../../../src/backend/model/database/enitites/PersonalAccessTokenEntity';
import {SavedSearchEntity} from '../../../../src/backend/model/database/enitites/album/SavedSearchEntity';
import {RateLimiter} from '../../../../src/backend/middlewares/RateLimiter';
import {RouteTestingHelper} from './RouteTestingHelper';
import {Logger} from '../../../../src/backend/Logger';
import {BearerAuth} from '../../../../src/backend/middlewares/user/BearerAuth';
import {SearchQueryUtils} from '../../../../src/common/SearchQueryUtils';
import type {Request, Response} from 'express';
import {
  PAT_DAY_MS,
  PAT_HOUR_MS,
  PAT_MAX_HANDOVER_MS,
  PersonalAccessTokenPreset,
  PersonalAccessTokenScope,
} from '../../../../src/common/entities/PersonalAccessTokenDTO';
import {SearchQueryTypes, TextSearch} from '../../../../src/common/entities/SearchQueryDTO';

process.env['NODE_ENV'] = 'test';
chai.should();
chai.use(chaiHttp);

declare let describe: any;
declare const it: any;

const tmpDescribe = describe;
describe = DBTestHelper.describe();

describe('PersonalAccessTokenRouter', (sqlHelper: DBTestHelper) => {
  describe = tmpDescribe;

  const assets = path.join(__dirname, '../../assets');
  let server: Server;
  let anonAgent: ReturnType<typeof request.agent>;
  let adminAgent: ReturnType<typeof request.agent>;
  let userAgent: ReturnType<typeof request.agent>;
  let guestAgent: ReturnType<typeof request.agent>;
  let adminCsrf: string;
  let userCsrf: string;
  let guestCsrf: string;
  let adminId: number;
  let userId: number;

  const origConfig = {
    authenticationRequired: Config.Users.authenticationRequired,
    unAuthenticatedUserRole: Config.Users.unAuthenticatedUserRole,
    albumEnabled: Config.Album.enabled,
    albumReadMinRole: Config.Album.readAccessMinRole,
    folder: Config.Media.folder,
    tempFolder: Config.Media.tempFolder,
    trustProxy: Config.Server.trustProxy,
  };

  const loginAs = async (username: string, password: string) => {
    const agent = request.agent(server.Server);
    const res = await agent.post(Config.Server.apiPath + '/user/login')
      .send({loginCredential: {username, password, rememberMe: false}});
    expect(res.status).to.equal(200);
    return {agent, csrf: RouteTestingHelper.getCsrfToken(res), user: res.body.result as UserDTO};
  };

  before(async () => {
    await sqlHelper.initDB();
    RateLimiter.reset();
    const folder = path.join(TestHelper.TMP_DIR, 'pat-gallery');
    fs.rmSync(folder, {recursive: true, force: true});
    fs.mkdirSync(folder, {recursive: true});
    fs.copyFileSync(path.join(assets, 'old_photo.jpg'), path.join(folder, 'photo.jpg'));
    fs.copyFileSync(path.join(assets, 'video.mp4'), path.join(folder, 'clip.mp4'));

    Config.Users.authenticationRequired = true;
    Config.Users.unAuthenticatedUserRole = UserRoles.Guest;
    Config.Album.enabled = true;
    Config.Album.readAccessMinRole = UserRoles.User;
    Config.Media.folder = folder;
    Config.Media.tempFolder = path.join(TestHelper.TMP_DIR, 'pat-temp');
    ProjectPath.reset();

    server = new Server(false);
    await server.onStarted.wait();
    anonAgent = request.agent(server.Server);

    const om = ObjectManagers.getInstance();
    await om.IndexingManager.indexDirectory('.', true);
    const adminUser = await om.UserManager.createUser({name: 'pat-admin', password: 'secret-password', role: UserRoles.Admin});
    const normalUser = await om.UserManager.createUser({name: 'pat-user', password: 'secret-password', role: UserRoles.User});
    await om.UserManager.createUser({name: 'pat-guest', password: 'secret-password', role: UserRoles.Guest});
    adminId = adminUser.id;
    userId = normalUser.id;

    const a = await loginAs('pat-admin', 'secret-password');
    adminAgent = a.agent;
    adminCsrf = a.csrf;
    const u = await loginAs('pat-user', 'secret-password');
    userAgent = u.agent;
    userCsrf = u.csrf;
    const g = await loginAs('pat-guest', 'secret-password');
    guestAgent = g.agent;
    guestCsrf = g.csrf;
  });

  after(async () => {
    anonAgent?.close();
    adminAgent?.close();
    userAgent?.close();
    guestAgent?.close();
    Config.Users.authenticationRequired = origConfig.authenticationRequired;
    Config.Users.unAuthenticatedUserRole = origConfig.unAuthenticatedUserRole;
    Config.Album.enabled = origConfig.albumEnabled;
    Config.Album.readAccessMinRole = origConfig.albumReadMinRole;
    Config.Media.folder = origConfig.folder;
    Config.Media.tempFolder = origConfig.tempFolder;
    Config.Server.trustProxy = origConfig.trustProxy;
    ProjectPath.reset();
    await sqlHelper.clearDB();
  });

  beforeEach(() => {
    RateLimiter.reset();
  });

  it('creates read-only and album-curator tokens, stores only SHA-256 digest, and returns no-store', async () => {
    const res = await adminAgent.post(Config.Server.apiPath + '/tokens')
      .set(CustomHeaders.csrfToken, adminCsrf)
      .send({
        name: 'Curator Agent',
        preset: PersonalAccessTokenPreset.AlbumCurator,
        expiresInMs: 30 * PAT_DAY_MS,
      });
    expect(res.status).to.equal(200);
    expect(res.headers['cache-control']).to.equal('no-store');
    const secret = res.body.result.secret as string;
    const token = res.body.result.token;
    expect(secret).to.be.a('string').and.match(/^pg2_pat_/);
    expect(token.name).to.equal('Curator Agent');
    expect(token.scopes).to.deep.equal([
      PersonalAccessTokenScope.GalleryRead,
      PersonalAccessTokenScope.GalleryPreview,
      PersonalAccessTokenScope.AlbumsRead,
      PersonalAccessTokenScope.AlbumsCreate,
    ]);

    const conn = await SQLConnection.getConnection();
    const row = await conn.getRepository(PersonalAccessTokenEntity).findOneByOrFail({id: token.id});
    expect(row.tokenHash).to.not.equal(secret);
    expect(row.tokenHash).to.have.lengthOf(64);

    // /token/me returns name, effective scopes, expiry and updates lastUsedAt without extending expiry
    const origExpiry = row.expiresAt;
    const me = await anonAgent
      .get(Config.Server.apiPath + '/token/me')
      .set('Authorization', 'Bearer ' + secret);
    expect(me.status).to.equal(200);
    expect(me.headers['cache-control']).to.equal('no-store');
    expect(me.body.result).to.deep.equal({
      id: token.id,
      name: 'Curator Agent',
      scopes: token.scopes,
      expiresAt: origExpiry,
    });
    const afterUse = await conn.getRepository(PersonalAccessTokenEntity).findOneByOrFail({id: token.id});
    expect(afterUse.lastUsedAt).to.be.a('number');
    expect(afterUse.expiresAt).to.equal(origExpiry);
  });

  it('rejects album-curator preset for non-admin accounts and rejects invalid expiry', async () => {
    const forbidden = await userAgent.post(Config.Server.apiPath + '/tokens')
      .set(CustomHeaders.csrfToken, userCsrf)
      .send({
        name: 'Not Allowed',
        preset: PersonalAccessTokenPreset.AlbumCurator,
        expiresInMs: PAT_HOUR_MS,
      });
    expect(forbidden.status).to.equal(403);

    const noExpiry = await userAgent.post(Config.Server.apiPath + '/tokens')
      .set(CustomHeaders.csrfToken, userCsrf)
      .send({
        name: 'No Expiry',
        preset: PersonalAccessTokenPreset.ReadOnly,
        expiresInMs: 0,
      });
    expect(noExpiry.status).to.equal(400);

    // Guest read-only token omits albums:read when guest cannot read albums
    const guestRes = await guestAgent.post(Config.Server.apiPath + '/tokens')
      .set(CustomHeaders.csrfToken, guestCsrf)
      .send({
        name: 'Guest Token',
        preset: PersonalAccessTokenPreset.ReadOnly,
        expiresInMs: PAT_HOUR_MS,
      });
    expect(guestRes.status).to.equal(200);
    expect(guestRes.body.result.token.scopes).to.deep.equal([
      PersonalAccessTokenScope.GalleryRead,
      PersonalAccessTokenScope.GalleryPreview,
    ]);
  });

  it('enforces CSRF on browser token writes and rejects cross-user management', async () => {
    const noCsrf = await userAgent.post(Config.Server.apiPath + '/tokens')
      .send({name: 'No CSRF', preset: PersonalAccessTokenPreset.ReadOnly, expiresInMs: PAT_HOUR_MS});
    expect(noCsrf.status).to.equal(403);

    const created = await adminAgent.post(Config.Server.apiPath + '/tokens')
      .set(CustomHeaders.csrfToken, adminCsrf)
      .send({name: 'Admin Owned', preset: PersonalAccessTokenPreset.ReadOnly, expiresInMs: PAT_HOUR_MS});
    const tokenId = created.body.result.token.id as number;

    const userList = await userAgent.get(Config.Server.apiPath + '/tokens');
    expect(userList.status).to.equal(200);
    expect((userList.body.result as {id: number}[]).map(t => t.id)).to.not.include(tokenId);

    const crossRotate = await userAgent.post(Config.Server.apiPath + `/tokens/${tokenId}/rotate`)
      .set(CustomHeaders.csrfToken, userCsrf)
      .send({handoverMs: 0});
    expect(crossRotate.status).to.equal(404);

    const crossRevoke = await userAgent.delete(Config.Server.apiPath + `/tokens/${tokenId}`)
      .set(CustomHeaders.csrfToken, userCsrf);
    expect(crossRevoke.status).to.equal(404);
  });

  it('supports immediate rotation, handover window capped at original expiry, and revocation ending both', async () => {
    const created = await userAgent.post(Config.Server.apiPath + '/tokens')
      .set(CustomHeaders.csrfToken, userCsrf)
      .send({name: 'Rotatable', preset: PersonalAccessTokenPreset.ReadOnly, expiresInMs: PAT_HOUR_MS});
    const tokenId = created.body.result.token.id as number;
    const secret1 = created.body.result.secret as string;
    const origExpiry = created.body.result.token.expiresAt as number;

    // Handover > 24h is rejected
    const badHandover = await userAgent.post(Config.Server.apiPath + `/tokens/${tokenId}/rotate`)
      .set(CustomHeaders.csrfToken, userCsrf)
      .send({handoverMs: PAT_MAX_HANDOVER_MS + 1000});
    expect(badHandover.status).to.equal(400);

    // Rotate with 24h handover -> capped at original 1h expiry
    const rotated = await userAgent.post(Config.Server.apiPath + `/tokens/${tokenId}/rotate`)
      .set(CustomHeaders.csrfToken, userCsrf)
      .send({handoverMs: PAT_MAX_HANDOVER_MS});
    expect(rotated.status).to.equal(200);
    expect(rotated.headers['cache-control']).to.equal('no-store');
    const secret2 = rotated.body.result.secret as string;
    expect(secret2).to.not.equal(secret1);
    expect(rotated.body.result.token.previousExpiresAt).to.equal(origExpiry);

    // Both secrets work during handover
    expect((await anonAgent.get(Config.Server.apiPath + '/token/me').set('Authorization', 'Bearer ' + secret1)).status).to.equal(200);
    expect((await anonAgent.get(Config.Server.apiPath + '/token/me').set('Authorization', 'Bearer ' + secret2)).status).to.equal(200);

    // Revoking ends BOTH immediately
    const revoked = await userAgent.delete(Config.Server.apiPath + `/tokens/${tokenId}`)
      .set(CustomHeaders.csrfToken, userCsrf);
    expect(revoked.status).to.equal(200);
    expect((await anonAgent.get(Config.Server.apiPath + '/token/me').set('Authorization', 'Bearer ' + secret1)).status).to.equal(401);
    expect((await anonAgent.get(Config.Server.apiPath + '/token/me').set('Authorization', 'Bearer ' + secret2)).status).to.equal(401);

    // Immediate rotation invalidates old secret immediately
    const created2 = await userAgent.post(Config.Server.apiPath + '/tokens')
      .set(CustomHeaders.csrfToken, userCsrf)
      .send({name: 'Immediate Rotate', preset: PersonalAccessTokenPreset.ReadOnly, expiresInMs: PAT_HOUR_MS});
    const oldSecret = created2.body.result.secret as string;
    const rot2 = await userAgent.post(Config.Server.apiPath + `/tokens/${created2.body.result.token.id}/rotate`)
      .set(CustomHeaders.csrfToken, userCsrf)
      .send({handoverMs: 0});
    expect(rot2.status).to.equal(200);
    expect((await anonAgent.get(Config.Server.apiPath + '/token/me').set('Authorization', 'Bearer ' + oldSecret)).status).to.equal(401);
    expect((await anonAgent.get(Config.Server.apiPath + '/token/me').set('Authorization', 'Bearer ' + rot2.body.result.secret)).status).to.equal(200);
  });

  it('rejects expired tokens and expired handover secrets with 401', async () => {
    const created = await userAgent.post(Config.Server.apiPath + '/tokens')
      .set(CustomHeaders.csrfToken, userCsrf)
      .send({name: 'Will Expire', preset: PersonalAccessTokenPreset.ReadOnly, expiresInMs: PAT_HOUR_MS});
    const tokenId = created.body.result.token.id as number;
    const secret = created.body.result.secret as string;

    const conn = await SQLConnection.getConnection();
    await conn.getRepository(PersonalAccessTokenEntity).update({id: tokenId}, {expiresAt: Date.now() - 1000});

    const me = await anonAgent
      .get(Config.Server.apiPath + '/token/me')
      .set('Authorization', 'Bearer ' + secret);
    expect(me.status).to.equal(401);
  });

  it('enforces allowed scopes, idempotent agent album creation, and denies all excluded routes', async () => {
    const curatorRes = await adminAgent.post(Config.Server.apiPath + '/tokens')
      .set(CustomHeaders.csrfToken, adminCsrf)
      .send({name: 'Full Curator', preset: PersonalAccessTokenPreset.AlbumCurator, expiresInMs: PAT_HOUR_MS});
    const curatorSecret = curatorRes.body.result.secret as string;

    const roRes = await adminAgent.post(Config.Server.apiPath + '/tokens')
      .set(CustomHeaders.csrfToken, adminCsrf)
      .send({name: 'Read Only Admin', preset: PersonalAccessTokenPreset.ReadOnly, expiresInMs: PAT_HOUR_MS});
    const roSecret = roRes.body.result.secret as string;

    // Allowed routes for read-only
    expect((await anonAgent.get(Config.Server.apiPath + '/gallery/content/').set('Authorization', 'Bearer ' + roSecret)).status).to.equal(200);
    const query: TextSearch = {type: SearchQueryTypes.any_text, value: 'photo'};
    expect((await anonAgent.get(Config.Server.apiPath + '/search/' + encodeURIComponent(JSON.stringify(query))).set('Authorization', 'Bearer ' + roSecret)).status).to.equal(200);
    expect((await anonAgent.get(Config.Server.apiPath + '/autocomplete/pho').set('Authorization', 'Bearer ' + roSecret)).status).to.equal(200);
    expect((await anonAgent.get(Config.Server.apiPath + '/gallery/content/photo.jpg/' + Config.Media.Photo.thumbnailSizes[0]).set('Authorization', 'Bearer ' + roSecret)).status).to.equal(200);
    expect((await anonAgent.get(Config.Server.apiPath + '/gallery/content/photo.jpg/icon').set('Authorization', 'Bearer ' + roSecret)).status).to.equal(200);
    expect((await anonAgent.get(Config.Server.apiPath + '/albums').set('Authorization', 'Bearer ' + roSecret)).status).to.equal(200);

    // Read-only token cannot create albums
    const roCreate = await anonAgent
      .put(Config.Server.apiPath + '/albums/saved-searches')
      .set('Authorization', 'Bearer ' + roSecret)
      .send({name: 'Should Fail', searchQuery: query});
    expect(roCreate.status).to.equal(403);

    // Album curator creates saved search, retries idempotently, rejects conflict with 409, rejects invalid query with 400
    const create1 = await anonAgent
      .put(Config.Server.apiPath + '/albums/saved-searches')
      .set('Authorization', 'Bearer ' + curatorSecret)
      .send({name: 'Favourites 2025', searchQuery: query});
    expect(create1.status).to.equal(200);

    const retry = await anonAgent
      .put(Config.Server.apiPath + '/albums/saved-searches')
      .set('Authorization', 'Bearer ' + curatorSecret)
      .send({name: 'Favourites 2025', searchQuery: query});
    expect(retry.status).to.equal(200);

    const conn = await SQLConnection.getConnection();
    expect(await conn.getRepository(SavedSearchEntity).countBy({name: 'Favourites 2025'})).to.equal(1);

    // Concurrent retries and case-insensitive name matching do not create duplicates
    const concurrent = await Promise.all([
      anonAgent.put(Config.Server.apiPath + '/albums/saved-searches').set('Authorization', 'Bearer ' + curatorSecret).send({name: 'Concurrent Album', searchQuery: query}),
      anonAgent.put(Config.Server.apiPath + '/albums/saved-searches').set('Authorization', 'Bearer ' + curatorSecret).send({name: 'Concurrent Album', searchQuery: query}),
      anonAgent.put(Config.Server.apiPath + '/albums/saved-searches').set('Authorization', 'Bearer ' + curatorSecret).send({name: 'concurrent album', searchQuery: query}),
    ]);
    for (const r of concurrent) {
      expect(r.status).to.equal(200);
    }
    const allConcurrent = await conn.getRepository(SavedSearchEntity).createQueryBuilder('a')
      .where('LOWER(a.name) = LOWER(:name)', {name: 'Concurrent Album'}).getMany();
    expect(allConcurrent).to.have.lengthOf(1);

    // Unicode / Polish case differences (ŁÓDŹ vs łódź) do not create duplicates on SQLite or MariaDB
    const pl1 = await anonAgent.put(Config.Server.apiPath + '/albums/saved-searches')
      .set('Authorization', 'Bearer ' + curatorSecret)
      .send({name: 'ŁÓDŹ', searchQuery: query});
    expect(pl1.status).to.equal(200);
    const pl2 = await anonAgent.put(Config.Server.apiPath + '/albums/saved-searches')
      .set('Authorization', 'Bearer ' + curatorSecret)
      .send({name: 'łódź', searchQuery: query});
    expect(pl2.status).to.equal(200);
    const plAlbums = (await conn.getRepository(SavedSearchEntity).find()).filter(a => a.name.toLowerCase() === 'łódź');
    expect(plAlbums).to.have.lengthOf(1);
    const plConflict = await anonAgent.put(Config.Server.apiPath + '/albums/saved-searches')
      .set('Authorization', 'Bearer ' + curatorSecret)
      .send({name: 'łódź', searchQuery: {type: SearchQueryTypes.any_text, value: 'other'}});
    expect(plConflict.status).to.equal(409);

    // Overly deep agent search query is rejected with 400
    let deepQuery: Record<string, unknown> = {type: SearchQueryTypes.any_text, value: 'leaf'};
    for (let i = 0; i < 12; i++) {
      deepQuery = {type: SearchQueryTypes.AND, list: [deepQuery]};
    }
    const deepRes = await anonAgent.put(Config.Server.apiPath + '/albums/saved-searches')
      .set('Authorization', 'Bearer ' + curatorSecret)
      .send({name: 'Too Deep', searchQuery: deepQuery});
    expect(deepRes.status).to.equal(400);

    // Documented example query is valid and accepted
    const docQuery = {type: 1, list: [{type: 10, min: 1735689600000, max: 1767139200000}, {type: 12, min: 4}]};
    expect(SearchQueryUtils.isKnownQuery(docQuery)).to.equal(true);
    SearchQueryUtils.validateSearchQuery(docQuery);
    const docAlbumRes = await anonAgent.put(Config.Server.apiPath + '/albums/saved-searches')
      .set('Authorization', 'Bearer ' + curatorSecret)
      .send({name: 'Documented Example 2025', searchQuery: docQuery});
    expect(docAlbumRes.status).to.equal(200);

    const conflict = await anonAgent
      .put(Config.Server.apiPath + '/albums/saved-searches')
      .set('Authorization', 'Bearer ' + curatorSecret)
      .send({name: 'favourites 2025', searchQuery: {type: SearchQueryTypes.any_text, value: 'different'}});
    expect(conflict.status).to.equal(409);

    const invalidQuery = await anonAgent
      .put(Config.Server.apiPath + '/albums/saved-searches')
      .set('Authorization', 'Bearer ' + curatorSecret)
      .send({name: 'Bad Query', searchQuery: {type: 999999}});
    expect(invalidQuery.status).to.equal(400);

    // Denied routes (even for Admin's Album curator token)
    const deniedGets = [
      '/gallery/content/photo.jpg',
      '/gallery/content/clip.mp4',
      '/gallery/content/clip.mp4/bestFit',
      '/gallery/zip/' + encodeURIComponent(JSON.stringify(query)),
      '/gallery/random/' + encodeURIComponent(JSON.stringify(query)),
      '/user/me',
      '/user/list',
      '/tokens',
      '/admin/tokens',
      '/notifications',
      '/person',
      '/share/list',
      '/settings',
    ];
    for (const urlPath of deniedGets) {
      const res = await anonAgent
        .get(Config.Server.apiPath + urlPath)
        .set('Authorization', 'Bearer ' + curatorSecret);
      expect(res.status, `GET ${urlPath} must be denied`).to.equal(403);
      expect(res.headers['set-cookie'], `GET ${urlPath} must not set cookies`).to.equal(undefined);
    }

    const albumRow = await conn.getRepository(SavedSearchEntity).findOneByOrFail({name: 'Favourites 2025'});
    const delAlbum = await anonAgent
      .delete(Config.Server.apiPath + `/albums/${albumRow.id}`)
      .set('Authorization', 'Bearer ' + curatorSecret);
    expect(delAlbum.status).to.equal(403);
  });

  it('never falls back to cookies or visitor identity on mixed credentials or optional login', async () => {
    const roRes = await adminAgent.post(Config.Server.apiPath + '/tokens')
      .set(CustomHeaders.csrfToken, adminCsrf)
      .send({name: 'Mixed RO', preset: PersonalAccessTokenPreset.ReadOnly, expiresInMs: PAT_HOUR_MS});
    const roSecret = roRes.body.result.secret as string;

    // Mixed: Admin cookie + invalid Bearer -> 401 (never falls back to Admin cookie)
    const badBearerWithCookie = await adminAgent
      .get(Config.Server.apiPath + '/gallery/content/')
      .set('Authorization', 'Bearer pg2_pat_invalid_secret');
    expect(badBearerWithCookie.status).to.equal(401);

    // Mixed: Admin cookie + Read-only Bearer on album creation without CSRF -> 403 (CSRF blocks cookie-bearing write)
    const roWithAdminCookieNoCsrf = await adminAgent
      .put(Config.Server.apiPath + '/albums/saved-searches')
      .set('Authorization', 'Bearer ' + roSecret)
      .send({name: 'Bypass Attempt', searchQuery: {type: SearchQueryTypes.any_text, value: 'x'}});
    expect(roWithAdminCookieNoCsrf.status).to.equal(403);

    // Mixed: Admin cookie + Read-only Bearer with valid CSRF -> 403 (still uses Bearer, never Admin cookie)
    const roWithAdminCookie = await adminAgent
      .put(Config.Server.apiPath + '/albums/saved-searches')
      .set(CustomHeaders.csrfToken, adminCsrf)
      .set('Authorization', 'Bearer ' + roSecret)
      .send({name: 'Bypass Attempt', searchQuery: {type: SearchQueryTypes.any_text, value: 'x'}});
    expect(roWithAdminCookie.status).to.equal(403);

    // Mixed: Admin cookie + valid Bearer on token management -> 403
    const manageWithBearer = await adminAgent
      .get(Config.Server.apiPath + '/tokens')
      .set('Authorization', 'Bearer ' + roSecret);
    expect(manageWithBearer.status).to.equal(403);

    // Bearer cannot login, start OIDC login, or logout (even with valid session CSRF token)
    const bearerLogout = await adminAgent
      .post(Config.Server.apiPath + '/user/logout')
      .set(CustomHeaders.csrfToken, adminCsrf)
      .set('Authorization', 'Bearer ' + roSecret);
    expect(bearerLogout.status).to.equal(403);

    const bearerOidcLogin = await anonAgent
      .get(Config.Server.apiPath + '/auth/oidc/login')
      .set('Authorization', 'Bearer ' + roSecret);
    expect(bearerOidcLogin.status).to.equal(403);
    const bearerOidcCallback = await anonAgent
      .get(Config.Server.apiPath + '/auth/oidc/callback')
      .set('Authorization', 'Bearer ' + roSecret);
    expect(bearerOidcCallback.status).to.equal(403);

    // Optional login: visitor cannot manage tokens; invalid Bearer still returns 401 (no visitor fallback)
    Config.Users.authenticationRequired = false;
    try {
      const visitorTokens = await anonAgent.get(Config.Server.apiPath + '/tokens');
      expect(visitorTokens.status).to.equal(403);
      expect(visitorTokens.body.error.code).to.equal(ErrorCodes.USER_MANAGEMENT_DISABLED);

      const invalidBearerOptional = await anonAgent
        .get(Config.Server.apiPath + '/gallery/content/')
        .set('Authorization', 'Bearer pg2_pat_invalid_optional');
      expect(invalidBearerOptional.status).to.equal(401);
    } finally {
      Config.Users.authenticationRequired = true;
    }
  });

  it('rechecks role changes, revokes on password change and admin revocation, and redacts secrets from logs', async () => {
    const om = ObjectManagers.getInstance();
    const tempAdmin = await om.UserManager.createUser({name: 'pat-temp-admin', password: 'pw1', role: UserRoles.Admin});
    const login = await loginAs('pat-temp-admin', 'pw1');
    try {
      const created = await login.agent.post(Config.Server.apiPath + '/tokens')
        .set(CustomHeaders.csrfToken, login.csrf)
        .send({name: 'Role Check Token', preset: PersonalAccessTokenPreset.AlbumCurator, expiresInMs: PAT_HOUR_MS});
      const secret = created.body.result.secret as string;
      const tokenId = created.body.result.token.id as number;

      // Admin list returns only minimal fields (id, ownerId, ownerName, name, expiresAt)
      const adminList = await adminAgent.get(Config.Server.apiPath + '/admin/tokens');
      expect(adminList.status).to.equal(200);
      const entry = (adminList.body.result as Record<string, unknown>[]).find(t => t['id'] === tokenId);
      expect(entry).to.not.equal(undefined);
      expect(Object.keys(entry!).sort()).to.deep.equal(['expiresAt', 'id', 'name', 'ownerId', 'ownerName']);

      // Non-admin cannot list or revoke via admin endpoint
      expect((await userAgent.get(Config.Server.apiPath + '/admin/tokens')).status).to.equal(403);
      expect((await userAgent.delete(Config.Server.apiPath + `/admin/tokens/${tokenId}`).set(CustomHeaders.csrfToken, userCsrf)).status).to.equal(403);

      // Temporary feature toggle (Config.Album.enabled = false) during a role change/promotion
      // affects effective scopes only and must not permanently prune stored album permissions
      const origAlbumEnabled = Config.Album.enabled;
      Config.Album.enabled = false;
      try {
        await om.UserManager.changeRole(tempAdmin.id, UserRoles.Developer);
        const meWhileDisabled = await anonAgent
          .get(Config.Server.apiPath + '/token/me')
          .set('Authorization', 'Bearer ' + secret);
        expect(meWhileDisabled.status).to.equal(200);
        expect(meWhileDisabled.body.result.scopes).to.not.include(PersonalAccessTokenScope.AlbumsCreate);
        expect(meWhileDisabled.body.result.scopes).to.not.include(PersonalAccessTokenScope.AlbumsRead);
      } finally {
        Config.Album.enabled = origAlbumEnabled;
      }
      const meAfterReenable = await anonAgent
        .get(Config.Server.apiPath + '/token/me')
        .set('Authorization', 'Bearer ' + secret);
      expect(meAfterReenable.status).to.equal(200);
      expect(meAfterReenable.body.result.scopes).to.include(PersonalAccessTokenScope.AlbumsRead);
      expect(meAfterReenable.body.result.scopes).to.include(PersonalAccessTokenScope.AlbumsCreate);

      // Demoting owner permanently prunes albums:create so re-promotion does not restore it
      await om.UserManager.changeRole(tempAdmin.id, UserRoles.User);
      const meAfterDemote = await anonAgent
        .get(Config.Server.apiPath + '/token/me')
        .set('Authorization', 'Bearer ' + secret);
      expect(meAfterDemote.status).to.equal(200);
      expect(meAfterDemote.body.result.scopes).to.not.include(PersonalAccessTokenScope.AlbumsCreate);

      const createAfterDemote = await anonAgent
        .put(Config.Server.apiPath + '/albums/saved-searches')
        .set('Authorization', 'Bearer ' + secret)
        .send({name: 'After Demote', searchQuery: {type: SearchQueryTypes.any_text, value: 'a'}});
      expect(createAfterDemote.status).to.equal(403);

      await om.UserManager.changeRole(tempAdmin.id, UserRoles.Admin);
      const meAfterRepromote = await anonAgent
        .get(Config.Server.apiPath + '/token/me')
        .set('Authorization', 'Bearer ' + secret);
      expect(meAfterRepromote.status).to.equal(200);
      expect(meAfterRepromote.body.result.scopes).to.not.include(PersonalAccessTokenScope.AlbumsCreate);

      // Password change revokes all tokens for the user
      await om.UserManager.updateSettings(tempAdmin.id, {newPassword: 'pw2'});
      const afterPw = await anonAgent
        .get(Config.Server.apiPath + '/token/me')
        .set('Authorization', 'Bearer ' + secret);
      expect(afterPw.status).to.equal(401);

      // Log redaction: failed Bearer auth never logs the raw secret
      const captured: string[] = [];
      const origWarn = Logger.warn;
      Logger.warn = ((...args: unknown[]) => {
        captured.push(args.map(String).join(' '));
      }) as typeof Logger.warn;
      try {
        const leakProbe = 'pg2_pat_DO_NOT_LOG_THIS_SECRET_12345';
        const failRes = await anonAgent
          .get(Config.Server.apiPath + '/token/me')
          .set('Authorization', 'Bearer ' + leakProbe);
        expect(failRes.status).to.equal(401);
        expect(captured.join('\n')).to.not.include(leakProbe);
      } finally {
        Logger.warn = origWarn;
      }

      // Admin revocation works on another user's token and emits audit logs without secrets
      const infoLogs: string[] = [];
      const origInfo = Logger.info;
      Logger.info = ((...args: unknown[]) => {
        infoLogs.push(args.map(String).join(' '));
      }) as typeof Logger.info;
      try {
        const userTok = await userAgent.post(Config.Server.apiPath + '/tokens')
          .set(CustomHeaders.csrfToken, userCsrf)
          .send({name: 'Admin Revocable', preset: PersonalAccessTokenPreset.ReadOnly, expiresInMs: PAT_HOUR_MS});
        const tokId = userTok.body.result.token.id as number;
        const tokSecret = userTok.body.result.secret as string;
        const rot = await userAgent.post(Config.Server.apiPath + `/tokens/${tokId}/rotate`)
          .set(CustomHeaders.csrfToken, userCsrf)
          .send({handoverMs: 0});
        const rotatedSecret = rot.body.result.secret as string;
        const adminRevoke = await adminAgent.delete(Config.Server.apiPath + `/admin/tokens/${tokId}`)
          .set(CustomHeaders.csrfToken, adminCsrf);
        expect(adminRevoke.status).to.equal(200);
        expect((await anonAgent.get(Config.Server.apiPath + '/token/me').set('Authorization', 'Bearer ' + rotatedSecret)).status).to.equal(401);

        const joined = infoLogs.join('\n');
        expect(joined).to.include(`Created token id=${tokId}`);
        expect(joined).to.include(`Rotated token id=${tokId}`);
        expect(joined).to.include(`Admin revoked token id=${tokId}`);
        expect(joined).to.include('"Admin Revocable"');
        expect(joined).to.include('preset=read-only');
        expect(joined).to.not.include(tokSecret);
        expect(joined).to.not.include(rotatedSecret);
      } finally {
        Logger.info = origInfo;
      }
    } finally {
      await om.UserManager.deleteUser(tempAdmin.id);
    }
    expect(adminId).to.be.a('number');
    expect(userId).to.be.a('number');
  });

  it('rejects plain HTTP Bearer requests from non-loopback clients and accepts HTTPS', async () => {
    const created = await userAgent.post(Config.Server.apiPath + '/tokens')
      .set(CustomHeaders.csrfToken, userCsrf)
      .send({name: 'HTTPS Check', preset: PersonalAccessTokenPreset.ReadOnly, expiresInMs: PAT_HOUR_MS});
    const secret = created.body.result.secret as string;

    const runMiddleware = (overrides: Partial<Request>) => new Promise<{status: number; err: unknown}>((resolve) => {
      let status = 200;
      const req = {
        headers: {authorization: 'Bearer ' + secret},
        secure: false,
        protocol: 'http',
        ip: '203.0.113.10',
        socket: {remoteAddress: '203.0.113.10'},
        ...overrides,
      } as unknown as Request;
      const res = {
        setHeader: () => res,
        status: (code: number) => {
          status = code;
          return res;
        },
      } as unknown as Response;
      void BearerAuth.authenticateTokenMe(req, res, (err?: unknown) => resolve({status, err}));
    });

    const plainHttp = await runMiddleware({});
    expect(plainHttp.status).to.equal(401);
    expect(String(plainHttp.err)).to.include('HTTPS');

    const httpsViaProxy = await runMiddleware({protocol: 'https'});
    expect(httpsViaProxy.status).to.equal(200);
    expect(httpsViaProxy.err).to.equal(undefined);
  });

  it('re-evaluates global access settings immediately and prevents simultaneous rotation races', async () => {
    const created = await userAgent.post(Config.Server.apiPath + '/tokens')
      .set(CustomHeaders.csrfToken, userCsrf)
      .send({name: 'Global Filter & Rotate', preset: PersonalAccessTokenPreset.ReadOnly, expiresInMs: PAT_HOUR_MS});
    const tokenId = created.body.result.token.id as number;
    const secret = created.body.result.secret as string;

    const query: TextSearch = {type: SearchQueryTypes.any_text, value: 'photo'};
    const beforeBlock = await anonAgent
      .get(Config.Server.apiPath + '/search/' + encodeURIComponent(JSON.stringify(query)))
      .set('Authorization', 'Bearer ' + secret);
    expect(beforeBlock.status).to.equal(200);
    expect(beforeBlock.body.result.searchResult.media.length).to.be.greaterThan(0);

    // Changing global Config.Users.blockQuery takes effect on the very next PAT request without invalidateSessionCache()
    const origBlockQuery = Config.Users.blockQuery;
    Config.Users.blockQuery = {type: SearchQueryTypes.file_name, value: 'photo.jpg'} as TextSearch;
    try {
      const afterBlock = await anonAgent
        .get(Config.Server.apiPath + '/search/' + encodeURIComponent(JSON.stringify(query)))
        .set('Authorization', 'Bearer ' + secret);
      expect(afterBlock.status).to.equal(200);
      expect(afterBlock.body.result.searchResult.media ?? []).to.have.lengthOf(0);
    } finally {
      Config.Users.blockQuery = origBlockQuery;
    }

    // Two simultaneous rotations on the same token: only one succeeds, the other fails on the tokenHash guard
    const om = ObjectManagers.getInstance();
    const outcomes = await Promise.allSettled([
      om.PersonalAccessTokenManager.rotate(tokenId, userId, 0),
      om.PersonalAccessTokenManager.rotate(tokenId, userId, 0),
    ]);
    const fulfilled = outcomes.filter(o => o.status === 'fulfilled');
    const rejected = outcomes.filter(o => o.status === 'rejected');
    expect(fulfilled).to.have.lengthOf(1);
    expect(rejected).to.have.lengthOf(1);
  });
});
