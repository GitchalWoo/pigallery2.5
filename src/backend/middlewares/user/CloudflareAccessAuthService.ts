import * as net from 'node:net';
import {Request} from 'express';
import * as jose from 'jose';
import {Config} from '../../../common/config/private/Config';
import {ServerUserCloudflareAccessConfig} from '../../../common/config/private/PrivateConfig';
import {ErrorCodes} from '../../../common/entities/Error';
import {Logger} from '../../Logger';
import {ObjectManagers} from '../../model/ObjectManagers';
import {SQLConnection} from '../../model/database/SQLConnection';
import {UserEntity} from '../../model/database/enitites/UserEntity';

const LOG_TAG = '[CloudflareAccessAuthService]';
const ASSERTION_HEADER = 'cf-access-jwt-assertion';
const DEFAULT_JWKS_TIMEOUT_MS = 5000;
const DEFAULT_JWKS_COOLDOWN_MS = 30_000;
const DEFAULT_JWKS_CACHE_MAX_AGE_MS = 60 * 60 * 1000;
const DEFAULT_CLOCK_TOLERANCE_SEC = 30;
const MAX_MAPPING_CACHE_SIZE = 256;

export interface CloudflareExternalAuthSession {
  provider: 'cloudflare';
  issuer: string;
  subject: string;
}

export interface VerifiedCloudflareIdentity {
  issuer: string;
  subject: string;
  email: string;
  exp: number;
}

export interface CloudflareAccessRequestContext {
  isTunnel: boolean;
  identity?: VerifiedCloudflareIdentity;
  user?: UserEntity;
}

export class CloudflareAccessError extends Error {
  public readonly httpStatus: 401 | 403 | 503;
  public readonly errorCode: ErrorCodes;
  public readonly reason: string;

  constructor(
    httpStatus: 401 | 403 | 503,
    errorCode: ErrorCodes,
    message: string,
    reason: string
  ) {
    super(message);
    this.name = 'CloudflareAccessError';
    this.httpStatus = httpStatus;
    this.errorCode = errorCode;
    this.reason = reason;
  }
}

interface JwksOptions {
  timeoutDuration: number;
  cooldownDuration: number;
  cacheMaxAge: number;
}

export class CloudflareAccessAuthService {
  private static jwksCache = new Map<string, ReturnType<typeof jose.createRemoteJWKSet>>();
  private static jwksOptions: JwksOptions = {
    timeoutDuration: DEFAULT_JWKS_TIMEOUT_MS,
    cooldownDuration: DEFAULT_JWKS_COOLDOWN_MS,
    cacheMaxAge: DEFAULT_JWKS_CACHE_MAX_AGE_MS,
  };
  private static tunnelBlockListKey: string | null = null;
  private static tunnelBlockList: net.BlockList | null = null;
  private static mappingCacheGeneration = -1;
  private static mappingCacheSignature = '';
  private static mappingCache = new Map<string, UserEntity | null>();

  public static reset(): void {
    this.jwksCache.clear();
    this.tunnelBlockListKey = null;
    this.tunnelBlockList = null;
    this.invalidateMappingCache();
  }

  public static invalidateMappingCache(): void {
    this.mappingCacheGeneration = -1;
    this.mappingCacheSignature = '';
    this.mappingCache.clear();
  }

  /**
   * Adjusts remote JWKS fetch options (primarily for fast deterministic tests).
   */
  public static setJwksOptions(options?: Partial<JwksOptions>): void {
    this.jwksOptions = {
      timeoutDuration: options?.timeoutDuration ?? DEFAULT_JWKS_TIMEOUT_MS,
      cooldownDuration: options?.cooldownDuration ?? DEFAULT_JWKS_COOLDOWN_MS,
      cacheMaxAge: options?.cacheMaxAge ?? DEFAULT_JWKS_CACHE_MAX_AGE_MS,
    };
    this.jwksCache.clear();
  }

  /**
   * Normalizes and validates the Cloudflare Access team origin.
   * Accepts either `https://myteam.cloudflareaccess.com` or `myteam.cloudflareaccess.com`.
   * Rejects paths, query strings, fragments, credentials, and non-HTTPS schemes (except HTTP in NODE_ENV=test).
   */
  public static normalizeIssuer(teamDomain: string): string {
    const trimmed = (teamDomain || '').trim().replace(/\/+$/, '');
    if (!trimmed) {
      throw new Error('Users.cloudflareAccess.teamDomain is required when Cloudflare Access is enabled.');
    }
    if (/\s/.test(trimmed)) {
      throw new Error('Users.cloudflareAccess.teamDomain must not contain whitespace.');
    }
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    let parsed: URL;
    try {
      parsed = new URL(withScheme);
    } catch {
      throw new Error('Users.cloudflareAccess.teamDomain must be a valid URL or hostname.');
    }
    const allowHttp = process.env['NODE_ENV'] === 'test';
    if (parsed.protocol !== 'https:' && !(allowHttp && parsed.protocol === 'http:')) {
      throw new Error('Users.cloudflareAccess.teamDomain must use https://.');
    }
    if (parsed.username || parsed.password) {
      throw new Error('Users.cloudflareAccess.teamDomain must not contain credentials.');
    }
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
      throw new Error('Users.cloudflareAccess.teamDomain must be an origin without path, query, or fragment.');
    }
    if (!parsed.hostname) {
      throw new Error('Users.cloudflareAccess.teamDomain must include a hostname.');
    }
    return parsed.origin;
  }

  public static normalizeHostname(hostname: string): string {
    const trimmed = (hostname || '').trim().toLowerCase();
    if (!trimmed) {
      throw new Error('Users.cloudflareAccess.externalHostname is required when Cloudflare Access is enabled.');
    }
    if (/[/?#\s,@*]/.test(trimmed) || trimmed.includes('://')) {
      throw new Error('Users.cloudflareAccess.externalHostname must be a bare hostname (e.g. photos.example.com).');
    }
    let parsed: URL;
    try {
      parsed = new URL(`https://${trimmed}`);
    } catch {
      throw new Error('Users.cloudflareAccess.externalHostname is not a valid hostname.');
    }
    if (parsed.port || parsed.pathname !== '/' || parsed.username || parsed.password) {
      throw new Error('Users.cloudflareAccess.externalHostname must be a bare hostname without port or path.');
    }
    return parsed.hostname.toLowerCase();
  }

  /**
   * Normalizes an IP address, unwrapping IPv4-mapped IPv6 (`::ffff:10.0.0.1` -> `10.0.0.1`)
   * and stripping any IPv6 zone identifier.
   */
  public static normalizeIp(rawIp: string | undefined | null): { ip: string; family: 'ipv4' | 'ipv6' } | null {
    if (!rawIp || typeof rawIp !== 'string') {
      return null;
    }
    let ip = rawIp.trim();
    const zoneIdx = ip.indexOf('%');
    if (zoneIdx >= 0) {
      ip = ip.slice(0, zoneIdx);
    }
    const v4Mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
    if (v4Mapped) {
      ip = v4Mapped[1];
    }
    const version = net.isIP(ip);
    if (version === 4) {
      return {ip, family: 'ipv4'};
    }
    if (version === 6) {
      return {ip, family: 'ipv6'};
    }
    return null;
  }

  public static buildTunnelBlockList(entries: readonly string[]): net.BlockList {
    const blockList = new net.BlockList();
    for (const raw of entries) {
      const entry = (raw || '').trim();
      if (!entry) {
        throw new Error('Users.cloudflareAccess.tunnelPeerIps must not contain empty entries.');
      }
      const slashIdx = entry.indexOf('/');
      if (slashIdx >= 0) {
        const addrPart = entry.slice(0, slashIdx);
        const prefixPart = entry.slice(slashIdx + 1);
        const normalized = this.normalizeIp(addrPart);
        if (!normalized || !/^\d+$/.test(prefixPart)) {
          throw new Error(`Invalid CIDR entry in Users.cloudflareAccess.tunnelPeerIps: ${JSON.stringify(entry)}`);
        }
        const prefix = Number(prefixPart);
        const maxPrefix = normalized.family === 'ipv4' ? 32 : 128;
        if (prefix < 0 || prefix > maxPrefix) {
          throw new Error(`CIDR prefix out of range in Users.cloudflareAccess.tunnelPeerIps: ${JSON.stringify(entry)}`);
        }
        blockList.addSubnet(normalized.ip, prefix, normalized.family);
      } else {
        const normalized = this.normalizeIp(entry);
        if (!normalized) {
          throw new Error(`Invalid IP address in Users.cloudflareAccess.tunnelPeerIps: ${JSON.stringify(entry)}`);
        }
        blockList.addAddress(normalized.ip, normalized.family);
      }
    }
    return blockList;
  }

  public static validateConfig(cfg: ServerUserCloudflareAccessConfig): void {
    const mappings = cfg.userMappings ?? [];
    const seenSubjects = new Set<string>();
    for (const mapping of mappings) {
      const subject = (mapping?.subject || '').trim();
      const username = (mapping?.username || '').trim();
      const userId = mapping?.userId;
      if (!subject) {
        throw new Error('Every Users.cloudflareAccess.userMappings entry requires a non-empty subject.');
      }
      if (seenSubjects.has(subject)) {
        throw new Error(`Duplicate subject in Users.cloudflareAccess.userMappings: ${JSON.stringify(subject)}`);
      }
      seenSubjects.add(subject);
      if (typeof userId !== 'number' || !Number.isInteger(userId) || userId < 1) {
        throw new Error(`Users.cloudflareAccess.userMappings entry for ${JSON.stringify(subject)} requires a positive integer userId.`);
      }
      if (!username) {
        throw new Error(`Users.cloudflareAccess.userMappings entry for ${JSON.stringify(subject)} requires a non-empty username.`);
      }
    }

    if (cfg.tunnelPeerIps && cfg.tunnelPeerIps.length > 0) {
      this.buildTunnelBlockList(cfg.tunnelPeerIps);
    }

    if (!cfg.enabled) {
      if (cfg.teamDomain?.trim()) {
        this.normalizeIssuer(cfg.teamDomain);
      }
      if (cfg.externalHostname?.trim()) {
        this.normalizeHostname(cfg.externalHostname);
      }
      return;
    }

    this.normalizeIssuer(cfg.teamDomain);
    if (!(cfg.audTag || '').trim()) {
      throw new Error('Users.cloudflareAccess.audTag is required when Cloudflare Access is enabled.');
    }
    this.normalizeHostname(cfg.externalHostname);
    if (!cfg.tunnelPeerIps || cfg.tunnelPeerIps.length === 0) {
      throw new Error('Users.cloudflareAccess.tunnelPeerIps must contain at least one tunnel peer IP or CIDR when Cloudflare Access is enabled.');
    }
    this.buildTunnelBlockList(cfg.tunnelPeerIps);
  }

  /**
   * Classifies whether the TCP socket peer belongs to the configured Cloudflare Tunnel connector.
   * Uses `req.socket.remoteAddress` directly (independent of `Server.trustProxy` and `X-Forwarded-For`).
   */
  public static isTunnelPeer(req: Request): boolean {
    const entries = Config.Users.cloudflareAccess.tunnelPeerIps ?? [];
    if (entries.length === 0) {
      return false;
    }
    const normalizedPeer = this.normalizeIp(req.socket?.remoteAddress);
    if (!normalizedPeer) {
      return false;
    }
    const key = entries.join('\0');
    if (this.tunnelBlockListKey !== key || !this.tunnelBlockList) {
      try {
        this.tunnelBlockList = this.buildTunnelBlockList(entries);
        this.tunnelBlockListKey = key;
      } catch (err) {
        Logger.error(LOG_TAG, 'Invalid tunnelPeerIps configuration; failing closed:', err instanceof Error ? err.message : String(err));
        return false;
      }
    }
    return this.tunnelBlockList.check(normalizedPeer.ip, normalizedPeer.family);
  }

  /**
   * Checks whether the request's effective hostname matches the configured `externalHostname`.
   * Rejects missing, malformed, or ambiguous multi-host headers.
   */
  public static matchesExternalHostname(req: Request): boolean {
    let expected: string;
    try {
      expected = this.normalizeHostname(Config.Users.cloudflareAccess.externalHostname);
    } catch {
      return false;
    }
    const rawHost = req.headers['host'];
    if (typeof rawHost !== 'string' || !rawHost.trim() || /[,\s]/.test(rawHost.trim())) {
      return false;
    }
    const xfh = req.headers['x-forwarded-host'];
    if (Array.isArray(xfh) && xfh.length > 1) {
      return false;
    }
    if (typeof xfh === 'string' && xfh.includes(',')) {
      return false;
    }
    const effective = (req.hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
    return effective === expected;
  }

  /**
   * True if the request carries any `Cf-Access-Jwt-Assertion` header (including empty/duplicate).
   */
  public static hasAssertionHeader(req: Request): boolean {
    if (Array.isArray(req.rawHeaders) && req.rawHeaders.length > 0) {
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        if (req.rawHeaders[i]?.toLowerCase() === ASSERTION_HEADER) {
          return true;
        }
      }
      return false;
    }
    return req.headers[ASSERTION_HEADER] !== undefined;
  }

  /**
   * Extracts a single `Cf-Access-Jwt-Assertion` header.
   * Rejects duplicate headers (even when Node merges them) and malformed values.
   */
  public static extractAssertionHeader(req: Request): string | null {
    if (Array.isArray(req.rawHeaders) && req.rawHeaders.length > 0) {
      const matches: string[] = [];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        if (req.rawHeaders[i]?.toLowerCase() === ASSERTION_HEADER) {
          matches.push(req.rawHeaders[i + 1] ?? '');
        }
      }
      if (matches.length === 0) {
        return null;
      }
      if (matches.length > 1) {
        throw new CloudflareAccessError(
          401,
          ErrorCodes.NOT_AUTHENTICATED,
          'Cloudflare Access authentication required',
          'duplicate_assertion_header'
        );
      }
      const token = matches[0].trim();
      if (!token || /[\s,]/.test(token)) {
        throw new CloudflareAccessError(
          401,
          ErrorCodes.NOT_AUTHENTICATED,
          'Cloudflare Access authentication required',
          'malformed_assertion_header'
        );
      }
      return token;
    }

    const header = req.headers[ASSERTION_HEADER];
    if (header === undefined) {
      return null;
    }
    if (Array.isArray(header)) {
      throw new CloudflareAccessError(
        401,
        ErrorCodes.NOT_AUTHENTICATED,
        'Cloudflare Access authentication required',
        'duplicate_assertion_header'
      );
    }
    const token = header.trim();
    if (!token || /[\s,]/.test(token)) {
      throw new CloudflareAccessError(
        401,
        ErrorCodes.NOT_AUTHENTICATED,
        'Cloudflare Access authentication required',
        'malformed_assertion_header'
      );
    }
    return token;
  }

  /**
   * Verifies a Cloudflare Access JWT assertion using `jose` and remote JWKS from `<teamDomain>/cdn-cgi/access/certs`.
   * Enforces RS256, exact issuer, exact audTag, `type === 'app'`, non-empty `sub` and `email`,
   * and rejects service tokens.
   */
  public static async verifyAssertion(token: string): Promise<VerifiedCloudflareIdentity> {
    let issuer: string;
    try {
      issuer = this.normalizeIssuer(Config.Users.cloudflareAccess.teamDomain);
    } catch {
      throw new CloudflareAccessError(
        503,
        ErrorCodes.INTERNAL,
        'Cloudflare Access verification is temporarily unavailable',
        'invalid_team_domain_config'
      );
    }

    const audTag = (Config.Users.cloudflareAccess.audTag || '').trim();
    if (!audTag) {
      throw new CloudflareAccessError(
        503,
        ErrorCodes.INTERNAL,
        'Cloudflare Access verification is temporarily unavailable',
        'missing_aud_tag_config'
      );
    }

    const jwks = this.getRemoteJwks(issuer);
    let payload: jose.JWTPayload;
    try {
      const verified = await jose.jwtVerify(token, jwks, {
        issuer,
        audience: audTag,
        algorithms: ['RS256'],
        clockTolerance: DEFAULT_CLOCK_TOLERANCE_SEC,
      });
      payload = verified.payload;
    } catch (err) {
      throw this.classifyVerifyError(err);
    }

    // Reject service tokens and any non-application tokens.
    if (payload['type'] !== 'app' || payload['common_name'] !== undefined) {
      throw new CloudflareAccessError(
        401,
        ErrorCodes.NOT_AUTHENTICATED,
        'Cloudflare Access authentication required',
        'non_user_token'
      );
    }

    const subject = typeof payload.sub === 'string' ? payload.sub.trim() : '';
    const email = typeof payload['email'] === 'string' ? payload['email'].trim() : '';
    const exp = payload.exp;

    if (!subject || !email || typeof exp !== 'number') {
      throw new CloudflareAccessError(
        401,
        ErrorCodes.NOT_AUTHENTICATED,
        'Cloudflare Access authentication required',
        'missing_required_claims'
      );
    }

    return {issuer, subject, email, exp};
  }

  /**
   * Resolves a verified Cloudflare subject to a local PiGallery UserEntity using the
   * operator-managed config mapping, validating both `userId` and `username` against the live DB row.
   */
  public static async resolveMappedUser(subject: string): Promise<UserEntity> {
    const mappings = Config.Users.cloudflareAccess.userMappings ?? [];
    const mapping = mappings.find(m => m.subject === subject);
    if (!mapping) {
      throw new CloudflareAccessError(
        403,
        ErrorCodes.NOT_AUTHORISED,
        'Your Cloudflare Access account is not linked to a PiGallery user',
        'unmapped_subject'
      );
    }

    const generation = ObjectManagers.getInstance().SessionManager.getStampGeneration();
    const signature = JSON.stringify(mappings.map(m => [m.subject, m.userId, m.username]));
    if (this.mappingCacheGeneration !== generation || this.mappingCacheSignature !== signature) {
      this.mappingCache.clear();
      this.mappingCacheGeneration = generation;
      this.mappingCacheSignature = signature;
    }

    let user: UserEntity | null;
    if (this.mappingCache.has(subject)) {
      user = this.mappingCache.get(subject) ?? null;
    } else {
      const conn = await SQLConnection.getConnection();
      const found = await conn.getRepository(UserEntity).findOneBy({id: mapping.userId});
      user = found && found.id === mapping.userId && found.name === mapping.username ? found : null;
      if (this.mappingCache.size >= MAX_MAPPING_CACHE_SIZE) {
        const firstKey = this.mappingCache.keys().next().value;
        if (firstKey !== undefined) {
          this.mappingCache.delete(firstKey);
        }
      }
      this.mappingCache.set(subject, user);
    }

    if (!user) {
      Logger.warn(
        LOG_TAG,
        'Cloudflare Access mapping mismatch or missing local user for subject ' + JSON.stringify(subject)
      );
      throw new CloudflareAccessError(
        403,
        ErrorCodes.NOT_AUTHORISED,
        'Your Cloudflare Access account is not linked to a PiGallery user',
        'mapping_user_mismatch'
      );
    }

    return user;
  }

  private static getRemoteJwks(issuer: string): ReturnType<typeof jose.createRemoteJWKSet> {
    const jwksUrl = new URL('/cdn-cgi/access/certs', issuer);
    const key = jwksUrl.href;
    let jwks = this.jwksCache.get(key);
    if (!jwks) {
      jwks = jose.createRemoteJWKSet(jwksUrl, {
        timeoutDuration: this.jwksOptions.timeoutDuration,
        cooldownDuration: this.jwksOptions.cooldownDuration,
        cacheMaxAge: this.jwksOptions.cacheMaxAge,
      });
      this.jwksCache.set(key, jwks);
    }
    return jwks;
  }

  private static classifyVerifyError(err: unknown): CloudflareAccessError {
    if (err instanceof CloudflareAccessError) {
      return err;
    }
    if (
      err instanceof jose.errors.JWTExpired ||
      err instanceof jose.errors.JWTClaimValidationFailed ||
      err instanceof jose.errors.JWSSignatureVerificationFailed ||
      err instanceof jose.errors.JWSInvalid ||
      err instanceof jose.errors.JWTInvalid ||
      err instanceof jose.errors.JWKSNoMatchingKey ||
      err instanceof jose.errors.JWKSMultipleMatchingKeys ||
      err instanceof jose.errors.JOSEAlgNotAllowed
    ) {
      return new CloudflareAccessError(
        401,
        ErrorCodes.NOT_AUTHENTICATED,
        'Cloudflare Access authentication required',
        err.code || 'invalid_jwt'
      );
    }

    // JWKS fetch timeout, non-200 JWKS response, malformed remote JWKS, or network errors -> 503
    Logger.warn(
      LOG_TAG,
      'Cloudflare Access JWKS verification unavailable:',
      err instanceof Error ? err.message : String(err)
    );
    return new CloudflareAccessError(
      503,
      ErrorCodes.INTERNAL,
      'Cloudflare Access verification is temporarily unavailable',
      err instanceof jose.errors.JOSEError ? err.code : 'jwks_unavailable'
    );
  }
}
