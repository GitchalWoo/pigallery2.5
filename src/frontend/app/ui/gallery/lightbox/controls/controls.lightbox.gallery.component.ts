import {Component, ElementRef, type OnDestroy, ChangeDetectionStrategy, computed, effect, input, linkedSignal, model, output, signal, untracked, viewChild, type WritableSignal} from '@angular/core';
import {MediaDTOUtils} from '../../../../../../common/entities/MediaDTO';
import {FullScreenService} from '../../fullscreen.service';
import {type LightboxItem} from '../lightbox.gallery.component';
import {interval, Subscription} from 'rxjs';
import {filter, skip} from 'rxjs/operators';
import {type PhotoDTO} from '../../../../../../common/entities/PhotoDTO';
import {GalleryLightboxMediaComponent} from '../media/media.lightbox.gallery.component';
import {Config} from '../../../../../../common/config/public/Config';
import {SearchQueryTypes, type TextSearch, TextSearchQueryMatchTypes,} from '../../../../../../common/entities/SearchQueryDTO';
import {AuthenticationService} from '../../../../model/network/authentication.service';
import {LightboxService} from '../lightbox.service';
import {Utils} from '../../../../../../common/Utils';
import {FileSizePipe} from '../../../../pipes/FileSizePipe';
import {DatePipe, Location} from '@angular/common';
import {LightBoxTitleTexts} from '../../../../../../common/config/public/ClientConfig';
import {NgIconComponent} from '@ng-icons/core';
import {BsDropdownDirective, BsDropdownMenuDirective, BsDropdownToggleDirective} from 'ngx-bootstrap/dropdown';
import {FormsModule} from '@angular/forms';
import {Router} from '@angular/router';
import {SearchQueryUtils} from '../../../../../../common/SearchQueryUtils';
import {LightboxGesturesDirective, type LightboxTap} from './lightbox-gestures.directive';
import {NotificationService} from '../../../../model/notification.service';

interface Drag {
  x: number;
  y: number;
}

@Component({
  selector: 'app-lightbox-controls',
  host: {
    '(window:keydown)': 'onKeyPress($event)',
    '(mousemove)': 'onMouseMove()'
  },
  styleUrls: ['./controls.lightbox.gallery.component.css', './inputrange.css'],
  templateUrl: './controls.lightbox.gallery.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    LightboxGesturesDirective,
    NgIconComponent,
    BsDropdownDirective,
    BsDropdownToggleDirective,
    BsDropdownMenuDirective,
    FormsModule
]
})
export class ControlsLightboxComponent implements OnDestroy {
  readonly MAX_ZOOM = 10;
  readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly gestures = viewChild(LightboxGesturesDirective);
  readonly closed = output();
  readonly toggleInfoPanel = output();
  readonly toggleFullScreen = output<boolean | void>();
  readonly nextPhoto = output();
  readonly previousPhoto = output();
  readonly navigation = input<{hasPrev: boolean; hasNext: boolean; prevLoops?: boolean; nextLoops?: boolean}>({hasPrev: true, hasNext: true});
  readonly activePhoto = input<LightboxItem | null>(null);
  readonly mediaElement = input.required<GalleryLightboxMediaComponent>();
  readonly photoFrameDim = input({width: 1, height: 1, aspect: 1});
  readonly slideShowRunning = input(false);
  // owned by the lightbox, which resets them when the photo changes
  readonly zoom = model(1);
  readonly drag = model<Drag>({x: 0, y: 0});
  public readonly facesEnabled = Config.Faces.enabled;
  public readonly prevTitle = $localize`key: left arrow`;
  public readonly jumpToLastTitle = $localize`Jump to the last photo (key: left arrow)`;
  public readonly nextTitle = $localize`key: right arrow`;
  public readonly restartTitle = $localize`Start over from the first photo (key: right arrow)`;
  public playBackDurations = [1, 2, 5, 10, 15, 20, 30, 60];
  // changed by timers and by gestures (a tap is reported after the double tap interval)
  public readonly controllersDimmed: WritableSignal<boolean>;
  public readonly facesShown = linkedSignal({source: this.activePhoto, computation: (): boolean => false});
  public SearchQueryTypes = SearchQueryTypes;
  public searchEnabled: boolean;

  readonly topLeftTitle = computed((): string | null => this.getText(this.lightboxService.topLeftTitle()));
  readonly topLeftSubtitle = computed((): string | null => this.getText(this.lightboxService.topLeftSubtitle()));
  readonly bottomLeftTitle = computed((): string | null => this.getText(this.lightboxService.bottomLeftTitle()));
  readonly bottomLeftSubtitle = computed((): string | null => this.getText(this.lightboxService.bottomLeftSubtitle()));
  // the size of the photo on the screen, without zoom
  readonly faceContainerDim = computed((): {width: number, height: number} => {
    const activePhoto = this.activePhoto();
    const frame = this.photoFrameDim();
    if (!activePhoto) {
      return {width: 0, height: 0};
    }
    const photoAspect = MediaDTOUtils.calcAspectRatio(activePhoto.gridMedia.media);
    if (photoAspect < frame.aspect) {
      return {width: frame.height * photoAspect, height: frame.height};
    }
    return {width: frame.width, height: frame.width / photoAspect};
  });
  // the slideshow timer runs while the slideshow is on and the photo is not zoomed
  private readonly slideshowTimerOn = computed((): boolean => this.slideShowRunning() && this.zoom() === 1);

  private ctx: CanvasRenderingContext2D | null = null;
  private visibilityTimer: number | null = null;
  private timerSub: Subscription | null = null;
  private prevDrag: Drag = {x: 0, y: 0};
  private prevZoom = 1;

  constructor(
    public lightboxService: LightboxService,
    public fullScreenService: FullScreenService,
    private authService: AuthenticationService,
    private fileSizePipe: FileSizePipe,
    private datePipe: DatePipe,
    private notification: NotificationService,
    private router: Router,
    private location: Location
  ) {
    this.controllersDimmed = signal(this.lightboxService.controllersDimmed());
    this.searchEnabled = this.authService.canSearch();
    const speed = this.lightboxService.slideshowSpeed();
    if (this.playBackDurations.indexOf(speed) === -1) {
      this.playBackDurations.push(speed);
      this.playBackDurations.sort((a, b) => a - b);
    }
    // a new photo starts without a pending tap
    effect((): void => {
      this.activePhoto();
      untracked((): void => this.gestures()?.resetTap());
    });
    effect((): void => {
      const on = this.slideshowTimerOn();
      untracked((): void => on ? this.runSlideShow() : this.stopSlideShow());
    });
  }

  setZoom(value: number | string): void {
    let zoom = Number(value);
    const activePhoto = this.activePhoto();
    if (!activePhoto || activePhoto.gridMedia.isVideo()) {
      return;
    }
    if (zoom < 1) {
      zoom = 1;
    }
    if (zoom > this.MAX_ZOOM) {
      zoom = this.MAX_ZOOM;
    }
    const prevZoom = this.zoom();
    if (prevZoom === zoom) {
      return;
    }
    this.facesShown.set(false);
    this.gestures()?.resetTap();
    const drag = this.drag();
    const scaled = {x: (drag.x / prevZoom) * zoom, y: (drag.y / prevZoom) * zoom};
    this.zoom.set(zoom);
    this.drag.set(this.fixDrag(scaled));
    this.prevDrag = this.fixDrag(scaled);
    this.showControls();
  }

  ngOnDestroy(): void {
    this.stopSlideShow();

    if (this.visibilityTimer != null) {
      clearTimeout(this.visibilityTimer);
      this.visibilityTimer = null;
    }
  }

  pan($event: { deltaY: number; deltaX: number; isFinal: boolean }): void {
    const activePhoto = this.activePhoto();
    if (!activePhoto || activePhoto.gridMedia.isVideo()) {
      return;
    }
    if (this.zoom() === 1) {
      return;
    }
    const drag = this.fixDrag({x: this.prevDrag.x + $event.deltaX, y: this.prevDrag.y + $event.deltaY});
    this.drag.set(drag);
    this.showControls();
    if ($event.isFinal) {
      this.prevDrag = drag;
    }
  }

  wheel($event: { deltaX: number, deltaY: number }): void {
    const activePhoto = this.activePhoto();
    if (!activePhoto) {
      return;
    }
    if ($event.deltaX < 0) {
      if (this.navigation().hasPrev) {
        this.previousPhoto.emit();
      }
    } else if ($event.deltaX > 0) {
      if (this.navigation().hasNext) {
        this.nextMediaManuallyTriggered();
      }
    }
    if (activePhoto.gridMedia.isVideo()) {
      return;
    }
    if ($event.deltaY < 0) {
      this.zoomIn();
    } else if ($event.deltaY > 0) {
      this.zoomOut();
    }
  }

  pinchstart(): void {
    this.prevZoom = this.zoom();
  }

  pinch($event: { scale: number }): void {
    const activePhoto = this.activePhoto();
    if (!activePhoto || activePhoto.gridMedia.isVideo()) {
      return;
    }
    this.showControls();
    this.setZoom(this.prevZoom * $event.scale);
  }

  pinchend($event: { scale: number }): void {
    const activePhoto = this.activePhoto();
    if (!activePhoto || activePhoto.gridMedia.isVideo()) {
      return;
    }
    this.showControls();
    this.setZoom(this.prevZoom * $event.scale);
    this.prevZoom = this.zoom();
  }

  tap(event: LightboxTap): void {
    const activePhoto = this.activePhoto();
    if (!activePhoto) {
      return;
    }
    if (activePhoto.gridMedia.isVideo()) {
      this.mediaElement().playPause();
      return;
    }
    if (event.tapCount === 1) {
      if (event.pointerType === 'touch') {
        const face = event.faceLink?.dataset['face'];
        if (this.searchEnabled && face !== undefined && (this.facesShown() || this.lightboxService.facesAlwaysOn())) {
          this.openFaceSearch(face);
        } else {
          this.showControls();
          this.facesShown.set(true);
        }
      }
      return;
    }

    this.showControls();
    this.setZoom(this.zoom() > 1 ? 1 : 5);
    this.prevZoom = this.zoom();
  }

  zoomIn(): void {
    this.showControls();
    this.setZoom(this.zoom() + this.zoom() / 10);
  }

  zoomOut(): void {
    this.showControls();
    this.setZoom(this.zoom() - this.zoom() / 10);
  }

  onKeyPress(event: KeyboardEvent): void {
    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
      event.target instanceof HTMLInputElement && event.target.type === 'range') {
      return;
    }
    switch (event.key) {
      case 'ArrowLeft':
        if (this.navigation().hasPrev) {
          this.previousPhoto.emit();
        }
        break;
      case 'ArrowRight':
        if (this.navigation().hasNext) {
          this.nextMediaManuallyTriggered();
        }
        break;
      case 'i':
      case 'I':
        this.toggleInfoPanel.emit();
        break;
      case 'f':
      case 'F':
        this.toggleFullScreen.emit();
        break;
      case '-':
        this.zoomOut();
        break;
      case '+':
        this.zoomIn();
        break;
      case 'c':
      case 'C':
        this.lightboxService.setCaptionAlwaysOn(!this.lightboxService.captionAlwaysOn());
        break;
      case 'a':
      case 'A':
        this.lightboxService.setFacesAlwaysOn(!this.lightboxService.facesAlwaysOn());
        break;
      case 'l':
      case 'L':
        this.lightboxService.setLoopVideos(!this.lightboxService.loopVideos());
        break;
      case 'd':
      case 'D':
        if (event.shiftKey) {
          void this.downloadOriginal();
        }
        break;
      case 'Escape': // escape
        this.closed.emit();
        break;
      case ' ': { // space
        const activePhoto = this.activePhoto();
        if (activePhoto && activePhoto.gridMedia.isVideo()) {
          this.mediaElement().playPause();
        }
        break;
      }
    }
  }

  /**
   * Downloads the original file. A file deleted from the disk stays in the DB until the next reindexing:
   * it is checked first, so the user gets a message instead of a failed download (#1311).
   */
  public async downloadOriginal(event?: Event): Promise<void> {
    event?.preventDefault();
    const gridMedia = this.activePhoto()?.gridMedia;
    if (!gridMedia || this.preventDownload) {
      return;
    }
    const url = gridMedia.getOriginalMediaPath();
    try {
      if ((await fetch(url, {method: 'HEAD'})).status === 404) {
        this.notification.warning($localize`This file is not available anymore.`);
        return;
      }
    } catch {
      // offline: the browser shows its own error for the download
    }
    const link = document.createElement('a');
    link.setAttribute('type', 'hidden');
    link.href = url;
    link.download = gridMedia.media.name;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  get preventDownload(): boolean {
    return this.authService.preventDownload;
  }

  public runSlideShow(): void {
    //timer already running, do not reset it.
    if (this.timerSub) {
      return;
    }
    this.stopSlideShow();
    this.drawSliderProgress(0);
    this.timerSub = interval(100)
      .pipe(filter((t) => {
        this.drawSliderProgress(t);
        return t % (this.lightboxService.slideshowSpeed() * 10) === 0; // ticks every 100 ms
      }))
      .pipe(skip(1)) // do not skip to next photo right away
      .subscribe(this.showNextMedia);
  }

  onMouseMove(): void {
    this.showControls();
  }

  public stopSlideShow(): void {
    if (this.timerSub != null) {
      this.timerSub.unsubscribe();
      this.timerSub = null;
    }
    this.ctx = null;
  }

  playClicked(): void {
    this.lightboxService.setPlayback(true);
  }

  pauseClicked(): void {
    this.lightboxService.setPlayback(false);
  }

  public closeLightbox(): void {
    this.gestures()?.resetTap();
    this.hideControls();
    this.closed.emit();
  }

  faceSearchHref(name: string): string {
    return this.location.prepareExternalUrl(this.router.serializeUrl(this.faceSearchUrl(name)));
  }

  onFaceClick(event: MouseEvent, name: string): void {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    if ((event as PointerEvent).pointerType !== 'touch') {
      this.openFaceSearch(name);
    }
  }

  private openFaceSearch(name: string): void {
    this.router.navigateByUrl(this.faceSearchUrl(name)).catch(console.error);
  }

  private faceSearchUrl(name: string) {
    const query = SearchQueryUtils.urlify({
      type: SearchQueryTypes.person,
      matchType: TextSearchQueryMatchTypes.exact_match,
      value: name,
    } as TextSearch);
    return this.router.createUrlTree(['/search', query]);
  }

  nextMediaManuallyTriggered(event?: MouseEvent): void {
    if (event) {
      event.stopPropagation();
    }
    this.resetSlideshowTimer();
    this.nextPhoto.emit();
  }

  getText(type: LightBoxTitleTexts[]): string | null {
    const activePhoto = this.activePhoto();
    if (!activePhoto?.gridMedia?.media) {
      return null;
    }
    const m = activePhoto.gridMedia.media as PhotoDTO;
    const retTexts = [];
    const getDir = () => {
      const p = Utils.concatUrls(
        m.directory.path,
        m.directory.name
      );
      if (p === '.') {
        return $localize`Home`;
      }
      if (p.length > 35) {
        return '...' + p.slice(-32);
      }
      return p;
    };
    for (const t of type) {
      switch (t) {
        case LightBoxTitleTexts.file:
          retTexts.push(Utils.concatUrls(
            m.directory.path,
            m.directory.name,
            m.name
          ));
          break;
        case LightBoxTitleTexts.resolution:
          retTexts.push(`${m.metadata.size.width}x${m.metadata.size.height}`);
          break;
        case LightBoxTitleTexts.size:
          retTexts.push(this.fileSizePipe.transform(m.metadata.fileSize));
          break;
        case LightBoxTitleTexts.title:
          retTexts.push(m.metadata.title);
          break;
        case LightBoxTitleTexts.caption:
          retTexts.push(m.metadata.caption);
          break;
        case LightBoxTitleTexts.keywords:
          retTexts.push(m.metadata.keywords?.join(', '));
          break;
        case LightBoxTitleTexts.persons:
          retTexts.push(m.metadata?.faces?.map(f => f.name)?.join(', '));
          break;
        case LightBoxTitleTexts.date: {
          const isThisYear = MediaDTOUtils.createdThisYear(m);
          retTexts.push(this.datePipe.transform(Utils.getTimeMS(m.metadata.creationDate, m.metadata.creationDateOffset, Config.Gallery.ignoreTimestampOffset), isThisYear ? 'MMMM d' : 'longDate', 'UTC'));
          break;
        }
        case LightBoxTitleTexts.location:
          if (!m.metadata?.positionData) {
            break;
          }
          retTexts.push([
            m.metadata.positionData.city,
            m.metadata.positionData.state,
            m.metadata.positionData.country
          ].filter(elm => elm).join(', ').trim()); //Filter removes empty elements, join concat the values separated by ', '
          break;
        case LightBoxTitleTexts.camera:
          retTexts.push(m.metadata.cameraData?.model);
          break;
        case LightBoxTitleTexts.lens:
          retTexts.push(m.metadata.cameraData?.lens);
          break;
        case LightBoxTitleTexts.iso:
          retTexts.push(m.metadata.cameraData?.ISO?.toString());
          break;
        case LightBoxTitleTexts.fstop:
          if ((m.metadata.cameraData?.fStop ?? 0) > 1) {
            retTexts.push(m.metadata.cameraData?.fStop?.toString());
            break;
          }
          retTexts.push('1/' + Math.round(1 / (m.metadata.cameraData?.fStop as number)));
          break;
        case LightBoxTitleTexts.focal_length:
          retTexts.push(m.metadata.cameraData?.focalLength?.toString());
          break;
        case LightBoxTitleTexts.directory:
          retTexts.push(getDir());
          break;
        case LightBoxTitleTexts.titleOrCaption:
          retTexts.push(m.metadata.title || m.metadata.caption);
          break;
        case LightBoxTitleTexts.titleOrDirectory:
          retTexts.push(m.metadata.title || getDir());
          break;
        case LightBoxTitleTexts.titleOrCaptionOrDirectory:
          retTexts.push(m.metadata.title || m.metadata.caption || getDir());
          break;
      }
    }
    return retTexts.map(s => s?.trim()).filter(Boolean).join(' - ');
  }

  private showNextMedia = () => {
    if (!this.navigation().hasNext) {
      this.pauseClicked();
      return;
    }
    const mediaElement = this.mediaElement();
    if (!mediaElement.isRenderedMediaLoaded() ||
      !mediaElement.isNextMediaLoaded()) {
      return;
    }
    // do not skip video if its playing
    const activePhoto = this.activePhoto();
    if (activePhoto && activePhoto.gridMedia.isVideo() && !mediaElement.Paused) {
      return;
    }
    this.nextPhoto.emit();
  };

  private drawSliderProgress(t: number) {
    let p = 0;

    // Video is a special snowflake. It won't go to next media if a video is playing
    const activePhoto = this.activePhoto();
    if (!(activePhoto && activePhoto.gridMedia.isVideo() && !this.mediaElement().Paused)) {
      const speed = this.lightboxService.slideshowSpeed();
      p = (t % (speed * 10)) / speed / 10;  // ticks every 100 ms
    }
    const canvas = this.canvas()?.nativeElement;
    if (!canvas) {
      return;
    }
    if (!this.ctx) {
      this.ctx = canvas.getContext('2d');
    }
    if (!this.ctx) {
      return;
    }

    this.ctx.lineWidth = 5;
    this.ctx.strokeStyle = 'white';
    this.ctx.lineCap = 'round';
    this.ctx.clearRect(0, 0, canvas.width, canvas.height);
    this.ctx.beginPath();
    this.ctx.arc(canvas.width / 2, canvas.height / 2, canvas.width / 2 - this.ctx.lineWidth, 0, p * 2 * Math.PI);

    this.ctx.stroke();
  }

  private resetSlideshowTimer(): void {
    if (this.timerSub) {
      this.stopSlideShow();
      this.runSlideShow();
    }
  }

  /**
   * Keeps the zoomed photo covering the frame: the drag can not move its edge inside the frame.
   */
  private fixDrag(drag: Drag): Drag {
    const zoom = this.zoom();
    if (zoom === 1) {
      return {x: 0, y: 0};
    }
    const activePhoto = this.activePhoto();
    if (!activePhoto) {
      return drag;
    }
    let {x, y} = drag;
    const frame = this.photoFrameDim();
    const photoAspect = MediaDTOUtils.calcAspectRatio(activePhoto.gridMedia.media);
    const widthFilled = photoAspect > frame.aspect;
    const size = {
      width: (widthFilled ? frame.width : frame.height * photoAspect) * zoom,
      height: (widthFilled ? frame.width / photoAspect : frame.height) * zoom,
    };

    const widthDrag = Math.abs(frame.width - size.width) / 2;
    const heightDrag = Math.abs(frame.height - size.height) / 2;

    if (frame.width > size.width) {
      x = 0;
    }
    if (frame.height > size.height) {
      y = 0;
    }
    x = Math.min(Math.max(x, -widthDrag), widthDrag);
    y = Math.min(Math.max(y, -heightDrag), heightDrag);
    return {x, y};
  }

  private showControls(): void {
    this.controllersDimmed.set(false);
    if (this.visibilityTimer != null) {
      clearTimeout(this.visibilityTimer);
    }
    this.visibilityTimer = window.setTimeout(this.hideControls, 2000);
  }

  private hideControls = () => {
    this.controllersDimmed.set(true);
    this.facesShown.set(false);
  };

}
