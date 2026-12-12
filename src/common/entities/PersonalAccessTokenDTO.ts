import {UserRoles} from './UserDTO';

export enum PersonalAccessTokenScope {
  GalleryRead = 'gallery:read',
  GalleryPreview = 'gallery:preview',
  AlbumsRead = 'albums:read',
  AlbumsCreate = 'albums:create',
}

export enum PersonalAccessTokenPreset {
  ReadOnly = 'read-only',
  AlbumCurator = 'album-curator',
}

export const PAT_HOUR_MS = 60 * 60 * 1000;
export const PAT_DAY_MS = 24 * PAT_HOUR_MS;

export const PAT_EXPIRY_OPTIONS_MS = [
  PAT_HOUR_MS,
  24 * PAT_HOUR_MS,
  7 * PAT_DAY_MS,
  30 * PAT_DAY_MS,
  60 * PAT_DAY_MS,
  90 * PAT_DAY_MS,
] as const;

export const PAT_DEFAULT_EXPIRY_MS = 30 * PAT_DAY_MS;
export const PAT_MAX_HANDOVER_MS = 24 * PAT_HOUR_MS;
export const PAT_MAX_NAME_LENGTH = 128;
export const PAT_MAX_ACTIVE_PER_USER = 50;

export interface PersonalAccessTokenDTO {
  id: number;
  name: string;
  preset: PersonalAccessTokenPreset;
  scopes: PersonalAccessTokenScope[];
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number | null;
  rotatedAt: number | null;
  previousExpiresAt: number | null;
}

export interface CreatedPersonalAccessTokenDTO {
  token: PersonalAccessTokenDTO;
  secret: string;
}

export interface CreatePersonalAccessTokenRequest {
  name: string;
  preset: PersonalAccessTokenPreset;
  expiresInMs: number;
}

export interface RotatePersonalAccessTokenRequest {
  handoverMs?: number;
}

export interface AdminPersonalAccessTokenDTO {
  id: number;
  ownerId: number;
  ownerName: string;
  name: string;
  expiresAt: number;
}

export interface TokenMeDTO {
  id: number;
  name: string;
  scopes: PersonalAccessTokenScope[];
  expiresAt: number;
}

export function canUserReadAlbums(role: UserRoles, albumsEnabled: boolean, readAccessMinRole: UserRoles): boolean {
  return albumsEnabled && Number(role) >= Math.max(UserRoles.User, readAccessMinRole);
}

export function canUserCreateAlbums(role: UserRoles, albumsEnabled: boolean): boolean {
  return albumsEnabled && role >= UserRoles.Admin;
}

export function computeEffectiveScopes(
  storedScopes: readonly PersonalAccessTokenScope[],
  role: UserRoles,
  albumsEnabled: boolean,
  readAccessMinRole: UserRoles
): PersonalAccessTokenScope[] {
  const effective: PersonalAccessTokenScope[] = [];
  for (const scope of storedScopes) {
    switch (scope) {
      case PersonalAccessTokenScope.GalleryRead:
        if (role >= UserRoles.LimitedGuest) {
          effective.push(scope);
        }
        break;
      case PersonalAccessTokenScope.GalleryPreview:
        if (role >= UserRoles.LimitedGuest) {
          effective.push(scope);
        }
        break;
      case PersonalAccessTokenScope.AlbumsRead:
        if (canUserReadAlbums(role, albumsEnabled, readAccessMinRole)) {
          effective.push(scope);
        }
        break;
      case PersonalAccessTokenScope.AlbumsCreate:
        if (canUserCreateAlbums(role, albumsEnabled)) {
          effective.push(scope);
        }
        break;
    }
  }
  return effective;
}

/**
 * Filters stored scopes against permanent role minimums only (independent of temporary feature
 * toggles such as Config.Album.enabled or Config.Album.readAccessMinRole).
 */
export function pruneScopesForRole(
  storedScopes: readonly PersonalAccessTokenScope[],
  role: UserRoles
): PersonalAccessTokenScope[] {
  return computeEffectiveScopes(storedScopes, role, true, UserRoles.User);
}
