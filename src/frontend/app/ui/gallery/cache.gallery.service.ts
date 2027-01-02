import {Injectable} from '@angular/core';
import {type ParentDirectoryDTO,} from '../../../../common/entities/DirectoryDTO';
import {Utils} from '../../../../common/Utils';
import {Config} from '../../../../common/config/public/Config';
import {type IAutoCompleteItem} from '../../../../common/entities/AutoCompleteItem';
import {type MediaDTO} from '../../../../common/entities/MediaDTO';
import {type GroupingMethod, type SortingMethod} from '../../../../common/entities/SortingMethods';
import {VersionService} from '../../model/version.service';
import {type SearchQueryDTO, SearchQueryTypes,} from '../../../../common/entities/SearchQueryDTO';
import {
  type ContentWrapper,
  type ContentWrapperWithError,
  type PackedContentWrapper,
  type PackedContentWrapperWithError
} from '../../../../common/entities/ContentWrapper';
import {ThemeModes} from '../../../../common/config/public/ClientConfig';
import {GridSizes} from '../../../../common/entities/GridSizes';
import {AuthenticationService} from '../../model/network/authentication.service';
import {ShareService} from './share.service';

interface CacheItem<T> {
  timestamp: number;
  item: T;
}

@Injectable()
export class GalleryCacheService {
  private static readonly CONTENT_PREFIX = 'CONTENT:';
  private static readonly AUTO_COMPLETE_PREFIX = 'AUTOCOMPLETE:';
  private static readonly INSTANT_SEARCH_PREFIX = 'INSTANT_SEARCH:';
  private static readonly SEARCH_PREFIX = 'SEARCH:';
  private static readonly SORTING_PREFIX = 'SORTING:';
  private static readonly GROUPING_PREFIX = 'GROUPING:';
  private static readonly GRID_SIZE_PREFIX = 'GRID_SIZE:';
  private static readonly VERSION = 'VERSION';
  private static readonly MEDIA_CACHE_OWNER = 'MEDIA_CACHE_OWNER';
  private static readonly SLIDESHOW_SPEED = 'SLIDESHOW_SPEED';
  private static THEME_MODE = 'THEME_MODE';
  /** About half of what browsers store (5M characters): a longer content that does not fit is not worth emptying the cache for */
  private static readonly BIG_CONTENT_LENGTH = 2.5 * 1000 * 1000;

  private owner: string | null = null;
  private scope: string | null = null;
  private cacheGeneration = 0;

  constructor(private versionService: VersionService,
              private authenticationService: AuthenticationService,
              private shareService: ShareService) {
    // if it was a forced reload not a navigation, clear cache
    if (GalleryCacheService.wasAReload()) {
      GalleryCacheService.deleteCache();
    }

    const onNewVersion = (ver: string | null) => {
      if (
          ver !== null &&
          localStorage.getItem(GalleryCacheService.VERSION) !== ver
      ) {
        GalleryCacheService.deleteCache();
        localStorage.setItem(GalleryCacheService.VERSION, ver);
      }
    };
    onNewVersion(this.versionService.version());
    this.versionService.versionChanges.subscribe(onNewVersion);
    this.authenticationService.userChanges.subscribe(() => this.updateMediaCacheOwner());
  }

  private updateMediaCacheOwner(): void {
    const user = this.authenticationService.user();
    const shareKey = this.shareService.getSharingKey();
    const scope = JSON.stringify([
      user?.id, user?.name, user?.role, user?.usedSharingKey ?? null, shareKey, user?.projectionKey ?? null
    ]);
    if (this.scope !== scope) {
      this.scope = scope;
      this.cacheGeneration++;
    }
    const owner = user && (user.usedSharingKey || null) === shareKey ? scope : null;
    this.owner = owner;
    if (!owner) {
      // A session can still be loading. Keep its previous owner unclaimed.
      return;
    }
    try {
      if (localStorage.getItem(GalleryCacheService.MEDIA_CACHE_OWNER) !== owner) {
        GalleryCacheService.deleteCache();
        localStorage.setItem(GalleryCacheService.MEDIA_CACHE_OWNER, owner);
      }
    } catch {
      // Storage can be unavailable.
    }
  }

  public getMediaCacheGeneration(): number {
    this.updateMediaCacheOwner();
    return this.cacheGeneration;
  }

  private canUseMediaCache(): boolean {
    this.updateMediaCacheOwner();
    try {
      return Config.Gallery.enableCache && this.owner !== null &&
        localStorage.getItem(GalleryCacheService.MEDIA_CACHE_OWNER) === this.owner;
    } catch {
      return false;
    }
  }

  private mediaKey(prefix: string, suffix: string): string {
    return prefix + this.owner + ':' + suffix;
  }

  private static wasAReload(): boolean {
    const perfEntries = performance.getEntriesByType(
        'navigation'
    ) as PerformanceNavigationTiming[];
    return perfEntries && perfEntries[0] && perfEntries[0].type === 'reload';
  }

  private static loadCacheItem(key: string): PackedContentWrapper | null {
    const tmp = localStorage.getItem(key);
    if (tmp != null) {
      const value: CacheItem<PackedContentWrapper> = JSON.parse(tmp);
      if (
          value.timestamp <
          Date.now() - Config.Search.searchCacheTimeout
      ) {
        localStorage.removeItem(key);
        return null;
      }
      return value.item;
    }

    return null;
  }

  private static deleteCache(): void {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key !== null && (
            key.startsWith(GalleryCacheService.CONTENT_PREFIX) ||
            key.startsWith(GalleryCacheService.SEARCH_PREFIX) ||
            key.startsWith(GalleryCacheService.INSTANT_SEARCH_PREFIX) ||
            key.startsWith(GalleryCacheService.AUTO_COMPLETE_PREFIX))
        ) {
          toRemove.push(key);
        }
      }

      for (const item of toRemove) {
        localStorage.removeItem(item);
      }
    } catch {
      // ignoring errors
    }
  }

  public getGrouping(cw: ContentWrapper): GroupingMethod {
    return this.getSortOrGroup(GalleryCacheService.GROUPING_PREFIX, cw) as GroupingMethod;
  }

  public getSorting(cw: ContentWrapper): SortingMethod {
    return this.getSortOrGroup(GalleryCacheService.SORTING_PREFIX, cw) as SortingMethod;
  }

  public setGrouping(cw: ContentWrapper, sorting: GroupingMethod): void {
    return this.setSortOrGroup(GalleryCacheService.GROUPING_PREFIX, cw, sorting);
  }

  public setSorting(cw: ContentWrapper,
                    sorting: SortingMethod): void {
    return this.setSortOrGroup(GalleryCacheService.SORTING_PREFIX, cw, sorting);
  }

  public removeGrouping(cw: ContentWrapper): void {
    return this.removeSortOrGroup(GalleryCacheService.GROUPING_PREFIX, cw);
  }

  public removeSorting(cw: ContentWrapper): void {
    return this.removeSortOrGroup(GalleryCacheService.SORTING_PREFIX, cw);
  }


  private getSortOrGroup(prefix: string, cw: ContentWrapper): SortingMethod | GroupingMethod | null {
    let key = prefix;
    if (cw?.searchResult?.searchQuery) {
      key += JSON.stringify(cw.searchResult.searchQuery);
    } else {
      key += cw?.directory?.path + '/' + cw?.directory?.name;
    }
    const tmp = localStorage.getItem(key);
    if (tmp != null) {
      return JSON.parse(tmp);
    }
    return null;
  }


  private removeSortOrGroup(prefix: string, cw: ContentWrapper): void {
    try {
      let key = GalleryCacheService.SORTING_PREFIX;
      if (cw?.searchResult?.searchQuery) {
        key += JSON.stringify(cw.searchResult.searchQuery);
      } else {
        key += cw?.directory?.path + '/' + cw?.directory?.name;
      }
      localStorage.removeItem(key);
    } catch (e) {
      this.reset();
      console.error(e);
    }
  }

  private setSortOrGroup(
      prefix: string,
      cw: ContentWrapper,
      sorting: SortingMethod | GroupingMethod
  ): void {
    try {
      let key = prefix;
      if (cw?.searchResult?.searchQuery) {
        key += JSON.stringify(cw.searchResult.searchQuery);
      } else {
        key += cw?.directory?.path + '/' + cw?.directory?.name;
      }
      localStorage.setItem(key, JSON.stringify(sorting));
    } catch (e) {
      this.reset();
      console.error(e);
    }
  }

  /** The Timeline saves its grid size apart from the folders and searches (a folder key always has a '/'). */
  public static readonly TIMELINE_GRID_SIZE = 'timeline';

  private static gridSizeKey(view: ContentWrapperWithError | typeof GalleryCacheService.TIMELINE_GRID_SIZE): string {
    let key = GalleryCacheService.GRID_SIZE_PREFIX;
    if (view === GalleryCacheService.TIMELINE_GRID_SIZE) {
      key += view;
    } else if (view?.searchResult?.searchQuery) {
      key += JSON.stringify(view.searchResult.searchQuery);
    } else {
      key += view?.directory?.path + '/' + view?.directory?.name;
    }
    return key;
  }

  removeGridSize(view: ContentWrapperWithError | typeof GalleryCacheService.TIMELINE_GRID_SIZE): void {
    localStorage.removeItem(GalleryCacheService.gridSizeKey(view));
  }

  getGridSize(view: ContentWrapperWithError | typeof GalleryCacheService.TIMELINE_GRID_SIZE): GridSizes | null {
    const tmp = localStorage.getItem(GalleryCacheService.gridSizeKey(view));
    if (tmp != null) {
      return parseInt(tmp);
    }
    return null;
  }

  setGridSize(view: ContentWrapperWithError | typeof GalleryCacheService.TIMELINE_GRID_SIZE, gs: GridSizes) {
    try {
      localStorage.setItem(GalleryCacheService.gridSizeKey(view), gs.toString());
    } catch (e) {
      this.reset();
      console.error(e);
    }
  }

  public getAutoComplete(
      text: string,
      type: SearchQueryTypes | null | undefined
  ): IAutoCompleteItem[] | null {
    if (!this.canUseMediaCache()) {
      return null;
    }
    const key = this.mediaKey(GalleryCacheService.AUTO_COMPLETE_PREFIX, JSON.stringify([text, type]));
    const tmp = localStorage.getItem(key);
    if (tmp != null) {
      const value: CacheItem<IAutoCompleteItem[]> = JSON.parse(tmp);
      if (
          value.timestamp <
          Date.now() - Config.Search.AutoComplete.cacheTimeout
      ) {
        localStorage.removeItem(key);
        return null;
      }
      return value.item;
    }
    return null;
  }

  public setAutoComplete(
      text: string,
      type: SearchQueryTypes | null | undefined,
      items: IAutoCompleteItem[]
  ): void {
    if (!this.canUseMediaCache()) {
      return;
    }
    const key = this.mediaKey(GalleryCacheService.AUTO_COMPLETE_PREFIX, JSON.stringify([text, type]));
    const tmp: CacheItem<IAutoCompleteItem[]> = {
      timestamp: Date.now(),
      item: items,
    };
    try {
      localStorage.setItem(key, JSON.stringify(tmp));
    } catch (e) {
      this.reset();
      console.error(e);
    }
  }

  public getSearch(query: SearchQueryDTO): PackedContentWrapperWithError | null {
    if (!this.canUseMediaCache()) {
      return null;
    }
    if (typeof query === 'string') {
      throw new Error('query expected to by object. Got:' + query);
    }
    const key = this.mediaKey(GalleryCacheService.SEARCH_PREFIX, JSON.stringify(query));
    return GalleryCacheService.loadCacheItem(key);
  }

  public setSearch(cw: PackedContentWrapperWithError): void {
    if (!this.canUseMediaCache()) {
      return;
    }
    const tmp: CacheItem<PackedContentWrapperWithError> = {
      timestamp: Date.now(),
      item: cw,
    };
    const key = this.mediaKey(GalleryCacheService.SEARCH_PREFIX, JSON.stringify(cw.searchResult!.searchQuery)); // setSearch() gets search results only
    this.storeContent(key, JSON.stringify(tmp));
  }

  public getDirectory(directoryName: string): PackedContentWrapperWithError | null {
    if (!this.canUseMediaCache()) {
      return null;
    }
    try {
      const value = localStorage.getItem(
          this.mediaKey(GalleryCacheService.CONTENT_PREFIX, Utils.concatUrls(directoryName))
      );
      if (value != null) {
        return JSON.parse(value);
      }
    } catch {
      // ignoring errors
    }
    return {} as PackedContentWrapperWithError;
  }

  public setDirectory(cw: PackedContentWrapperWithError): void {
    if (!this.canUseMediaCache()) {
      return;
    }

    const key = this.mediaKey(GalleryCacheService.CONTENT_PREFIX, Utils.concatUrls(cw.directory!.path, cw.directory!.name)); // setDirectory() gets directories only
    if (cw?.directory?.isPartial === true && localStorage.getItem(key)) {
      return;
    }

    this.storeContent(key, JSON.stringify(cw));
  }

  private storeContent(key: string, value: string): void {
    try {
      // try to fit it
      localStorage.setItem(key, value);
    } catch (e) {
      if (value.length > GalleryCacheService.BIG_CONTENT_LENGTH) {
        // the content itself is the problem (e.g. a flattened gallery), do not lose the rest of the cache for it
        localStorage.removeItem(key); // its old version
        return;
      }
      this.reset();
      console.error(e);
    }
  }

  /**
   * Update media state at cache too (Eg.: thumbnail rendered)
   * @param media: MediaBaseDTO
   */
  public mediaUpdated(media: MediaDTO): void {
    if (!this.canUseMediaCache()) {
      return;
    }

    try {
      const directoryKey = this.mediaKey(GalleryCacheService.CONTENT_PREFIX,
        Utils.concatUrls(media.directory.path, media.directory.name));
      const value = localStorage.getItem(directoryKey);
      if (value != null) {
        const directory: ParentDirectoryDTO = JSON.parse(value);
        directory?.media?.forEach((p) => {
          if (p.name === media.name) {
            // update data
            p.metadata = media.metadata;
            if (media.missingThumbnails) {
              p.missingThumbnails = media.missingThumbnails;
            } else {
              delete p.missingThumbnails;
            }

            // save changes
            localStorage.setItem(directoryKey, JSON.stringify(directory));
            return;
          }
        });
      }
    } catch (e) {
      this.reset();
      console.error(e);
    }
  }

  private reset(): void {
    try {
      const currentUserStr = localStorage.getItem('currentUser');
      localStorage.clear();
      if (currentUserStr !== null) {
        localStorage.setItem('currentUser', currentUserStr);
      }
      const version = this.versionService.version();
      if (version !== null) {
        localStorage.setItem(GalleryCacheService.VERSION, version);
      }
    } catch {
      // ignoring errors
    }
  }

  getThemeMode(): ThemeModes | null {
    const key = GalleryCacheService.THEME_MODE;
    const tmp = localStorage.getItem(key) as keyof typeof ThemeModes;
    if (tmp != null) {
      return ThemeModes[tmp];
    }
    return null;
  }


  setThemeMode(mode: ThemeModes): void {
    try {
      const key = GalleryCacheService.THEME_MODE;
      localStorage.setItem(key, ThemeModes[mode]);
    } catch (e) {
      this.reset();
      console.error(e);
    }
  }
}
