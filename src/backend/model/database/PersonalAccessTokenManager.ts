import * as crypto from 'node:crypto';
import {IsNull, MoreThan} from 'typeorm';
import {SQLConnection} from './SQLConnection';
import {PersonalAccessTokenEntity} from './enitites/PersonalAccessTokenEntity';
import {UserEntity} from './enitites/UserEntity';
import {UserRoles} from '../../../common/entities/UserDTO';
import {Config} from '../../../common/config/private/Config';
import {Logger} from '../../Logger';
import {IObjectManager} from './IObjectManager';
import {
  AdminPersonalAccessTokenDTO,
  canUserCreateAlbums,
  canUserReadAlbums,
  computeEffectiveScopes,
  CreatedPersonalAccessTokenDTO,
  PAT_DAY_MS,
  PAT_EXPIRY_OPTIONS_MS,
  PAT_MAX_ACTIVE_PER_USER,
  PAT_MAX_HANDOVER_MS,
  PAT_MAX_NAME_LENGTH,
  PersonalAccessTokenDTO,
  PersonalAccessTokenPreset,
  PersonalAccessTokenScope,
  pruneScopesForRole,
} from '../../../common/entities/PersonalAccessTokenDTO';

export interface AuthenticatedPersonalAccessToken {
  id: number;
  name: string;
  owner: UserEntity;
  effectiveScopes: PersonalAccessTokenScope[];
  expiresAt: number;
}

export class PersonalAccessTokenError extends Error {
  constructor(
    public readonly kind: 'input' | 'forbidden' | 'not_found',
    message: string
  ) {
    super(message);
    this.name = 'PersonalAccessTokenError';
  }
}

const LOG_TAG = '[PersonalAccessToken]';

export class PersonalAccessTokenManager implements IObjectManager {
  private static readonly SECRET_PREFIX = 'pg2_pat_';
  private static readonly SECRET_BYTES = 32;
  public static readonly LAST_USED_THROTTLE_MS = 60 * 1000;
  private static readonly RETENTION_MS = 30 * PAT_DAY_MS;
  private readonly createChains = new Map<number, Promise<unknown>>();

  public static generateSecret(): string {
    return this.SECRET_PREFIX + crypto.randomBytes(this.SECRET_BYTES).toString('base64url');
  }

  public static hashSecret(secret: string): string {
    return crypto.createHash('sha256').update(secret).digest('hex');
  }

  public static isAllowedExpiry(expiresInMs: unknown): expiresInMs is number {
    return typeof expiresInMs === 'number' &&
      Number.isInteger(expiresInMs) &&
      (PAT_EXPIRY_OPTIONS_MS as readonly number[]).includes(expiresInMs);
  }

  private static hashesEqual(a: string | null | undefined, b: string): boolean {
    if (!a || a.length !== b.length) {
      return false;
    }
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  }

  private static validateId(id: number): void {
    if (!Number.isInteger(id) || id <= 0) {
      throw new PersonalAccessTokenError('input', 'Invalid token id');
    }
  }

  private static validateName(name: unknown): string {
    if (typeof name !== 'string') {
      throw new PersonalAccessTokenError('input', 'Token name is required');
    }
    const trimmed = name.trim();
    if (trimmed.length === 0 || trimmed.length > PAT_MAX_NAME_LENGTH) {
      throw new PersonalAccessTokenError('input', `Token name must be between 1 and ${PAT_MAX_NAME_LENGTH} characters`);
    }
    return trimmed;
  }

  private static resolveScopesForPreset(preset: unknown, ownerRole: UserRoles): {
    preset: PersonalAccessTokenPreset;
    scopes: PersonalAccessTokenScope[];
  } {
    if (preset === PersonalAccessTokenPreset.ReadOnly) {
      const scopes: PersonalAccessTokenScope[] = [
        PersonalAccessTokenScope.GalleryRead,
        PersonalAccessTokenScope.GalleryPreview,
      ];
      if (canUserReadAlbums(ownerRole, Config.Album.enabled, Config.Album.readAccessMinRole)) {
        scopes.push(PersonalAccessTokenScope.AlbumsRead);
      }
      return {preset, scopes};
    }
    if (preset === PersonalAccessTokenPreset.AlbumCurator) {
      if (!canUserCreateAlbums(ownerRole, Config.Album.enabled)) {
        throw new PersonalAccessTokenError('forbidden', 'Album curator tokens require permission to create albums');
      }
      return {
        preset,
        scopes: [
          PersonalAccessTokenScope.GalleryRead,
          PersonalAccessTokenScope.GalleryPreview,
          PersonalAccessTokenScope.AlbumsRead,
          PersonalAccessTokenScope.AlbumsCreate,
        ],
      };
    }
    throw new PersonalAccessTokenError('input', 'Invalid token preset');
  }

  private toDTO(entity: PersonalAccessTokenEntity, ownerRole: UserRoles, now = Date.now()): PersonalAccessTokenDTO {
    const effectiveScopes = computeEffectiveScopes(
      entity.scopes,
      ownerRole,
      Config.Album.enabled,
      Config.Album.readAccessMinRole
    );
    const activeHandover = entity.previousTokenHash &&
      entity.previousExpiresAt !== null &&
      entity.previousExpiresAt > now
      ? entity.previousExpiresAt
      : null;

    return {
      id: entity.id,
      name: entity.name,
      preset: entity.preset,
      scopes: effectiveScopes,
      createdAt: entity.createdAt,
      expiresAt: entity.expiresAt,
      lastUsedAt: entity.lastUsedAt,
      rotatedAt: entity.rotatedAt,
      previousExpiresAt: activeHandover,
    };
  }

  public async create(
    ownerId: number,
    name: unknown,
    preset: unknown,
    expiresInMs: unknown
  ): Promise<CreatedPersonalAccessTokenDTO> {
    PersonalAccessTokenManager.validateId(ownerId);
    const validName = PersonalAccessTokenManager.validateName(name);
    if (!PersonalAccessTokenManager.isAllowedExpiry(expiresInMs)) {
      throw new PersonalAccessTokenError('input', 'A valid token expiry is required');
    }

    const connection = await SQLConnection.getConnection();

    const runCreate = async (): Promise<CreatedPersonalAccessTokenDTO> => {
      const owner = await connection.getRepository(UserEntity).findOneBy({id: ownerId});
      if (!owner) {
        throw new PersonalAccessTokenError('not_found', 'Account not found');
      }
      const now = Date.now();
      const repo = connection.getRepository(PersonalAccessTokenEntity);
      const activeCount = await repo.countBy({
        userId: ownerId,
        revokedAt: IsNull(),
        expiresAt: MoreThan(now),
      });
      if (activeCount >= PAT_MAX_ACTIVE_PER_USER) {
        throw new PersonalAccessTokenError('input', `Maximum of ${PAT_MAX_ACTIVE_PER_USER} active tokens reached`);
      }

      const resolved = PersonalAccessTokenManager.resolveScopesForPreset(preset, owner.role);
      const secret = PersonalAccessTokenManager.generateSecret();

      const entity = new PersonalAccessTokenEntity();
      entity.user = owner;
      entity.userId = owner.id;
      entity.name = validName;
      entity.preset = resolved.preset;
      entity.scopes = resolved.scopes;
      entity.tokenHash = PersonalAccessTokenManager.hashSecret(secret);
      entity.previousTokenHash = null;
      entity.previousExpiresAt = null;
      entity.createdAt = now;
      entity.expiresAt = now + expiresInMs;
      entity.lastUsedAt = null;
      entity.rotatedAt = null;
      entity.revokedAt = null;

      const saved = await repo.save(entity);
      Logger.info(
        LOG_TAG,
        `Created token id=${saved.id} name=${JSON.stringify(saved.name)} preset=${saved.preset} owner=${JSON.stringify(owner.name)} (id=${owner.id}) expiresAt=${new Date(saved.expiresAt).toISOString()}`
      );
      return {
        token: this.toDTO(saved, owner.role, now),
        secret,
      };
    };

    const prev = this.createChains.get(ownerId) ?? Promise.resolve();
    const next = prev.then(runCreate, runCreate);
    const cleanup = next.then(() => undefined, () => undefined);
    this.createChains.set(ownerId, cleanup);
    void cleanup.finally(() => {
      if (this.createChains.get(ownerId) === cleanup) {
        this.createChains.delete(ownerId);
      }
    });
    return next;
  }

  public async listForUser(userId: number): Promise<PersonalAccessTokenDTO[]> {
    PersonalAccessTokenManager.validateId(userId);
    const connection = await SQLConnection.getConnection();
    const owner = await connection.getRepository(UserEntity).findOneBy({id: userId});
    if (!owner) {
      return [];
    }
    const tokens = await connection.getRepository(PersonalAccessTokenEntity).find({
      where: {userId, revokedAt: IsNull()},
      order: {createdAt: 'DESC', id: 'DESC'},
    });
    const now = Date.now();
    return tokens.map(token => this.toDTO(token, owner.role, now));
  }

  public async listAllForAdmin(): Promise<AdminPersonalAccessTokenDTO[]> {
    const connection = await SQLConnection.getConnection();
    const now = Date.now();
    const tokens = await connection.getRepository(PersonalAccessTokenEntity).find({
      where: {revokedAt: IsNull(), expiresAt: MoreThan(now)},
      relations: {user: true},
      order: {createdAt: 'DESC', id: 'DESC'},
    });
    return tokens.map(token => ({
      id: token.id,
      ownerId: token.userId,
      ownerName: token.user?.name ?? '',
      name: token.name,
      expiresAt: token.expiresAt,
    }));
  }

  public async rotate(
    tokenId: number,
    ownerId: number,
    handoverMs: unknown = 0
  ): Promise<CreatedPersonalAccessTokenDTO> {
    PersonalAccessTokenManager.validateId(tokenId);
    PersonalAccessTokenManager.validateId(ownerId);

    const parsedHandover = handoverMs === undefined || handoverMs === null ? 0 : handoverMs;
    if (
      typeof parsedHandover !== 'number' ||
      !Number.isInteger(parsedHandover) ||
      parsedHandover < 0 ||
      parsedHandover > PAT_MAX_HANDOVER_MS
    ) {
      throw new PersonalAccessTokenError('input', 'Handover period must be between 0 and 24 hours');
    }

    const connection = await SQLConnection.getConnection();
    const repo = connection.getRepository(PersonalAccessTokenEntity);
    const token = await repo.findOne({
      where: {id: tokenId, userId: ownerId, revokedAt: IsNull()},
      relations: {user: true},
    });
    if (!token || !token.user) {
      throw new PersonalAccessTokenError('not_found', 'Token not found');
    }

    const now = Date.now();
    if (token.expiresAt <= now) {
      throw new PersonalAccessTokenError('input', 'Expired tokens cannot be rotated');
    }

    const secret = PersonalAccessTokenManager.generateSecret();
    const newHash = PersonalAccessTokenManager.hashSecret(secret);
    const previousTokenHash = parsedHandover > 0 ? token.tokenHash : null;
    const previousExpiresAt = parsedHandover > 0 ? Math.min(now + parsedHandover, token.expiresAt) : null;

    // Conditional update with expected tokenHash prevents concurrent rotation or revocation races.
    const updateResult = await repo.createQueryBuilder()
      .update(PersonalAccessTokenEntity)
      .set({
        tokenHash: newHash,
        rotatedAt: now,
        previousTokenHash,
        previousExpiresAt,
      })
      .where('id = :id AND userId = :userId AND tokenHash = :expectedHash AND revokedAt IS NULL AND expiresAt > :now', {
        id: tokenId,
        userId: ownerId,
        expectedHash: token.tokenHash,
        now,
      })
      .execute();

    if (!updateResult.affected) {
      throw new PersonalAccessTokenError('not_found', 'Token was revoked or expired during rotation');
    }

    const updated = await repo.findOne({
      where: {id: tokenId, userId: ownerId, revokedAt: IsNull()},
      relations: {user: true},
    });
    if (!updated || !updated.user) {
      throw new PersonalAccessTokenError('not_found', 'Token was revoked during rotation');
    }

    Logger.info(
      LOG_TAG,
      `Rotated token id=${updated.id} name=${JSON.stringify(updated.name)} preset=${updated.preset} owner=${JSON.stringify(updated.user.name)} (id=${updated.user.id}) handoverMs=${parsedHandover}`
    );
    return {
      token: this.toDTO(updated, updated.user.role, now),
      secret,
    };
  }

  public async revokeOwn(tokenId: number, userId: number): Promise<boolean> {
    PersonalAccessTokenManager.validateId(tokenId);
    PersonalAccessTokenManager.validateId(userId);
    const connection = await SQLConnection.getConnection();
    const repo = connection.getRepository(PersonalAccessTokenEntity);
    const existing = await repo.findOne({where: {id: tokenId, userId, revokedAt: IsNull()}, relations: {user: true}});
    const result = await repo.update(
      {id: tokenId, userId, revokedAt: IsNull()},
      {revokedAt: Date.now(), previousTokenHash: null, previousExpiresAt: null}
    );
    const revoked = (result.affected ?? 0) > 0;
    if (revoked) {
      Logger.info(
        LOG_TAG,
        `Revoked token id=${tokenId} name=${JSON.stringify(existing?.name ?? '')} preset=${existing?.preset ?? 'unknown'} owner=${JSON.stringify(existing?.user?.name ?? '')} (id=${userId})`
      );
    }
    return revoked;
  }

  public async revokeAsAdmin(tokenId: number, admin?: {id: number; name: string}): Promise<boolean> {
    PersonalAccessTokenManager.validateId(tokenId);
    const connection = await SQLConnection.getConnection();
    const repo = connection.getRepository(PersonalAccessTokenEntity);
    const existing = await repo.findOne({where: {id: tokenId, revokedAt: IsNull()}, relations: {user: true}});
    const result = await repo.update(
      {id: tokenId, revokedAt: IsNull()},
      {revokedAt: Date.now(), previousTokenHash: null, previousExpiresAt: null}
    );
    const revoked = (result.affected ?? 0) > 0;
    if (revoked) {
      Logger.info(
        LOG_TAG,
        `Admin revoked token id=${tokenId} name=${JSON.stringify(existing?.name ?? '')} preset=${existing?.preset ?? 'unknown'} owner=${JSON.stringify(existing?.user?.name ?? '')} (id=${existing?.userId ?? 'unknown'}) by admin=${JSON.stringify(admin?.name ?? '')} (id=${admin?.id ?? 'unknown'})`
      );
    }
    return revoked;
  }

  public async revokeAllForUser(userId: number): Promise<void> {
    if (!Number.isInteger(userId) || userId <= 0) {
      return;
    }
    const connection = await SQLConnection.getConnection();
    const result = await connection.getRepository(PersonalAccessTokenEntity).update(
      {userId, revokedAt: IsNull()},
      {revokedAt: Date.now(), previousTokenHash: null, previousExpiresAt: null}
    );
    if ((result.affected ?? 0) > 0) {
      Logger.info(LOG_TAG, `Revoked all active tokens (${result.affected}) for owner id=${userId}`);
    }
  }

  /**
   * Permanently removes scopes that the user's new role no longer permits, independent of temporary
   * feature configuration (such as Config.Album.enabled), so a later re-promotion does not silently
   * restore lost privileges while disabling a feature temporarily never destroys stored scopes.
   */
  public async pruneScopesForUser(userId: number, newRole: UserRoles): Promise<void> {
    if (!Number.isInteger(userId) || userId <= 0) {
      return;
    }
    const connection = await SQLConnection.getConnection();
    const repo = connection.getRepository(PersonalAccessTokenEntity);
    const tokens = await repo.find({where: {userId, revokedAt: IsNull()}});
    for (const token of tokens) {
      const pruned = pruneScopesForRole(token.scopes, newRole);
      if (pruned.length !== token.scopes.length) {
        const nextPreset = pruned.includes(PersonalAccessTokenScope.AlbumsCreate)
          ? token.preset
          : PersonalAccessTokenPreset.ReadOnly;
        await repo.update(
          {id: token.id, revokedAt: IsNull()},
          {scopes: pruned, preset: nextPreset}
        );
        Logger.info(
          LOG_TAG,
          `Pruned scopes on role change for token id=${token.id} name=${JSON.stringify(token.name)} preset=${nextPreset} owner id=${userId} newRole=${UserRoles[newRole]}`
        );
      }
    }
  }

  public async onNewDay(): Promise<void> {
    const cutoff = Date.now() - PersonalAccessTokenManager.RETENTION_MS;
    const connection = await SQLConnection.getConnection();
    await connection.getRepository(PersonalAccessTokenEntity)
      .createQueryBuilder()
      .delete()
      .where('expiresAt < :cutoff OR (revokedAt IS NOT NULL AND revokedAt < :cutoff)', {cutoff})
      .execute();
  }

  public async authenticate(secret: string): Promise<AuthenticatedPersonalAccessToken | null> {
    if (typeof secret !== 'string' || secret.length === 0 || secret.length > 512) {
      return null;
    }
    const hash = PersonalAccessTokenManager.hashSecret(secret);
    const connection = await SQLConnection.getConnection();
    const repo = connection.getRepository(PersonalAccessTokenEntity);
    const token = await repo.createQueryBuilder('pat')
      .innerJoinAndSelect('pat.user', 'user')
      .where('pat.revokedAt IS NULL')
      .andWhere('(pat.tokenHash = :hash OR pat.previousTokenHash = :hash)', {hash})
      .getOne();

    if (!token || !token.user || token.revokedAt !== null) {
      return null;
    }

    const now = Date.now();
    if (token.expiresAt <= now) {
      return null;
    }

    let matchedExpiresAt: number;
    if (PersonalAccessTokenManager.hashesEqual(token.tokenHash, hash)) {
      matchedExpiresAt = token.expiresAt;
    } else if (
      PersonalAccessTokenManager.hashesEqual(token.previousTokenHash, hash) &&
      token.previousExpiresAt !== null &&
      token.previousExpiresAt > now
    ) {
      matchedExpiresAt = Math.min(token.previousExpiresAt, token.expiresAt);
    } else {
      return null;
    }

    // Usage never extends expiresAt; throttle lastUsedAt writes to avoid SQLite lock contention on preview bursts.
    if (token.lastUsedAt === null || now - token.lastUsedAt >= PersonalAccessTokenManager.LAST_USED_THROTTLE_MS) {
      await repo.update({id: token.id}, {lastUsedAt: now});
    }

    const effectiveScopes = computeEffectiveScopes(
      token.scopes,
      token.user.role,
      Config.Album.enabled,
      Config.Album.readAccessMinRole
    );

    return {
      id: token.id,
      name: token.name,
      owner: token.user,
      effectiveScopes,
      expiresAt: matchedExpiresAt,
    };
  }
}
