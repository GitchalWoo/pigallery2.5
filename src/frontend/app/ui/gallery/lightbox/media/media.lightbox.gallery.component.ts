import {Component, ElementRef, type OnChanges, type OnDestroy, ChangeDetectionStrategy, computed, input, output, signal, viewChild} from '@angular/core';
import {GridMedia} from '../../grid/GridMedia';
import {MediaDTOUtils} from '../../../../../../common/entities/MediaDTO';
import {SupportedFormats} from '../../../../../../common/SupportedFormats';
import {Config} from '../../../../../../common/config/public/Config';
import {LightboxService} from '../lightbox.service';
import {LoadingBarService} from '../../../../model/loading-bar.service';


interface PhotoRequest {
  id: number;
  type: 'base' | 'upgrade';
  src: string;
  doneLoading: () => void;
  completed: boolean;
}

@Component({
  selector: 'app-gallery-lightbox-media',
  styleUrls: ['./media.lightbox.gallery.component.css'],
  templateUrl: './media.lightbox.gallery.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: []
})
export class GalleryLightboxMediaComponent implements OnChanges, OnDestroy {
  readonly gridMedia = input<GridMedia | null>(null);
  readonly nextGridMedia = input<GridMedia | null>(null);
  readonly loadMedia = input(false); // prevents loading media
  readonly windowAspect = input(1);
  readonly zoom = input(1);
  readonly drag = input({x: 0, y: 0});
  readonly preventDownload = input(false);
  readonly videoSourceError = output();

  readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');
  readonly liveVideo = viewChild<ElementRef<HTMLVideoElement>>('liveVideo');
  readonly imageElement = viewChild<ElementRef<HTMLImageElement>>('image');

  prevGirdPhoto: GridMedia | null = null;

  readonly imageSize = computed((): {width: string | null, height: string | null} => {
    const gridMedia = this.gridMedia();
    if (gridMedia && MediaDTOUtils.calcAspectRatio(gridMedia.media) < this.windowAspect()) {
      return {width: null, height: '100'};
    }
    return {width: '100', height: null};
  });
  // Angular does not sanitize style bindings, so the transform needs no bypassSecurityTrustStyle
  readonly imageTransform = computed((): string => {
    const zoom = this.zoom();
    const drag = this.drag();
    return 'scale(' + zoom + ') translate(calc(' + -50 / zoom + '% + ' + drag.x / zoom + 'px), calc(' +
      -50 / zoom + '% + ' + drag.y / zoom + 'px))';
  });
  readonly altText = computed((): string => this.gridMedia()?.media?.name ?? '');
  // do not skip to the next photo if not both are loaded (or resulted in an error)
  public imageLoadFinished = {
    this: false,
    next: false
  };
  // The state below changes after an image loads or decodes (outside of change detection): signals refresh the view.
  readonly thumbnailSrc = signal<string | null>(null);
  readonly liveVideoSrc = signal<string | null>(null);
  readonly liveVideoPlaying = signal(false);
  liveVideoClickLocked = false;
  private liveVideoTouchActive = false;
  readonly photo = signal<{src: string | null, isBestFit: boolean | null}>({src: null, isBestFit: null});
  public transcodeNeedVideos = SupportedFormats.TranscodeNeed.Videos;
  private nextImage = new Image();

  private upgradeImage: HTMLImageElement | null = null;
  // if media not loaded, show thumbnail
  readonly mediaLoaded = signal(false);
  readonly highResError = signal(false);
  // the video element's state, from its events
  private readonly videoProgress = signal(0);
  // counters, increased by the video's play/pause and volumechange events
  private readonly videoPlayChanged = signal(0);
  private readonly videoVolumeChanged = signal(0);
  private isDestroyed = false;
  private currentRequestId = 0;
  private baseRequest: PhotoRequest | null = null;
  private upgradeRequest: PhotoRequest | null = null;

  private get activeRequest(): PhotoRequest | null {
    return this.upgradeRequest ?? this.baseRequest;
  }

  constructor(public elementRef: ElementRef,
              public lightboxService: LightboxService,
              private loadingBarService: LoadingBarService) {
  }

  public get VideoProgress(): number {
    return this.videoProgress();
  }

  public set VideoProgress(value: number) {
    const video = this.video()?.nativeElement;
    if (!video || value === null || typeof value === 'undefined') {
      return;
    }
    video.currentTime = video.duration * (value / 100);
    if (video.paused) {
      video.play().catch(console.error);
    }
  }

  // The getters read the element; the signals (set by its events) tell the views when to read them again.
  public get VideoVolume(): number {
    this.videoVolumeChanged();
    return this.video()?.nativeElement.volume ?? 1;
  }

  public set VideoVolume(value: number) {
    const video = this.video()?.nativeElement;
    if (!video) {
      return;
    }
    video.muted = false;
    video.volume = value;
  }

  public get Muted(): boolean {
    this.videoVolumeChanged();
    return this.video()?.nativeElement.muted ?? false;
  }

  public get Paused(): boolean {
    this.videoPlayChanged();
    return this.video()?.nativeElement.paused ?? true;
  }

  private get ThumbnailUrl(): string | null {
    const gridMedia = this.gridMedia();
    if (!gridMedia) {
      return null;
    }
    if (gridMedia.isThumbnailAvailable() === true) {
      return gridMedia.getThumbnailPath();
    }

    if (gridMedia.isReplacementThumbnailAvailable() === true) {
      return gridMedia.getReplacementThumbnailPath();
    }
    return null;
  }

  public isRenderedMediaLoaded(): boolean {
    const gridMedia = this.gridMedia();
    if (!gridMedia) {
      return false;
    }
    if (gridMedia.isVideo()) {
      const video = this.video();
      return !!video && video.nativeElement.readyState >= 3; // HAVE_FUTURE_DATA
    }
    if (gridMedia.isPhoto()) {
      return this.imageLoadFinished.this || !!this.imageElement()?.nativeElement.complete;
    }
    return false;
  }

  public isNextMediaLoaded(): boolean {
    const nextGridMedia = this.nextGridMedia();
    if (!nextGridMedia || !nextGridMedia.isPhoto()) {
      return true;
    }
    return this.imageLoadFinished.next || this.nextImage.complete;
  }

  ngOnChanges(): void {
    const gridMedia = this.gridMedia();
    // media changed
    const mediaChanged = !this.prevGirdPhoto || !gridMedia ||
      !MediaDTOUtils.equals(this.prevGirdPhoto.media, gridMedia.media);
    if (mediaChanged) {
      this.cancelActiveRequest();
      this.highResError.set(false);
      this.prevGirdPhoto = gridMedia;
      this.thumbnailSrc.set(null);
      this.liveVideoSrc.set(null);
      this.liveVideoClickLocked = false;
      this.photo.set({src: null, isBestFit: this.photo().isBestFit});
      if (this.nextImage.src) {
        this.nextImage.onload = null;
        this.nextImage.onerror = null;
        try {
          this.nextImage.removeAttribute('src');
        } catch {
          this.nextImage.src = '';
        }
      }
      this.mediaLoaded.set(false);
      this.imageLoadFinished = {
        this: false,
        next: false
      };
    } else {
      this.prevGirdPhoto = gridMedia;
    }
    if (
      this.thumbnailSrc() == null &&
      gridMedia &&
      this.ThumbnailUrl !== null
    ) {
      this.thumbnailSrc.set(this.ThumbnailUrl);
    }

    if (
      this.liveVideoSrc() == null &&
      gridMedia &&
      gridMedia.isLivePhoto()
    ) {
      this.liveVideoSrc.set(gridMedia.getLiveVideoPath());
    }

    this.loadPhoto();
  }

  ngOnDestroy(): void {
    this.isDestroyed = true;
    this.cancelActiveRequest();
    if (this.nextImage) {
      this.nextImage.onload = null;
      this.nextImage.onerror = null;
      try {
        this.nextImage.removeAttribute('src');
      } catch {
        this.nextImage.src = '';
      }
    }
  }

  public cancelUpgradeRequest(): void {
    if (this.upgradeRequest && !this.upgradeRequest.completed) {
      this.upgradeRequest.completed = true;
      this.upgradeRequest.doneLoading();
    }
    this.upgradeRequest = null;
    if (this.upgradeImage) {
      this.upgradeImage.onload = null;
      this.upgradeImage.onerror = null;
      try {
        this.upgradeImage.src = '';
      } catch {
        // ignore
      }
      this.upgradeImage = null;
    }
  }

  public cancelActiveRequest(): void {
    if (this.baseRequest && !this.baseRequest.completed) {
      this.baseRequest.completed = true;
      this.baseRequest.doneLoading();
    }
    this.baseRequest = null;
    this.cancelUpgradeRequest();
  }

  public mute(): void {
    const video = this.video()?.nativeElement;
    if (!video) {
      return;
    }

    video.muted = !video.muted;
  }

  public playPause(): void {
    const video = this.video()?.nativeElement;
    if (!video) {
      return;
    }
    if (video.paused) {
      video.play().catch(console.error);
    } else {
      video.pause();
    }
  }

  public startLiveVideo(): void {
    const liveVideo = this.liveVideo()?.nativeElement;
    if (!liveVideo || this.liveVideoClickLocked) {
      return;
    }
    this.liveVideoPlaying.set(true);
    liveVideo.currentTime = 0;
    liveVideo.play().catch(console.error);
  }

  public startLiveVideoTouch(): void {
    this.liveVideoTouchActive = true;
    this.startLiveVideo();
  }

  public stopLiveVideo(): void {
    const liveVideo = this.liveVideo()?.nativeElement;
    if (!liveVideo || this.liveVideoClickLocked) {
      return;
    }
    this.liveVideoPlaying.set(false);
    liveVideo.pause();
  }

  public toggleLiveVideo(): void {
    // Suppress the synthetic click fired after a touch sequence
    if (this.liveVideoTouchActive) {
      this.liveVideoTouchActive = false;
      return;
    }
    const liveVideo = this.liveVideo()?.nativeElement;
    if (!liveVideo) {
      return;
    }
    if (this.liveVideoClickLocked) {
      this.liveVideoClickLocked = false;
      this.liveVideoPlaying.set(false);
      liveVideo.pause();
    } else {
      this.liveVideoClickLocked = true;
      this.liveVideoPlaying.set(true);
      liveVideo.currentTime = 0;
      liveVideo.play().catch(console.error);
    }
  }

  public onVideoLoadStart(): void {
    this.imageLoadFinished.this = true;
  }

  public onVideoError(): void {
    this.imageLoadFinished.this = true;
    console.error('Error: cannot load video for lightbox');
  }

  public onLiveVideoError(): void {
    this.liveVideoPlaying.set(false);
    console.error('Error: cannot load live video for lightbox');
  }

  public onImageError(): void {
    const req = this.baseRequest;
    if (!req || req.completed) {
      return;
    }
    this.finishBasePhotoLoadError(req.id);
  }

  public onImageLoad(): void {
    const req = this.baseRequest;
    const img = this.imageElement()?.nativeElement;

    if (!req || req.completed) {
      return;
    }
    const requestId = req.id;
    if (img && typeof img.decode === 'function') {
      img.decode().then(() => {
        if (this.isDestroyed || !this.baseRequest || this.baseRequest.id !== requestId || this.baseRequest.completed) {
          return;
        }
        this.finishBasePhotoLoadSuccess(requestId);
      }).catch(() => {
        if (this.isDestroyed || !this.baseRequest || this.baseRequest.id !== requestId || this.baseRequest.completed) {
          return;
        }
        if (img.complete && img.naturalWidth > 0) {
          this.finishBasePhotoLoadSuccess(requestId);
        } else {
          this.finishBasePhotoLoadError(requestId);
        }
      });
    } else {
      if (this.isDestroyed || !this.baseRequest || this.baseRequest.id !== requestId || this.baseRequest.completed) {
        return;
      }
      this.finishBasePhotoLoadSuccess(requestId);
    }
  }

  public onUpgradeImageLoad(requestId?: number): void {
    const req = this.upgradeRequest;
    if (!req || req.completed) {
      return;
    }
    const targetId = requestId ?? req.id;
    if (req.id !== targetId) {
      return;
    }
    const upgradeImg = this.upgradeImage;
    const promote = () => {
      if (this.isDestroyed || !this.upgradeRequest || this.upgradeRequest.id !== targetId || this.upgradeRequest.completed) {
        return;
      }
      this.photo.set({src: req.src, isBestFit: false});
      this.highResError.set(false);
      if (!this.mediaLoaded()) {
        this.mediaLoaded.set(true);
        this.imageLoadFinished.this = true;
        this.loadNextPhoto();
      }
      if (this.baseRequest && !this.baseRequest.completed) {
        this.baseRequest.completed = true;
        this.baseRequest.doneLoading();
      }
      this.baseRequest = null;
      this.upgradeRequest.completed = true;
      this.upgradeRequest.doneLoading();
      this.upgradeRequest = null;
      this.upgradeImage = null;
    };

    if (upgradeImg && typeof upgradeImg.decode === 'function') {
      upgradeImg.decode().then(promote).catch(() => {
        if (this.isDestroyed || !this.upgradeRequest || this.upgradeRequest.id !== targetId || this.upgradeRequest.completed) {
          return;
        }
        if (upgradeImg.naturalWidth > 0) {
          promote();
        } else {
          this.onUpgradeImageError(targetId);
        }
      });
    } else {
      promote();
    }
  }

  public onUpgradeImageError(requestId?: number): void {
    const req = this.upgradeRequest;
    if (!req || req.completed) {
      return;
    }
    const targetId = requestId ?? req.id;
    if (req.id !== targetId) {
      return;
    }
    this.highResError.set(true);
    req.completed = true;
    req.doneLoading();
    this.upgradeRequest = null;
    this.upgradeImage = null;
  }

  private finishBasePhotoLoadSuccess(requestId: number): void {
    if (!this.baseRequest || this.baseRequest.id !== requestId || this.baseRequest.completed) {
      return;
    }
    this.mediaLoaded.set(true);
    this.imageLoadFinished.this = true;
    this.baseRequest.completed = true;
    this.baseRequest.doneLoading();
    this.baseRequest = null;
    this.loadNextPhoto();
  }

  private finishBasePhotoLoadError(requestId: number): void {
    if (!this.baseRequest || this.baseRequest.id !== requestId || this.baseRequest.completed) {
      return;
    }
    this.imageLoadFinished.this = true;
    console.error(
      'Error: cannot load media for lightbox url: ' +
      this.baseRequest.src
    );
    this.baseRequest.completed = true;
    this.baseRequest.doneLoading();
    this.baseRequest = null;
    this.loadNextPhoto();
  }

  public showThumbnail(): boolean {
    const gridMedia = this.gridMedia();
    return (
      !!gridMedia &&
      !this.mediaLoaded() &&
      this.thumbnailSrc() !== null &&
      (gridMedia.isThumbnailAvailable() ||
        gridMedia.isReplacementThumbnailAvailable())
    );
  }

  onSourceError(): void {
    this.mediaLoaded.set(false);
    this.videoSourceError.emit();
  }

  public onVideoProgress(): void {
    const video = this.video()?.nativeElement;
    if (!video) {
      return;
    }
    this.videoProgress.set((100 / video.duration) * video.currentTime);
  }

  public onVideoPlayChange(): void {
    this.videoPlayChanged.update(n => n + 1);
  }

  public onVideoVolumeChange(): void {
    this.videoVolumeChanged.update(n => n + 1);
  }

  /**
   * Loads next photo to faster show it on navigation.
   * Called after the current photo is loaded
   * @private
   */
  private loadNextPhoto(): void {
    const nextGridMedia = this.nextGridMedia();
    if (!nextGridMedia || !this.loadMedia()) {
      return;
    }
    // Videos do not support preloading
    if (!nextGridMedia.isPhoto()) {
      this.imageLoadFinished.next = true;
      return;
    }
    this.nextImage.src = nextGridMedia.getBestSizedMediaPath(window.innerWidth, window.innerHeight);

    this.nextImage.onload = () => this.imageLoadFinished.next = true;
    this.nextImage.onerror = () => {
      console.error('Cant preload:' + this.nextImage.src);
      this.imageLoadFinished.next = true;
    };

    if (this.nextImage.complete) {
      this.imageLoadFinished.next = true;
    }
  }

  /**
   * Checks if the available preview size is adequate for lightbox display.
   * Returns false if the preview would be significantly smaller than the lightbox area.
   */
  private isPreviewAdequateForLightbox(): boolean {
    const gridMedia = this.gridMedia();
    if (!Config.Gallery.Lightbox.loadFullImageIfPreviewTooSmall || !gridMedia) {
      return true;
    }

    const selectedSize = gridMedia.getMediaSize(window.innerWidth, window.innerHeight);
    const minDisplaySize = Math.min(window.innerWidth, window.innerHeight);

    // If the selected preview size is less than 50% of the minimum display dimension,
    // consider it inadequate for lightbox display (e.g., 240px on a 1080p screen)
    return selectedSize >= minDisplaySize * 0.5;
  }

  private loadPhoto(): void {
    const gridMedia = this.gridMedia();
    if (!gridMedia || !this.loadMedia() || !gridMedia.isPhoto()) {
      return;
    }
    const preventDownload = this.preventDownload();
    const wantOriginal = !preventDownload && this.zoom() > 1 && Config.Gallery.Lightbox.loadFullImageOnZoom !== false;

    if (this.photo().src == null) {
      let targetSrc: string;
      let isBestFit: boolean;

      if (preventDownload || (!wantOriginal && this.isPreviewAdequateForLightbox())) {
        targetSrc = gridMedia.getBestSizedMediaPath(window.innerWidth, window.innerHeight);
        isBestFit = true;
      } else {
        targetSrc = gridMedia.getOriginalMediaPath();
        isBestFit = false;
      }

      this.cancelActiveRequest();
      const requestId = ++this.currentRequestId;
      const doneLoading = this.loadingBarService.begin();
      this.baseRequest = {
        id: requestId,
        type: 'base',
        src: targetSrc,
        doneLoading,
        completed: false
      };
      this.photo.set({src: targetSrc, isBestFit});
      this.highResError.set(false);
    } else if (wantOriginal && this.photo().isBestFit === true) {
      const originalSrc = gridMedia.getOriginalMediaPath();
      if (this.upgradeRequest?.src === originalSrc) {
        return;
      }

      this.cancelUpgradeRequest();
      const requestId = ++this.currentRequestId;
      const doneLoading = this.loadingBarService.begin();
      this.upgradeRequest = {
        id: requestId,
        type: 'upgrade',
        src: originalSrc,
        doneLoading,
        completed: false
      };
      this.highResError.set(false);

      this.upgradeImage = new Image();
      this.upgradeImage.src = originalSrc;
      this.upgradeImage.onload = () => this.onUpgradeImageLoad(requestId);
      this.upgradeImage.onerror = () => this.onUpgradeImageError(requestId);
      if (this.upgradeImage.complete) {
        this.onUpgradeImageLoad(requestId);
      }
    }
  }
}
