import {computed, DestroyRef, inject, Injectable, Injector, signal} from '@angular/core';
import {takeUntilDestroyed, toObservable} from '@angular/core/rxjs-interop';
import {Router} from '@angular/router';
import {NetworkService} from '../../model/network/network.service';
import {ContentWrapperUtils, type ContentWrapperWithError, type PackedContentWrapperWithError} from '../../../../common/entities/ContentWrapper';
import {type SubDirectoryDTO,} from '../../../../common/entities/DirectoryDTO';
import {type ResponseSharingDTO} from '../../../../common/entities/SharingDTO';
import {GalleryCacheService} from './cache.gallery.service';
import {EMPTY, from, Subject, timer} from 'rxjs';
import {Config} from '../../../../common/config/public/Config';
import {ShareService} from './share.service';
import {QueryParams} from '../../../../common/QueryParams';
import {ErrorCodes, getErrorCode, errorMessage} from '../../../../common/entities/Error';
import {filter, startWith, switchMap} from 'rxjs/operators';
import {type MediaDTO} from '../../../../common/entities/MediaDTO';
import {type FileDTO} from '../../../../common/entities/FileDTO';
import {GalleryService} from './gallery.service';
import {type SearchQueryDTO} from '../../../../common/entities/SearchQueryDTO';
import {SearchQueryUtils} from '../../../../common/SearchQueryUtils';
import {NotificationService} from '../../model/notification.service';

@Injectable()
export class ContentLoaderService {
  // setContent() decides what is new content: each set is a change, also of the same object (e.g. another account)
  private readonly contentState = signal<ContentWrapperWithError>({} as ContentWrapperWithError, {equal: () => false});
  public readonly content = this.contentState.asReadonly();
  public readonly originalContent = computed((): DirectoryContent | null | undefined => {
    const c = this.content();
    return c?.directory ? c.directory : c?.searchResult;
  });
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private contentGeneration: number | null = null;
  private ongoingContentRequest: symbol | null = null;
  private fallbackNavigation: string | null = null;
  private lastContentRequest: { type: 'directory' | 'search', value: string } | null = null;
  private pollingTimerRestart = new Subject<void>();

  constructor(
    private networkService: NetworkService,
    private galleryCacheService: GalleryCacheService,
    private shareService: ShareService,
    private galleryService: GalleryService,
    private router: Router,
    private notificationService: NotificationService
  ) {
    this.setupAutoUpdate();
  }

  setupAutoUpdate() {
    // polling is time based, so it stays a stream
    toObservable(this.galleryService.autoPollIntervalS, {injector: this.injector}).pipe(
      switchMap(interval => {
        if (!interval) {
          return EMPTY; // stop polling
        }

        // Start polling or restart when pollingTimerRestart emits
        return this.pollingTimerRestart.pipe(
          startWith(void 0),
          switchMap(() =>
            timer(
              interval * 1000,
              interval * 1000
            ).pipe(
              filter(() => this.ongoingContentRequest === null),
              switchMap(_i => from(this.reloadCurrentContent()))
            )
          )
        );
      })
    ).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      error: err => console.error(err)
    });
  }

  setContent(content: ContentWrapperWithError, generation = this.galleryCacheService.getMediaCacheGeneration()): void {
    const previous = this.content();
    if (this.contentGeneration === generation && previous?.error === content?.error &&
        JSON.stringify(previous?.directory?.availableParents) === JSON.stringify(content?.directory?.availableParents) &&
        ContentWrapperUtils.equals(previous, content)) {
      return;
    }
    this.contentGeneration = generation;
    this.contentState.set(content);
  }

  public get isCurrentAccountContent(): boolean {
    return this.contentGeneration === this.galleryCacheService.getMediaCacheGeneration();
  }

  public async loadDirectory(directoryName: string, forceReload = false): Promise<void> {
    const generation = this.galleryCacheService.getMediaCacheGeneration();
    const request = Symbol();
    const cachedCw = this.galleryCacheService.getDirectory(directoryName);
    const alreadyShown = this.content();
    const shown = forceReload && this.contentGeneration === generation && this.lastContentRequest?.type === 'directory' &&
      this.lastContentRequest.value === directoryName && alreadyShown?.directory && !alreadyShown.error
      ? alreadyShown : ContentWrapperUtils.unpack(cachedCw);
    this.ongoingContentRequest = request;
    this.lastContentRequest = {type: 'directory', value: directoryName};
    this.setContent(shown, generation);

    // prepare server request
    const params: Record<string, unknown> = {};
    if (Config.Sharing.enabled === true) {
      if (this.shareService.isSharing()) {
        params[QueryParams.gallery.sharingKey_query] =
          this.shareService.getSharingKey();
      }
    }
    let cw: PackedContentWrapperWithError;

    try {
      if (
        !forceReload &&
        cachedCw?.directory &&
        typeof cachedCw.directory.contentAvailable === 'boolean' &&
        cachedCw?.directory.lastModified &&
        cachedCw?.directory.lastScanned &&
        !cachedCw?.directory.isPartial
      ) {
        params[QueryParams.gallery.knownLastModified] =
          cachedCw?.directory.lastModified;
        params[QueryParams.gallery.knownLastScanned] =
          cachedCw?.directory.lastScanned;
      }

      cw = await this.networkService.getJson<PackedContentWrapperWithError>(
        '/gallery/content/' + encodeURIComponent(directoryName),
        params
      );
    } catch (e) {
      if (!this.finishRequest(request, generation)) {
        return;
      }
      if (getErrorCode(e) === ErrorCodes.DIRECTORY_NOT_FOUND) {
        await this.onDirectoryNotFound(directoryName, generation);
      } else if (!shown?.directory || shown.directory.isPartial) {
        this.setError($localize`Could not load this folder.`);
      }
      return;
    }
    if (!this.finishRequest(request, generation)) {
      return;
    }
    this.fallbackNavigation = null;

    if (cw?.notModified) {
      return;
    }

    if (cw?.directory) {
      this.galleryCacheService.setDirectory(cw); // save it before adding references
      this.setContent(ContentWrapperUtils.unpack(cw), generation);
    } else if (!shown?.directory || shown.directory.isPartial) {
      this.setError($localize`Could not load this folder.`);
    }
  }

  private finishRequest(request: symbol, generation: number): boolean {
    if (this.ongoingContentRequest !== request) {
      return false;
    }
    this.ongoingContentRequest = null;
    this.pollingTimerRestart.next();
    return generation === this.galleryCacheService.getMediaCacheGeneration();
  }

  /**
   * The sharing loads in parallel with the folder content, so the folder's 404 can arrive first.
   */
  private async loadedSharing(key: string): Promise<ResponseSharingDTO | null> {
    const sharing = this.shareService.sharing();
    if (sharing?.sharingKey === key) {
      return sharing;
    }
    try {
      return await this.shareService.getCurrentSharing();
    } catch {
      return null;
    }
  }

  private async onDirectoryNotFound(directoryName: string, generation: number): Promise<void> {
    const failedRequest = this.lastContentRequest;
    const key = this.shareService.getSharingKey();
    const route = key
      ? this.shareService.getDefaultRoute(await this.loadedSharing(key))
      : ['/gallery', ''];
    if (this.lastContentRequest !== failedRequest || generation !== this.galleryCacheService.getMediaCacheGeneration()) {
      return; // another folder was opened while the sharing loaded
    }
    const normalize = SearchQueryUtils.normalizeDirectoryPath;
    const target = route && JSON.stringify([key, ...route]);
    if (target && target !== this.fallbackNavigation &&
        (route[0] !== '/gallery' || normalize(route[1]) !== normalize(directoryName))) {
      this.fallbackNavigation = target;
      this.setContent(ContentWrapperUtils.build());
      const queryParams = key ? {[QueryParams.gallery.sharingKey_query]: key} : {};
      this.notificationService.warning($localize`Folder not found.`);
      if (await this.router.navigate(route, {queryParams, replaceUrl: true})) {
        return;
      }
      if (this.lastContentRequest !== failedRequest || generation !== this.galleryCacheService.getMediaCacheGeneration()) {
        return;
      }
    }
    this.fallbackNavigation = null;
    this.lastContentRequest = null;
    this.setError($localize`Directory not found`);
  }

  public async search(query: SearchQueryDTO, forceReload = false): Promise<void> {
    this.fallbackNavigation = null;
    const queryStr = JSON.stringify(query);
    const generation = this.galleryCacheService.getMediaCacheGeneration();
    const request = Symbol();
    const shown = forceReload && this.contentGeneration === generation && this.lastContentRequest?.type === 'search' &&
      this.lastContentRequest.value === queryStr && this.content()?.searchResult && !this.content().error;
    this.ongoingContentRequest = request;
    this.lastContentRequest = {type: 'search', value: queryStr};

    if (!shown) {
      this.setContent(ContentWrapperUtils.build(), generation);
    }

    let cw = this.galleryCacheService.getSearch(query);
    const fetch = forceReload || !cw?.searchResult;
    if (fetch) {
      try {
        const key = this.shareService.getSharingKey();
        const params = key ? {[QueryParams.gallery.sharingKey_query]: key} : undefined;
        cw = await this.networkService.getJson<PackedContentWrapperWithError>('/search/' + encodeURIComponent(queryStr), params);
      } catch (e) {
        if (this.finishRequest(request, generation) && !shown) {
          const code = getErrorCode(e);
          if (code === ErrorCodes.LocationLookUp_ERROR) {
            this.setError($localize`Cannot find location` + ': ' + errorMessage(e));
          } else if (code === ErrorCodes.SEARCH_QUERY_TOO_LARGE) {
            this.setError($localize`This search is too large for the database. Use fewer items or a lower minimum in its "some of" parts.`);
          } else {
            this.setError($localize`Could not load search results.`);
          }
        }
        return;
      }
    }

    if (!this.finishRequest(request, generation)) {
      return;
    }
    if (cw?.searchResult) {
      if (fetch) {
        this.galleryCacheService.setSearch(cw);
      }
      this.setContent(ContentWrapperUtils.unpack(cw), generation);
    } else if (!shown) {
      this.setError($localize`Could not load search results.`);
    }
  }

  public showBrokenSearchLink(): void {
    this.ongoingContentRequest = null;
    this.lastContentRequest = null;
    this.fallbackNavigation = null;
    this.setError($localize`This search link is broken.`);
  }

  public get canRetry(): boolean {
    return !!this.content()?.error && this.lastContentRequest !== null;
  }

  private setError(error: string): void {
    this.setContent({directory: null, searchResult: null, error});
  }

  isSearchResult(): boolean {
    return !!this.content().searchResult;
  }

  public async reloadCurrentContent(): Promise<void> {
    if (!this.lastContentRequest) {
      return;
    }

    if (this.lastContentRequest.type === 'directory') {
      await this.loadDirectory(this.lastContentRequest.value, true);
    } else if (this.lastContentRequest.type === 'search') {
      await this.search(JSON.parse(this.lastContentRequest.value), true);
    }
  }

}


export interface DirectoryContent {
  directories: SubDirectoryDTO[];
  media: MediaDTO[];
  metaFile: FileDTO[];
}
