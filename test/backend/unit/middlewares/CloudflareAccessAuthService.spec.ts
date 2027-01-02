import {expect} from 'chai';
import type {Request} from 'express';
import {Config} from '../../../../src/common/config/private/Config';
import {
  CloudflareAccessUserMappingConfig,
  ServerUserCloudflareAccessConfig,
} from '../../../../src/common/config/private/PrivateConfig';
import {UserRoles} from '../../../../src/common/entities/UserDTO';
import {
  CloudflareAccessAuthService,
  CloudflareAccessError,
} from '../../../../src/backend/middlewares/user/CloudflareAccessAuthService';
import {ObjectManagers} from '../../../../src/backend/model/ObjectManagers';
import {SQLConnection} from '../../../../src/backend/model/database/SQLConnection';
import {DBTestHelper} from '../../DBTestHelper';
import {MockCloudflareAccessServer} from './MockCloudflareAccessServer';

process.env['NODE_ENV'] = 'test';

const makeReq = (opts: {
  remoteAddress?: string;
  host?: string;
  hostname?: string;
  xForwardedFor?: string;
  xForwardedHost?: string | string[];
  rawHeaders?: string[];
  headers?: Record<string, string | string[]>;
} = {}): Request => {
  const headers: Record<string, string | string[]> = {...(opts.headers ?? {})};
  if (opts.host !== undefined) {
    headers['host'] = opts.host;
  }
  if (opts.xForwardedFor !== undefined) {
    headers['x-forwarded-for'] = opts.xForwardedFor;
  }
  if (opts.xForwardedHost !== undefined) {
    headers['x-forwarded-host'] = opts.xForwardedHost;
  }
  return {
    socket: {remoteAddress: opts.remoteAddress},
    headers,
    rawHeaders: opts.rawHeaders ?? [],
    hostname: opts.hostname ?? (opts.host ? opts.host.split(':')[0] : ''),
  } as unknown as Request;
};

describe('CloudflareAccessAuthService (unit)', () => {
  const mockCf = new MockCloudflareAccessServer();
  let issuerUrl: string;

  before(async () => {
    issuerUrl = await mockCf.start();
  });

  after(async () => {
    await mockCf.stop();
  });

  beforeEach(() => {
    CloudflareAccessAuthService.reset();
    CloudflareAccessAuthService.setJwksOptions({cooldownDuration: 0, timeoutDuration: 3000});
    mockCf.outageStatus = null;
    mockCf.jwksFetchCount = 0;

    Config.Users.cloudflareAccess.enabled = true;
    Config.Users.cloudflareAccess.teamDomain = issuerUrl;
    Config.Users.cloudflareAccess.audTag = 'test-aud-tag';
    Config.Users.cloudflareAccess.externalHostname = 'photos.example.com';
    Config.Users.cloudflareAccess.tunnelPeerIps = ['10.89.0.15', '172.20.0.0/24', '::1'];
    Config.Users.cloudflareAccess.userMappings = [];
  });

  afterEach(() => {
    CloudflareAccessAuthService.reset();
    CloudflareAccessAuthService.setJwksOptions();
    Config.Users.cloudflareAccess.enabled = false;
    Config.Users.cloudflareAccess.teamDomain = '';
    Config.Users.cloudflareAccess.audTag = '';
    Config.Users.cloudflareAccess.externalHostname = '';
    Config.Users.cloudflareAccess.tunnelPeerIps = [];
    Config.Users.cloudflareAccess.userMappings = [];
  });

  describe('config validation and normalization', () => {
    it('normalizes bare team domain to https origin and strips trailing slashes', () => {
      expect(CloudflareAccessAuthService.normalizeIssuer('myteam.cloudflareaccess.com/')).to.equal(
        'https://myteam.cloudflareaccess.com'
      );
      expect(CloudflareAccessAuthService.normalizeIssuer('https://myteam.cloudflareaccess.com/')).to.equal(
        'https://myteam.cloudflareaccess.com'
      );
    });

    it('rejects teamDomain with paths, credentials, query strings, or non-https outside test', () => {
      expect(() => CloudflareAccessAuthService.normalizeIssuer('https://myteam.cloudflareaccess.com/path')).to.throw();
      expect(() => CloudflareAccessAuthService.normalizeIssuer('https://user:pass@myteam.cloudflareaccess.com')).to.throw();
      expect(() => CloudflareAccessAuthService.normalizeIssuer('https://myteam.cloudflareaccess.com?a=1')).to.throw();
      expect(() => CloudflareAccessAuthService.normalizeIssuer('ftp://myteam.cloudflareaccess.com')).to.throw();
    });

    it('rejects invalid externalHostname values', () => {
      expect(CloudflareAccessAuthService.normalizeHostname('Photos.Example.COM')).to.equal('photos.example.com');
      expect(() => CloudflareAccessAuthService.normalizeHostname('https://photos.example.com')).to.throw();
      expect(() => CloudflareAccessAuthService.normalizeHostname('photos.example.com:8443')).to.throw();
      expect(() => CloudflareAccessAuthService.normalizeHostname('*.example.com')).to.throw();
      expect(() => CloudflareAccessAuthService.normalizeHostname('a.com,b.com')).to.throw();
    });

    it('validates complete enabled config and rejects missing required fields or duplicate subjects', () => {
      const cfg = new ServerUserCloudflareAccessConfig();
      cfg.enabled = true;
      cfg.teamDomain = 'https://myteam.cloudflareaccess.com';
      cfg.audTag = 'aud-123';
      cfg.externalHostname = 'photos.example.com';
      cfg.tunnelPeerIps = ['10.89.0.15', '172.20.0.0/24'];
      cfg.userMappings = [
        new CloudflareAccessUserMappingConfig('sub-gh', 1, 'alice'),
        new CloudflareAccessUserMappingConfig('sub-ms', 1, 'alice'),
      ];
      expect(() => CloudflareAccessAuthService.validateConfig(cfg)).to.not.throw();

      // Duplicate subject must be rejected
      cfg.userMappings.push(new CloudflareAccessUserMappingConfig('sub-gh', 2, 'other'));
      expect(() => CloudflareAccessAuthService.validateConfig(cfg)).to.throw(/Duplicate subject/);

      // Missing tunnelPeerIps when enabled must be rejected
      cfg.userMappings.pop();
      cfg.tunnelPeerIps = [];
      expect(() => CloudflareAccessAuthService.validateConfig(cfg)).to.throw(/tunnelPeerIps/);

      // Invalid CIDR must be rejected
      cfg.tunnelPeerIps = ['10.89.0.15/99'];
      expect(() => CloudflareAccessAuthService.validateConfig(cfg)).to.throw(/CIDR prefix out of range/);
    });
  });

  describe('tunnel peer and hostname classification', () => {
    it('classifies exact IPv4, IPv4-mapped IPv6, CIDR, and IPv6 peers independently of X-Forwarded-For', () => {
      expect(CloudflareAccessAuthService.isTunnelPeer(makeReq({remoteAddress: '10.89.0.15'}))).to.equal(true);
      expect(CloudflareAccessAuthService.isTunnelPeer(makeReq({remoteAddress: '::ffff:10.89.0.15'}))).to.equal(true);
      expect(CloudflareAccessAuthService.isTunnelPeer(makeReq({remoteAddress: '172.20.0.42'}))).to.equal(true);
      expect(CloudflareAccessAuthService.isTunnelPeer(makeReq({remoteAddress: '::1'}))).to.equal(true);

      // LAN peer spoofing X-Forwarded-For with tunnel IP must NOT be classified as tunnel
      expect(CloudflareAccessAuthService.isTunnelPeer(makeReq({
        remoteAddress: '192.168.1.50',
        xForwardedFor: '10.89.0.15',
      }))).to.equal(false);
    });

    it('enforces exact externalHostname and rejects ambiguous multi-host headers', () => {
      expect(CloudflareAccessAuthService.matchesExternalHostname(makeReq({host: 'photos.example.com'}))).to.equal(true);
      expect(CloudflareAccessAuthService.matchesExternalHostname(makeReq({host: 'PHOTOS.EXAMPLE.COM'}))).to.equal(true);
      expect(CloudflareAccessAuthService.matchesExternalHostname(makeReq({host: 'lan.local:8081'}))).to.equal(false);
      expect(CloudflareAccessAuthService.matchesExternalHostname(makeReq({host: 'photos.example.com, evil.com'}))).to.equal(false);
      expect(CloudflareAccessAuthService.matchesExternalHostname(makeReq({
        host: 'photos.example.com',
        xForwardedHost: 'photos.example.com, evil.com',
      }))).to.equal(false);
    });

    it('extracts a single assertion header and rejects duplicates or malformed values', () => {
      expect(CloudflareAccessAuthService.extractAssertionHeader(makeReq())).to.equal(null);

      const single = makeReq({rawHeaders: ['Cf-Access-Jwt-Assertion', 'a.b.c']});
      expect(CloudflareAccessAuthService.extractAssertionHeader(single)).to.equal('a.b.c');

      const dup = makeReq({
        rawHeaders: ['Cf-Access-Jwt-Assertion', 'a.b.c', 'cf-access-jwt-assertion', 'd.e.f'],
      });
      expect(() => CloudflareAccessAuthService.extractAssertionHeader(dup)).to.throw(CloudflareAccessError)
        .and.have.property('httpStatus', 401);

      const comma = makeReq({rawHeaders: ['Cf-Access-Jwt-Assertion', 'a.b.c,d.e.f']});
      expect(() => CloudflareAccessAuthService.extractAssertionHeader(comma)).to.throw(CloudflareAccessError)
        .and.have.property('httpStatus', 401);
    });
  });

  describe('JWT verification and JWKS key rotation', () => {
    it('verifies a valid RS256 Cloudflare Access application token', async () => {
      const token = mockCf.signJwt({sub: 'uuid-github-1', email: 'alice@example.com'});
      const identity = await CloudflareAccessAuthService.verifyAssertion(token);
      expect(identity.issuer).to.equal(issuerUrl);
      expect(identity.subject).to.equal('uuid-github-1');
      expect(identity.email).to.equal('alice@example.com');
    });

    it('rejects expired, wrong-issuer, wrong-audience, wrong-alg, tampered, and service tokens with 401', async () => {
      const now = Math.floor(Date.now() / 1000);
      const invalidTokens = [
        mockCf.signJwt({exp: now - 120}),
        mockCf.signJwt({iss: 'https://other-team.cloudflareaccess.com'}),
        mockCf.signJwt({aud: ['other-aud-tag']}),
        mockCf.signJwt({}, {alg: 'PS256'}),
        mockCf.signJwt({}, {alg: 'HS256'}),
        mockCf.signJwt({}, {tamperSignature: true}),
        mockCf.signJwt({type: 'service', common_name: 'svc-client-id', email: undefined}),
        mockCf.signJwt({common_name: 'svc-client-id'}),
        mockCf.signJwt({sub: ''}),
        mockCf.signJwt({email: undefined}),
        mockCf.signJwt({}, {kid: 'unknown-kid'}),
      ];

      for (const token of invalidTokens) {
        let caught: unknown;
        try {
          await CloudflareAccessAuthService.verifyAssertion(token);
        } catch (err) {
          caught = err;
        }
        expect(caught).to.be.instanceOf(CloudflareAccessError);
        expect((caught as CloudflareAccessError).httpStatus).to.equal(401);
      }
    });

    it('handles signing key rotation by fetching updated JWKS', async () => {
      const token1 = mockCf.signJwt({sub: 'uuid-1', email: 'a@example.com'});
      await CloudflareAccessAuthService.verifyAssertion(token1);
      const fetchesBefore = mockCf.jwksFetchCount;

      mockCf.rotateKey('cf-key-rotated');
      const token2 = mockCf.signJwt({sub: 'uuid-2', email: 'b@example.com'});
      const identity = await CloudflareAccessAuthService.verifyAssertion(token2);
      expect(identity.subject).to.equal('uuid-2');
      expect(mockCf.jwksFetchCount).to.be.greaterThan(fetchesBefore);
    });

    it('returns 503 when JWKS endpoint is unavailable', async () => {
      mockCf.outageStatus = 500;
      const token = mockCf.signJwt({sub: 'uuid-1', email: 'a@example.com'});
      let caught: unknown;
      try {
        await CloudflareAccessAuthService.verifyAssertion(token);
      } catch (err) {
        caught = err;
      }
      expect(caught).to.be.instanceOf(CloudflareAccessError);
      expect((caught as CloudflareAccessError).httpStatus).to.equal(503);
    });
  });
});

DBTestHelper.describe()('CloudflareAccessAuthService (DB mappings)', (sqlHelper) => {
  beforeEach(async () => {
    CloudflareAccessAuthService.reset();
    await sqlHelper.initDB();
    await ObjectManagers.getInstance().init();
    Config.Users.cloudflareAccess.userMappings = [];
  });

  afterEach(async () => {
    CloudflareAccessAuthService.reset();
    Config.Users.cloudflareAccess.userMappings = [];
    await ObjectManagers.reset();
    await SQLConnection.close();
    await sqlHelper.clearDB();
  });

  it('maps multiple Cloudflare subjects (GitHub + Microsoft) to the same local user', async () => {
    const alice = await ObjectManagers.getInstance().UserManager.createUser({
      name: 'alice',
      password: 'password123',
      role: UserRoles.Admin,
    });

    Config.Users.cloudflareAccess.userMappings = [
      new CloudflareAccessUserMappingConfig('cf-sub-github', alice.id, 'alice'),
      new CloudflareAccessUserMappingConfig('cf-sub-microsoft', alice.id, 'alice'),
    ];

    const fromGh = await CloudflareAccessAuthService.resolveMappedUser('cf-sub-github');
    const fromMs = await CloudflareAccessAuthService.resolveMappedUser('cf-sub-microsoft');
    expect(fromGh.id).to.equal(alice.id);
    expect(fromMs.id).to.equal(alice.id);
  });

  it('enforces case-sensitive subject matching and rejects unmapped subjects with 403', async () => {
    const alice = await ObjectManagers.getInstance().UserManager.createUser({
      name: 'alice',
      password: 'password123',
      role: UserRoles.User,
    });
    Config.Users.cloudflareAccess.userMappings = [
      new CloudflareAccessUserMappingConfig('Sub-Exact-Case', alice.id, 'alice'),
    ];

    for (const sub of ['sub-exact-case', 'unknown-sub']) {
      let caught: unknown;
      try {
        await CloudflareAccessAuthService.resolveMappedUser(sub);
      } catch (err) {
        caught = err;
      }
      expect(caught).to.be.instanceOf(CloudflareAccessError);
      expect((caught as CloudflareAccessError).httpStatus).to.equal(403);
    }
  });

  it('rejects mappings when local user is deleted or username does not match userId', async () => {
    const alice = await ObjectManagers.getInstance().UserManager.createUser({
      name: 'alice',
      password: 'password123',
      role: UserRoles.User,
    });

    Config.Users.cloudflareAccess.userMappings = [
      new CloudflareAccessUserMappingConfig('cf-sub-mismatch', alice.id, 'wrong-name'),
      new CloudflareAccessUserMappingConfig('cf-sub-valid', alice.id, 'alice'),
    ];

    // Username mismatch must fail closed with 403
    let caught: unknown;
    try {
      await CloudflareAccessAuthService.resolveMappedUser('cf-sub-mismatch');
    } catch (err) {
      caught = err;
    }
    expect(caught).to.be.instanceOf(CloudflareAccessError);
    expect((caught as CloudflareAccessError).httpStatus).to.equal(403);

    // Valid mapping works and populates cache
    const resolved = await CloudflareAccessAuthService.resolveMappedUser('cf-sub-valid');
    expect(resolved.id).to.equal(alice.id);

    // Deleting the user invalidates SessionManager stampGeneration, so cached mapping is immediately rejected
    await ObjectManagers.getInstance().UserManager.deleteUser(alice.id, UserRoles.Developer);
    caught = undefined;
    try {
      await CloudflareAccessAuthService.resolveMappedUser('cf-sub-valid');
    } catch (err) {
      caught = err;
    }
    expect(caught).to.be.instanceOf(CloudflareAccessError);
    expect((caught as CloudflareAccessError).httpStatus).to.equal(403);
  });
});
