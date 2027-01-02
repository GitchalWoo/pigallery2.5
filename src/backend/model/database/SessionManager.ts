import * as crypto from 'node:crypto';
import {Brackets} from 'typeorm';
import {ContextUser, SessionUser, SessionContext} from '../SessionContext';
import {DirectoryAccess, DirectoryFilter} from '../DirectoryAccess';
import {SearchQueryUtils} from '../../../common/SearchQueryUtils';
import {Config} from '../../../common/config/private/Config';
import {ANDSearchQuery, DirectorySearch, SearchQueryDTO, SearchQueryTypes} from '../../../common/entities/SearchQueryDTO';
import {SharingEntity} from './enitites/SharingEntity';
import {ObjectManagers} from '../ObjectManagers';
import {Logger} from '../../Logger';
import {UserRoles} from '../../../common/entities/UserDTO';
import {UserEntity} from './enitites/UserEntity';
import {SQLConnection} from './SQLConnection';

const LOG_TAG = '[SessionManager]';

// Permission-scoped caches need collision-resistant keys. Keep 128 bits of
// SHA-256 output as lowercase hex to fit the existing varchar(32) columns.
// This provides 64-bit generic collision resistance, not full SHA-256 strength.
const hashProjectionKey = (value: string): string =>
  crypto.createHash('sha256').update(value).digest('hex').slice(0, 32);

export class SessionManager {

  public static readonly NO_PROJECTION_KEY = hashProjectionKey('No Key');
  // Projection of the sessions whose allow / block lists can't be used: they see an empty gallery
  public static readonly NOTHING_PROJECTION_KEY = hashProjectionKey('Nothing');

  // Session stamps by user id or sharing key (see getSessionStamp), so they do not need a DB query per request.
  private stamps = new Map<string, { stamp: string | null, expires?: number, preventDownload?: boolean }>();
  private tokenContexts = new Map<number, { context: SessionContext, projectionKey: string, dayKey: string }>();
  private stampGeneration = 0;
  // The context is built for every request: log the same problem only once
  private loggedInvalidLists = new Set<string>();

  private static andQueries(...queries: (SearchQueryDTO | null | undefined)[]): SearchQueryDTO | null {
    const list = queries.filter((q): q is SearchQueryDTO => !SearchQueryUtils.isQueryEmpty(q));
    if (list.length === 0) {
      return null;
    }
    if (list.length === 1) {
      return list[0];
    }
    return {
      type: SearchQueryTypes.AND,
      list
    } as ANDSearchQuery;
  }

  /**
   * Creates the user that is used during a sharing session.
   * It inherits the restrictions of the sharing creator.
   */
  public createSharingUser(sharing: SharingEntity): SessionUser {
    // without any of these, the sharing would show everything the creator can see
    if (SearchQueryUtils.isQueryEmpty(sharing.searchQuery) && !sharing.directoryQuery) {
      throw new Error('Invalid sharing: either searchQuery or directoryQuery needs to be set');
    }
    const creatorLists = this.getDirectoryListsForUser(sharing.creator);
    return {
      name: 'Guest',
      role: UserRoles.LimitedGuest,
      usedSharingKey: sharing.sharingKey,
      preventDownload: sharing.preventDownload === true,
      overrideAllowBlockList: true,
      allowQuery: SessionManager.andQueries(this.getMediaQueryForUser(sharing.creator), sharing.searchQuery ?? null),
      allowDirectoryList: creatorLists.allow,
      blockDirectoryList: creatorLists.block,
      // directories that are available through the sharing, see getDirectoryAccessForUser
      sharingDirectoryQuery: sharing.directoryQuery ?? null
    } as SessionUser;
  }

  /**
   * Signature of the DB row a session is based on: the user, or the sharing (with its creator).
   * Sessions are stored in the cookie, a session is only valid while its stamp is unchanged,
   * so deleting or changing the user or sharing ends it. Null if the row does not exist or the sharing expired.
   */
  public async getSessionStamp(user: SessionUser): Promise<string | null> {
    const key = user.usedSharingKey ? 'sharing:' + user.usedSharingKey : 'user:' + user.id;
    let entry = this.stamps.get(key);
    if (!entry) {
      const generation = this.stampGeneration;
      const row = await this.loadSessionRow(user);
      // The unrestricted value has the same stamp as a pre-migration share.
      let signatureRow: Partial<UserEntity | SharingEntity> | null = row;
      if (user.usedSharingKey && (row as SharingEntity)?.preventDownload === false) {
        const share: Partial<SharingEntity> = {...row as SharingEntity};
        delete share.preventDownload;
        signatureRow = share;
      }
      entry = {
        stamp: row ? crypto.createHmac('sha256', (Config.Server.sessionSecret || []).join(''))
          .update(JSON.stringify(signatureRow)).digest('hex') : null,
        expires: (row as SharingEntity)?.expires,
        preventDownload: (row as SharingEntity)?.preventDownload
      };
      // do not cache it if the row changed during the query
      if (generation === this.stampGeneration) {
        this.stamps.set(key, entry);
      }
    }
    if ((entry.expires !== undefined && entry.expires < Date.now()) ||
        (user.usedSharingKey && (user.preventDownload === true) !== (entry.preventDownload === true))) {
      return null;
    }
    return entry.stamp;
  }

  /**
   * Needs to be called after every user or sharing change.
   */
  public invalidateSessionCache(): void {
    this.stampGeneration++;
    this.stamps.clear();
    this.tokenContexts.clear();
  }

  public getStampGeneration(): number {
    return this.stampGeneration;
  }

  /**
   * Returns a cached SessionContext for a PAT owner, rebuilding it after any user/config change
   * (checked via the current projection key, which includes global Config.Users allow/block lists)
   * or day change (for relative-date projections).
   *
   * Note: the returned SessionContext is shared across concurrent requests for the same owner
   * and must be treated as read-only by request handlers.
   */
  public async getOrBuildTokenContext(user: SessionUser): Promise<SessionContext> {
    if (typeof user.id !== 'number') {
      return this.buildContext(user);
    }
    const dayKey = SessionManager.getDayKey();
    let projectionKey: string | null = null;
    try {
      projectionKey = this.getProjectionKeyForUser(user);
    } catch {
      // buildContext handles invalid lists by failing closed to an empty gallery
    }
    const cached = this.tokenContexts.get(user.id);
    if (cached && projectionKey !== null && cached.dayKey === dayKey && cached.projectionKey === projectionKey && cached.context.user.role === user.role) {
      return cached.context;
    }
    const generation = this.stampGeneration;
    const context = await this.buildContext(user);
    if (generation === this.stampGeneration && context.user.projectionKey !== SessionManager.NOTHING_PROJECTION_KEY) {
      this.tokenContexts.set(user.id, {context, projectionKey: context.user.projectionKey, dayKey});
    }
    return context;
  }

  private async loadSessionRow(user: SessionUser): Promise<UserEntity | SharingEntity | null> {
    const connection = await SQLConnection.getConnection();
    if (user.usedSharingKey) {
      // not using SharingManager.findOne, that also deletes the expired sharings
      return connection.getRepository(SharingEntity)
        .createQueryBuilder('share')
        .leftJoinAndSelect('share.creator', 'creator')
        .where('share.sharingKey = :sharingKey', {sharingKey: user.usedSharingKey})
        .getOne();
    }
    if (typeof user.id !== 'number') {
      return null;
    }
    return connection.getRepository(UserEntity).findOneBy({id: user.id});
  }

  /**
   * Returns with the final projection query (media and directory allow/block lists) of a sharing.
   */
  public buildAllowListForSharing(sharing: SharingEntity): SearchQueryDTO | null {
    return this.getQueryForUser(this.createSharingUser(sharing));
  }

  /**
   * Calendar-day stamp combining the UTC and the server-local date. SQLite 'now' is UTC,
   * MySQL CURDATE() is the DB server's local date and JS uses both, so caches of relative dates
   * refresh at either midnight without a stale window.
   */
  public static getDayKey(): string {
    const now = new Date();
    return now.toISOString().slice(0, 10) + '|' + now.toDateString();
  }

  /**
   * The only place that builds a projection key: buildContext and the cache cleanup
   * (ProjectedCacheManager.getAllProjections) must agree on it.
   * Without a projection query, it is the default key. Fixed queries always get the same key.
   */
  public createProjectionKey(q: SearchQueryDTO | null): string {
    if (!q) {
      return SessionManager.NO_PROJECTION_KEY;
    }
    let canonical = SearchQueryUtils.stringifyForComparison(q);
    // relative dates resolve differently every day, so the cached results do too
    if (SearchQueryUtils.hasRelativeDate(q)) {
      canonical += '|' + SessionManager.getDayKey();
    }
    return hashProjectionKey(canonical);
  }

  /**
   * Projection key of a user without building the whole session context (no DB access, no day-change hook).
   */
  public getProjectionKeyForUser(user: SessionUser): string {
    return this.createProjectionKey(this.getQueryForUser(user));
  }

  public static isTimeDependent(q: SearchQueryDTO): boolean {
    return SearchQueryUtils.hasRelativeDate(q);
  }

  /**
   * The allow and block lists only hide folders and media, they never block the login.
   * If they can't be used (invalid, or temporarily: the extension of a search term fails or a place can't be looked up),
   * the session sees an empty gallery: showing everything would not be safe.
   */
  public async buildContext(user: SessionUser): Promise<SessionContext> {
    if (ObjectManagers.isReady()) {
      // Daily cleanup of relative-date caches. A string compare unless the day changed.
      await ObjectManagers.getInstance().onDayChangeIfNeeded();
    }
    delete user.password;
    try {
      return await this.buildContextFromLists(user);
    } catch (e) {
      const msg = 'The allow and block lists of the user ' + JSON.stringify(user.name) + ' can\'t be used, so the gallery is empty for them: '
        + ((e as Error)?.message ?? e);
      if (!this.loggedInvalidLists.has(msg)) {
        this.loggedInvalidLists.add(msg);
        Logger.error(LOG_TAG, msg);
      }
      const context = new SessionContext();
      context.user = Object.assign(user, {projectionKey: SessionManager.NOTHING_PROJECTION_KEY});
      // not built by the SearchManager: a failing extension could break that too
      context.projectionQuery = new Brackets((q): unknown => q.where('FALSE'));
      context.directoryAccess = new DirectoryAccess(context, {nothing: true});
      return context;
    }
  }

  private async buildContextFromLists(user: SessionUser): Promise<SessionContext> {
    const context = new SessionContext();
    const finalQuery = this.getQueryForUser(user);
    user.projectionKey = this.createProjectionKey(finalQuery);
    context.user = user as ContextUser; // the projection key is set above

    if (finalQuery) {
      const sm = ObjectManagers.getInstance().SearchManager;
      // Build the Brackets-based query
      context.projectionQuery = await sm.prepareAndBuildWhereQuery(finalQuery);
      context.hasDirectoryProjection = sm.hasDirectoryQuery(finalQuery);
      context.hasTimeDependentProjection = SessionManager.isTimeDependent(finalQuery);
      if (SearchQueryUtils.isQueryEmpty(finalQuery)) {
        Logger.silly(LOG_TAG, 'Empty Projection query.');
      } else {
        Logger.silly(LOG_TAG, 'Projection query: ' + JSON.stringify(finalQuery));
      }
    }

    const dirAccess = this.getDirectoryAccessForUser(user);
    const access: Partial<DirectoryAccess> = {};
    if (dirAccess.allowLists.length > 0) {
      access.allowLists = dirAccess.allowLists;
      access.allowQuery = await this.buildDirectoryFilter(SessionManager.andQueries(
        ...dirAccess.allowLists.map(l => SearchQueryUtils.directoryListToQuery(l))), 'directory allow list');
    }
    if (user.usedSharingKey && !user.sharingDirectoryQuery) {
      access.byPhotos = true;
    }
    if (dirAccess.blockList.length > 0) {
      access.blockList = dirAccess.blockList;
      access.notBlockedQuery = await this.buildDirectoryFilter(
        SearchQueryUtils.negate(SearchQueryUtils.directoryListToQuery(dirAccess.blockList)!), 'directory block list'); // not empty
    }
    context.directoryAccess = new DirectoryAccess(context, access);
    return context;
  }

  async getAvailableUserSessions(): Promise<SessionContext[]> {
    const userManager = ObjectManagers.getInstance().UserManager;
    const sessions: SessionContext[] = [];
    if (Config.Users.authenticationRequired === false) {
      sessions.push(await this.buildContext(userManager.getUnAuthenticatedUser()));
    }

    const users = await userManager.find({});
    for (const user of users) {
      try {
        sessions.push(await this.buildContext(user));
      } catch (e) {
        Logger.warn(LOG_TAG, 'Failed to build session context for user id=' + user.id + ': ' + (e as Error)?.message);
      }
    }
    return sessions;
  }

  private async buildDirectoryFilter(query: SearchQueryDTO | null, what: string): Promise<DirectoryFilter> {
    const sm = ObjectManagers.getInstance().SearchManager;
    const directory = query ? await sm.prepareAndBuildWhereQuery(query, true) : null;
    const directories = query ? await sm.prepareAndBuildWhereQuery(query, true, {directory: 'directories'}) : null;
    // fail closed: a list that does not filter directories should not silently expose everything
    if (!directory || !directories) {
      throw new Error('Invalid ' + what + ': ' + JSON.stringify(query));
    }
    return {directory, directories};
  }

  /**
   * Returns the media and the directory allow/block lists combined.
   * Media that is in a not available directory is also not available.
   */
  private getQueryForUser(user: SessionUser): SearchQueryDTO | null {
    const lists = this.getDirectoryListsForUser(user);
    // directoryListToQuery throws on invalid entries.
    // Fail closed: a misconfigured directory list should not silently expose everything
    const block = SearchQueryUtils.directoryListToQuery(lists.block);
    const query = SessionManager.andQueries(
      this.getMediaQueryForUser(user),
      SearchQueryUtils.directoryListToQuery(lists.allow),
      user.usedSharingKey ? SearchQueryUtils.directoryListToQuery(user.sharingDirectoryQuery ? [user.sharingDirectoryQuery] : []) : null,
      block ? SearchQueryUtils.negate(block) : null
    );
    // older versions saved these, and an empty group would match everything
    SearchQueryUtils.checkNoEmptyGroup(query, 'The combined allow and block list');
    return query;
  }

  private getMediaQueryForUser(user: SessionUser): SearchQueryDTO | null {
    const blockQuery = user.overrideAllowBlockList ? user.blockQuery : Config.Users.blockQuery;
    const allowQuery = user.overrideAllowBlockList ? user.allowQuery : Config.Users.allowQuery;

    return SessionManager.andQueries(
      allowQuery,
      blockQuery && !SearchQueryUtils.isQueryEmpty(blockQuery) ? SearchQueryUtils.negate(blockQuery) : null
    );
  }

  /**
   * Returns the user's own lists if they are overridden, otherwise the global ones from the config.
   */
  private getDirectoryListsForUser(user: SessionUser): { allow: DirectorySearch[], block: DirectorySearch[] } {
    // plain copies, so config objects do not end up in the session
    const copy = (list: DirectorySearch[] | null | undefined): DirectorySearch[] =>
      (list || []).map(d => ({type: d.type, value: d.value, matchType: d.matchType, negate: d.negate}));
    return {
      allow: copy(user.overrideAllowBlockList ? user.allowDirectoryList : Config.Users.allowDirectoryList),
      block: copy(user.overrideAllowBlockList ? user.blockDirectoryList : Config.Users.blockDirectoryList)
    };
  }

  /**
   * A directory is available if it matches every allow list and none of the block list entries.
   * The directory query of a sharing works as an extra allow list (on top of the creator's lists).
   */
  private getDirectoryAccessForUser(user: SessionUser): { allowLists: DirectorySearch[][], blockList: DirectorySearch[] } {
    const lists = this.getDirectoryListsForUser(user);
    SearchQueryUtils.validateDirectoryList(lists.allow, 'Directory allow list');
    SearchQueryUtils.validateDirectoryList(lists.block, 'Directory block list');
    const allowLists: DirectorySearch[][] = [];
    if (lists.allow.length > 0) {
      allowLists.push(lists.allow);
    }
    if (user.usedSharingKey && user.sharingDirectoryQuery) {
      SearchQueryUtils.validateDirectorySearch(user.sharingDirectoryQuery, 'Sharing directory query');
      allowLists.push([user.sharingDirectoryQuery]);
    }
    return {allowLists, blockList: lists.block};
  }
}
