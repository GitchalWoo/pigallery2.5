import * as chai from 'chai';
import {expect} from 'chai';
import {default as chaiHttp, request} from 'chai-http';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {Config} from '../../../../src/common/config/private/Config';
import {
  PAT_DAY_MS,
  PersonalAccessTokenPreset,
} from '../../../../src/common/entities/PersonalAccessTokenDTO';
import {SearchQueryTypes} from '../../../../src/common/entities/SearchQueryDTO';
import {UserRoles} from '../../../../src/common/entities/UserDTO';
import {ProjectPath} from '../../../../src/backend/ProjectPath';
import {RateLimiter} from '../../../../src/backend/middlewares/RateLimiter';
import {ObjectManagers} from '../../../../src/backend/model/ObjectManagers';
import {Server} from '../../../../src/backend/server';
import {TestHelper} from '../../../TestHelper';
import {DBTestHelper} from '../../DBTestHelper';

process.env['NODE_ENV'] = 'test';
chai.should();
chai.use(chaiHttp);

declare let describe: any;
declare const it: any;

interface ExpressLayer {
  route?: {
    path: string | RegExp | (string | RegExp)[];
    methods: Record<string, boolean>;
  };
}

interface DiscoveredRoute {
  method: string;
  pattern: string;
  url: string;
  allowKey: string;
}

const VALID_SEARCH_QUERY = encodeURIComponent(JSON.stringify({
  type: SearchQueryTypes.any_text,
  value: 'photo',
}));

/**
 * Exhaustive route-table contract test for HTTP Bearer (Personal Access Token) auth.
 *
 * Introspects Express's live router stack on Server and probes EVERY registered API route
 * with both a valid Album-curator PAT and an invalid Bearer token:
 *   1. No route outside the small explicit allowlist may ever accept a Bearer token (must return 401/403).
 *   2. An invalid Bearer token must be rejected (401/403) on every API route.
 *   3. Set-Cookie must NEVER be emitted on any Bearer request (allowed or denied).
 *
 * Adding a new API route automatically puts it under this test; adding a new RegExp API route
 * requires adding a concrete sample URL below so it cannot silently slip past coverage.
 */
const tmpDescribe = describe;
describe = DBTestHelper.describe({mysql: false});

describe('BearerRouteMatrix', (sqlHelper: DBTestHelper) => {
  describe = tmpDescribe;

  const assets = path.join(__dirname, '../../assets');
  let server: Server;
  let agent: ReturnType<typeof request.agent>;
  let validToken: string;

  const origConfig = {
    authenticationRequired: Config.Users.authenticationRequired,
    unAuthenticatedUserRole: Config.Users.unAuthenticatedUserRole,
    albumEnabled: Config.Album.enabled,
    albumReadMinRole: Config.Album.readAccessMinRole,
    folder: Config.Media.folder,
    tempFolder: Config.Media.tempFolder,
    oidcEnabled: Config.Users.oidc.enabled,
    uploadEnabled: Config.Upload.enabled,
  };

  // Explicit allowlist of (METHOD + normalized route descriptor) permitted for Bearer tokens.
  // Any route NOT listed here MUST reject Bearer tokens with 401 or 403.
  const ALLOWED_BEARER_ROUTES = new Set<string>([
    'GET /token/me',
    'GET /albums',
    'PUT /albums/saved-searches',
    'GET /gallery/content (directory)',
    'GET /gallery/ (root)',
    'GET /gallery/content/<photo>/<size>',
    'GET /gallery/content/<video>/<size>',
    'GET /gallery/content/<photo>/icon',
    'GET /gallery/content/<video>/icon',
    'GET /search/<query>',
    'GET /autocomplete/<value>',
  ]);

  const materializeStringRoute = (apiPath: string, routePath: string): {url: string; allowKey: string} => {
    const relative = routePath.startsWith(apiPath) ? routePath.slice(apiPath.length) : routePath;
    const url = routePath
      .replace(/:id\b/g, '1')
      .replace(/:name\b/g, 'test')
      .replace(/:sharingKey\b/g, 'test-share')
      .replace(/:directory\b/g, 'sub')
      .replace(/:searchQueryDTO\b/g, VALID_SEARCH_QUERY)
      .replace(/:[a-zA-Z0-9_]+/g, 'test')
      .replace(/\*/g, 'test');
    return {url, allowKey: relative};
  };

  const materializeRegExpRoute = (apiPath: string, re: RegExp): {url: string; allowKey: string} | null => {
    const src = re.source.replace(/\\\//g, '/');
    // LoggerRouter's prefix logger (calls next(), not a terminal API endpoint).
    if (src === `^${apiPath}`) {
      return null;
    }

    const candidates: {match: (s: string) => boolean; url: string; allowKey: string}[] = [
      {
        match: s => s.includes('/gallery/content(?:/(?<directory>'),
        url: `${apiPath}/gallery/content/`,
        allowKey: '/gallery/content (directory)',
      },
      {
        match: s => s.includes('/gallery/{0,2}$') || s.includes('/gallery\\/{0,2}$'),
        url: `${apiPath}/gallery/`,
        allowKey: '/gallery/ (root)',
      },
      {
        match: s => s.includes('/gallery/zip/'),
        url: `${apiPath}/gallery/zip/${VALID_SEARCH_QUERY}`,
        allowKey: '/gallery/zip/<query>',
      },
      {
        match: s => s.includes('/gallery/random/'),
        url: `${apiPath}/gallery/random/${VALID_SEARCH_QUERY}`,
        allowKey: '/gallery/random/<query>',
      },
      {
        match: s => s.includes('/gallery/content/') && s.includes('/icon$'),
        url: src.includes('mp4') ? `${apiPath}/gallery/content/clip.mp4/icon` : `${apiPath}/gallery/content/photo.jpg/icon`,
        allowKey: src.includes('mp4') ? '/gallery/content/<video>/icon' : '/gallery/content/<photo>/icon',
      },
      {
        match: s => s.includes('/gallery/content/') && s.includes('/(?<size>'),
        url: src.includes('mp4') ? `${apiPath}/gallery/content/clip.mp4/240` : `${apiPath}/gallery/content/photo.jpg/240`,
        allowKey: src.includes('mp4') ? '/gallery/content/<video>/<size>' : '/gallery/content/<photo>/<size>',
      },
      {
        match: s => s.includes('/gallery/content/') && s.includes('/bestFit$'),
        url: src.includes('mp4') ? `${apiPath}/gallery/content/clip.mp4/bestFit` : `${apiPath}/gallery/content/track.gpx/bestFit`,
        allowKey: src.includes('mp4') ? '/gallery/content/<video>/bestFit' : '/gallery/content/<meta>/bestFit',
      },
      {
        match: s => s.includes('/gallery/content/') && s.includes('(?<mediaPath>'),
        url: src.includes('mp4')
          ? `${apiPath}/gallery/content/clip.mp4`
          : src.includes('gpx')
            ? `${apiPath}/gallery/content/track.gpx`
            : `${apiPath}/gallery/content/photo.jpg`,
        allowKey: src.includes('mp4')
          ? '/gallery/content/<video>'
          : src.includes('gpx')
            ? '/gallery/content/<meta>'
            : '/gallery/content/<photo>',
      },
      {
        match: s => s.includes('/search/(?<searchQueryDTO>'),
        url: `${apiPath}/search/${VALID_SEARCH_QUERY}`,
        allowKey: '/search/<query>',
      },
      {
        match: s => s.includes('/autocomplete/(?<value>'),
        url: `${apiPath}/autocomplete/photo`,
        allowKey: '/autocomplete/<value>',
      },
      {
        match: s => s.includes('/upload'),
        url: `${apiPath}/upload/sub`,
        allowKey: '/upload/<directory>',
      },
      {
        match: s => s.includes('/share') && s.includes('(?<directory>'),
        url: `${apiPath}/share/sub`,
        allowKey: '/share/<directory>',
      },
      {
        match: s => s.includes('/share/list/'),
        url: `${apiPath}/share/list/${VALID_SEARCH_QUERY}`,
        allowKey: '/share/list/<query>',
      },
      {
        match: s => s.includes('/share/(?<'),
        url: `${apiPath}/share/test-share`,
        allowKey: '/share/<param>',
      },
    ];

    for (const c of candidates) {
      if (c.match(src) && re.test(c.url)) {
        return {url: c.url, allowKey: c.allowKey};
      }
    }

    throw new Error(
      `Unmapped RegExp API route ${re.toString()} in BearerRouteMatrix.spec.ts. ` +
      'Add a concrete sample URL (and classify it in ALLOWED_BEARER_ROUTES if intentionally Bearer-accessible).'
    );
  };

  const discoverApiRoutes = (): DiscoveredRoute[] => {
    const apiPath = Config.Server.apiPath;
    const appAny = server.app as unknown as {
      router?: {stack?: ExpressLayer[]};
      _router?: {stack?: ExpressLayer[]};
    };
    const stack = appAny.router?.stack ?? appAny._router?.stack;
    expect(stack, 'Express router stack must be introspectable').to.be.an('array').that.is.not.empty;

    const routes: DiscoveredRoute[] = [];
    for (const layer of stack!) {
      if (!layer.route) {
        continue;
      }
      const methods = Object.keys(layer.route.methods)
        .filter(m => layer.route!.methods[m])
        .map(m => m.toUpperCase());
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];

      for (const p of paths) {
        for (const method of methods) {
          if (typeof p === 'string') {
            if (!p.startsWith(apiPath + '/') && p !== apiPath) {
              continue;
            }
            const {url, allowKey} = materializeStringRoute(apiPath, p);
            routes.push({method, pattern: p, url, allowKey: `${method} ${allowKey}`});
          } else if (p instanceof RegExp) {
            if (!p.source.includes(apiPath.replace(/\//g, '\\/')) && !p.source.includes(apiPath)) {
              continue;
            }
            const mat = materializeRegExpRoute(apiPath, p);
            if (!mat) {
              continue;
            }
            routes.push({method, pattern: p.toString(), url: mat.url, allowKey: `${method} ${mat.allowKey}`});
          }
        }
      }
    }
    return routes;
  };

  const sendBearer = (method: string, url: string, token: string) => {
    const lower = method.toLowerCase();
    let call;
    if (lower === 'get') {
      call = agent.get(url);
    } else if (lower === 'post') {
      call = agent.post(url).send({});
    } else if (lower === 'put') {
      call = agent.put(url).send(
        url.endsWith('/albums/saved-searches')
          ? {name: 'Matrix Album', searchQuery: {type: SearchQueryTypes.any_text, value: 'photo'}}
          : {}
      );
    } else if (lower === 'delete') {
      call = agent.delete(url);
    } else if (lower === 'patch') {
      call = agent.patch(url).send({});
    } else {
      throw new Error(`Unsupported HTTP method in BearerRouteMatrix: ${method}`);
    }
    return call.set('Authorization', `Bearer ${token}`).redirects(0);
  };

  before(async () => {
    await sqlHelper.initDB();
    RateLimiter.reset();
    const folder = path.join(TestHelper.TMP_DIR, 'bearer-matrix-gallery');
    fs.rmSync(folder, {recursive: true, force: true});
    fs.mkdirSync(folder, {recursive: true});
    fs.copyFileSync(path.join(assets, 'old_photo.jpg'), path.join(folder, 'photo.jpg'));
    fs.copyFileSync(path.join(assets, 'video.mp4'), path.join(folder, 'clip.mp4'));

    Config.Users.authenticationRequired = true;
    Config.Users.unAuthenticatedUserRole = UserRoles.Guest;
    Config.Album.enabled = true;
    Config.Album.readAccessMinRole = UserRoles.User;
    Config.Users.oidc.enabled = true;
    Config.Upload.enabled = true;
    Config.Media.folder = folder;
    Config.Media.tempFolder = path.join(TestHelper.TMP_DIR, 'bearer-matrix-temp');
    ProjectPath.reset();

    server = new Server(false);
    await server.onStarted.wait();
    agent = request.agent(server.Server);

    const om = ObjectManagers.getInstance();
    await om.IndexingManager.indexDirectory('.', true);
    const admin = await om.UserManager.createUser({
      name: 'matrix-admin',
      password: 'secret-password',
      role: UserRoles.Admin,
    });
    const created = await om.PersonalAccessTokenManager.create(
      admin.id,
      'Matrix Curator',
      PersonalAccessTokenPreset.AlbumCurator,
      PAT_DAY_MS
    );
    validToken = created.secret;
  });

  after(async () => {
    agent?.close();
    Config.Users.authenticationRequired = origConfig.authenticationRequired;
    Config.Users.unAuthenticatedUserRole = origConfig.unAuthenticatedUserRole;
    Config.Album.enabled = origConfig.albumEnabled;
    Config.Album.readAccessMinRole = origConfig.albumReadMinRole;
    Config.Users.oidc.enabled = origConfig.oidcEnabled;
    Config.Upload.enabled = origConfig.uploadEnabled;
    Config.Media.folder = origConfig.folder;
    Config.Media.tempFolder = origConfig.tempFolder;
    ProjectPath.reset();
    await sqlHelper.clearDB();
  });

  it('rejects valid Bearer tokens on every non-allowlisted API route, rejects invalid tokens everywhere, and never emits Set-Cookie', async () => {
    const routes = discoverApiRoutes();
    // Sanity check: the app registers dozens of API routes across all routers.
    expect(routes.length).to.be.greaterThan(40);

    const seenAllowed = new Set<string>();
    const failures: string[] = [];

    for (const route of routes) {
      RateLimiter.reset();
      const allowed = ALLOWED_BEARER_ROUTES.has(route.allowKey);
      if (allowed) {
        seenAllowed.add(route.allowKey);
      }

      const validRes = await sendBearer(route.method, route.url, validToken);
      if (validRes.headers['set-cookie'] !== undefined) {
        failures.push(`VALID Bearer set Set-Cookie on ${route.allowKey} (${route.url})`);
      }
      if (allowed) {
        if (validRes.status === 401 || validRes.status === 403) {
          failures.push(`ALLOWLISTED route ${route.allowKey} (${route.url}) unexpectedly returned ${validRes.status}`);
        }
      } else if (validRes.status !== 401 && validRes.status !== 403) {
        failures.push(`NON-ALLOWLISTED route ${route.allowKey} (${route.url}) returned ${validRes.status} instead of 401/403`);
      }

      const invalidRes = await sendBearer(route.method, route.url, 'invalid-pat-secret');
      if (invalidRes.headers['set-cookie'] !== undefined) {
        failures.push(`INVALID Bearer set Set-Cookie on ${route.allowKey} (${route.url})`);
      }
      if (invalidRes.status !== 401 && invalidRes.status !== 403) {
        failures.push(`INVALID Bearer on ${route.allowKey} (${route.url}) returned ${invalidRes.status} instead of 401/403`);
      }
    }

    // Ensure every entry in ALLOWED_BEARER_ROUTES actually matched a live route (no stale allowlist entries).
    const staleAllowed = [...ALLOWED_BEARER_ROUTES].filter(key => !seenAllowed.has(key));
    expect(staleAllowed, 'stale entries in ALLOWED_BEARER_ROUTES').to.deep.equal([]);
    expect(failures, failures.join('\n')).to.deep.equal([]);
  });
});
