import {SQLConnection} from './SQLConnection';
import {AlbumBaseEntity} from './enitites/album/AlbumBaseEntity';
import {ObjectManagers} from '../ObjectManagers';
import {SearchQueryDTO} from '../../../common/entities/SearchQueryDTO';
import {SavedSearchEntity} from './enitites/album/SavedSearchEntity';
import {Logger} from '../../Logger';
import {SessionContext} from '../SessionContext';
import {ProjectedAlbumCacheEntity} from './enitites/album/ProjectedAlbumCacheEntity';
import {ProjectionAwareManager} from './ProjectionAwareManager';
import {NotificationManager} from '../NotifocationManager';
import {SearchQueryUtils} from '../../../common/SearchQueryUtils';
import {SessionManager} from './SessionManager';
import {SearchQueryTooLargeException} from '../../exceptions/SearchQueryTooLargeException';

const LOG_TAG = '[AlbumManager]';

export class AlbumManager extends ProjectionAwareManager<AlbumBaseEntity> {
  private idempotentCreateChain: Promise<unknown> = Promise.resolve();

  public async addIfNotExistSavedSearch(
    name: string,
    searchQuery: SearchQueryDTO,
    lockedAlbum: boolean
  ): Promise<void> {
    if (!name || !searchQuery) {
      throw new Error('Invalid saved search, name or search query is missing');
    }
    const connection = await SQLConnection.getConnection();
    const album = await connection
      .getRepository(SavedSearchEntity)
      .findOneBy({name, searchQuery});
    if (album) {
      return;
    }
    await this.addSavedSearch(name, searchQuery, lockedAlbum);
    this.resetMemoryCache();
  }

  public async addSavedSearch(
    name: string,
    searchQuery: SearchQueryDTO,
    lockedAlbum?: boolean
  ): Promise<void> {
    const connection = await SQLConnection.getConnection();
    await connection
      .getRepository(SavedSearchEntity)
      .save({name, searchQuery, locked: lockedAlbum});
    this.resetMemoryCache();
  }

  /**
   * Creates a saved search idempotently with full Unicode case-insensitive duplicate detection.
   * Serialized in-process so concurrent retries with the same name and query never create duplicates.
   */
  public async createSavedSearchIdempotent(
    name: string,
    searchQuery: SearchQueryDTO
  ): Promise<'created' | 'exists' | 'conflict'> {
    const run = async (): Promise<'created' | 'exists' | 'conflict'> => {
      const connection = await SQLConnection.getConnection();
      // Full Unicode case-insensitive match in JS so SQLite (ASCII-only LOWER) and MariaDB agree on names like ŁÓDŹ / łódź.
      const normalizedName = name.toLowerCase();
      const allAlbums = await connection.getRepository(AlbumBaseEntity).find();
      const existing = allAlbums.filter(album => album.name.toLowerCase() === normalizedName);

      if (existing.length > 0) {
        const targetCanonical = SearchQueryUtils.stringifyForComparison(searchQuery);
        const exactMatch = existing.some(
          album => album instanceof SavedSearchEntity &&
            SearchQueryUtils.stringifyForComparison(album.searchQuery) === targetCanonical
        );
        return exactMatch ? 'exists' : 'conflict';
      }

      await this.addSavedSearch(name, searchQuery);
      return 'created';
    };

    const next = this.idempotentCreateChain.then(run, run);
    this.idempotentCreateChain = next.then(() => undefined, () => undefined);
    return next;
  }

  public async deleteAlbum(id: number): Promise<void> {
    if (!Number.isInteger(id)) {
      throw new Error('Invalid album id: ' + id);
    }
    const connection = await SQLConnection.getConnection();
    const albumCount = await connection
      .getRepository(AlbumBaseEntity)
      .countBy({id, locked: false});

    if (albumCount == 0) {
      throw new Error(`Could not delete album, id: ${id}. Album id is not found or the album is locked.`);
    }

    if (albumCount > 1) {
      throw new Error(`Could not delete album, id: ${id}. DB is inconsistent. More than one album is found with the given id.`);
    }

    await connection
      .getRepository(AlbumBaseEntity)
      .delete({id, locked: false});

    this.resetMemoryCache();
  }

  async deleteAll() {
    const connection = await SQLConnection.getConnection();
    await connection
      .getRepository(AlbumBaseEntity)
      .createQueryBuilder('album')
      .delete()
      .execute();
    this.resetMemoryCache();
  }

  protected async loadEntities(session: SessionContext): Promise<AlbumBaseEntity[]> {
    await this.updateAlbums(session);
    const connection = await SQLConnection.getConnection();

    // Return albums with projected cache data
    const result = await connection
      .getRepository(AlbumBaseEntity)
      .createQueryBuilder('album')
      .leftJoin('album.cache', 'cache', 'cache.projectionKey = :pk AND cache.valid = 1', {pk: session.user.projectionKey})
      .leftJoin('cache.cover', 'cover')
      .leftJoin('cover.directory', 'directory')
      .select(['album', 'cache', 'cover.name', 'directory.name', 'directory.path'])
      .getMany();

    return result;
  }

  /**
   * Albums whose own query has a relative date change daily, also for projection keys that do not
   * (e.g. the default projection).
   */
  public override async onNewDay(): Promise<void> {
    const connection = await SQLConnection.getConnection();
    const albums = await connection.getRepository(SavedSearchEntity).find({select: {id: true, searchQuery: true}});
    await this.invalidateAlbums(albums
      .filter(a => SearchQueryUtils.hasRelativeDate(a.searchQuery))
      .map(a => a.id));
    await super.onNewDay();
  }

  private async invalidateAlbums(ids: number[]): Promise<void> {
    if (ids.length === 0) {
      return;
    }
    const connection = await SQLConnection.getConnection();
    await connection.getRepository(ProjectedAlbumCacheEntity)
      .createQueryBuilder()
      .update()
      .set({valid: false})
      .where('albumId IN (:...ids)', {ids})
      .execute();
  }

  protected async invalidateDBCache(): Promise<void> {
    // Invalidate all album cache entries
    const connection = await SQLConnection.getConnection();
    await connection.getRepository(ProjectedAlbumCacheEntity)
      .createQueryBuilder()
      .update()
      .set({valid: false})
      .execute();
  }

  private async updateAlbums(session: SessionContext): Promise<void> {
    Logger.debug(LOG_TAG, 'Updating derived album data');
    const connection = await SQLConnection.getConnection();
    const albums = await connection
      .getRepository(SavedSearchEntity)
      .createQueryBuilder('album')
      .leftJoinAndSelect('album.cache', 'cache', 'cache.projectionKey = :pk AND cache.valid = 1', {pk: session.user.projectionKey})
      .getMany();

    for (const a of albums) {
      try {
        if (a.cache?.valid === true) {
          continue;
        }
        const day = SessionManager.getDayKey();
        await ObjectManagers.getInstance().ProjectedCacheManager
          .setAndGetCacheForAlbum(connection, session, {
            id: a.id,
            searchQuery: a.searchQuery,
            name: a.name
          });
        // The count and cover of a relative-date album computed across midnight may be yesterday's,
        // and the day-change cleanup may already have run: keep it invalid, so the next read recomputes it.
        if (SearchQueryUtils.hasRelativeDate(a.searchQuery) && SessionManager.getDayKey() !== day) {
          await this.invalidateAlbums([a.id]);
        }
        // giving back the control to the main event loop (Macrotask queue)
        // https://blog.insiderattack.net/promises-next-ticks-and-immediates-nodejs-event-loop-part-3-9226cbe7a6aa
        await new Promise(setImmediate);
      } catch (e) {
        Logger.error(LOG_TAG, `Could not update album data for album '${a.name}', query: ${JSON.stringify(a.searchQuery)}`, e);
        NotificationManager.warning(`Could not update album data for album '${a.name}'. Is its search query valid?`, {
          id: a.id,
          searchQuery: a.searchQuery,
          name: a.name,
          error: String(SearchQueryTooLargeException.fromDBError(e))
        });
      }
    }
    this.resetMemoryCache();
  }

}
