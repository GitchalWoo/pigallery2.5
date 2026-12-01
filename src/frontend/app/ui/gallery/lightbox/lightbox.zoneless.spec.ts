import {signal} from '@angular/core';
import {type ComponentFixture, TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {APP_BASE_HREF, DatePipe} from '@angular/common';
import {provideIcons} from '@ng-icons/core';
import {
  ionChevronBackOutline,
  ionChevronForwardOutline,
  ionCloseOutline,
  ionExpandOutline,
  ionInformationOutline,
  ionMenuOutline,
  ionPauseOutline,
  ionPlayOutline,
} from '@ng-icons/ionicons';

import {provideZonelessTesting} from '../../../../testing/zoneless';
import {ControlsLightboxComponent} from './controls/controls.lightbox.gallery.component';
import {GalleryLightboxMediaComponent} from './media/media.lightbox.gallery.component';
import {mockElement} from './media/media-test-helpers';
import {LightboxService} from './lightbox.service';
import {FullScreenService} from '../fullscreen.service';
import {AuthenticationService} from '../../../model/network/authentication.service';
import {NotificationService} from '../../../model/notification.service';
import {LoadingBarService} from '../../../model/loading-bar.service';
import {FileSizePipe} from '../../../pipes/FileSizePipe';
import {GridMedia} from '../grid/GridMedia';
import type {LightboxItem} from './lightbox.gallery.component';

const GIF = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';

function makeGridMedia(name = 'photo.jpg', faces: unknown[] = []): GridMedia {
  const media = {
    name,
    directory: {name: 'photos', path: '/'},
    metadata: {size: {width: 400, height: 300}, creationDate: Date.now(), fileSize: 1000, faces},
  } as never;
  const gridMedia = new GridMedia(media, 100, 100, 0);
  gridMedia.getThumbnailPath = () => GIF;
  gridMedia.isThumbnailAvailable = () => true;
  gridMedia.getBestSizedMediaPath = () => GIF;
  gridMedia.getOriginalMediaPath = () => GIF + '#original';
  return gridMedia;
}

class MockLightboxService {
  readonly controllersDimmed = signal(false);
  readonly slideshowSpeed = signal(1);
  readonly captionAlwaysOn = signal(false);
  readonly facesAlwaysOn = signal(false);
  readonly loopSlideshow = signal(false);
  readonly loopVideos = signal(false);
  readonly topLeftTitle = signal([]);
  readonly topLeftSubtitle = signal([]);
  readonly bottomLeftTitle = signal([]);
  readonly bottomLeftSubtitle = signal([]);
  setPlayback = vi.fn();
}

/**
 * The lightbox without Zone.js: what changes after a timer, a gesture or an image decode must show
 * without a manual detectChanges().
 */
describe('Lightbox without Zone.js', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessTesting(),
        provideRouter([]),
        provideIcons({
          ionChevronBackOutline, ionChevronForwardOutline, ionCloseOutline, ionExpandOutline,
          ionInformationOutline, ionMenuOutline, ionPauseOutline, ionPlayOutline,
        }),
        LoadingBarService,
        {provide: LightboxService, useClass: MockLightboxService},
        {provide: FullScreenService, useValue: {isFullScreenEnabled: () => false}},
        {provide: AuthenticationService, useValue: {canSearch: () => false, preventDownload: false}},
        {provide: NotificationService, useValue: {warning: vi.fn()}},
        {provide: FileSizePipe, useValue: {}},
        {provide: DatePipe, useValue: {}},
        {provide: APP_BASE_HREF, useValue: '/'},
      ],
    });
  });

  afterEach(() => vi.useRealTimers());

  // the zoneless scheduler renders from a timer of its own
  const settle = async (): Promise<void> => {
    await vi.advanceTimersByTimeAsync(20);
  };

  describe('controls', () => {
    let fixture: ComponentFixture<ControlsLightboxComponent>;
    let media: {isRenderedMediaLoaded: () => boolean; isNextMediaLoaded: () => boolean; Paused: boolean};

    const setPhoto = (gridMedia: GridMedia): void =>
      fixture.componentRef.setInput('activePhoto', {gridMedia} as LightboxItem);

    beforeEach(async () => {
      fixture = TestBed.createComponent(ControlsLightboxComponent);
      media = {isRenderedMediaLoaded: () => true, isNextMediaLoaded: () => true, Paused: true};
      fixture.componentRef.setInput('mediaElement', media as unknown as GalleryLightboxMediaComponent);
      fixture.componentRef.setInput('navigation', {hasPrev: true, hasNext: true});
      setPhoto(makeGridMedia());
      await settle();
    });

    it('dims the controls when the mouse rests', async () => {
      const top = (): HTMLElement => fixture.nativeElement.querySelector('.controls-top');
      fixture.nativeElement.dispatchEvent(new MouseEvent('mousemove'));
      await settle();
      expect(top().classList.contains('dim-controls')).toBe(false);

      await vi.advanceTimersByTimeAsync(2000);
      await settle();
      expect(top().classList.contains('dim-controls')).toBe(true);
    });

    it('shows the faces after a single touch tap, which the gestures report from a timer', async () => {
      setPhoto(makeGridMedia('faces.jpg', [{name: 'Alvin', box: {top: 1, left: 1, width: 2, height: 2}}]));
      await settle();
      const surface: HTMLElement = fixture.nativeElement.querySelector('#swipeable-container');
      const touch = (type: string): void => {
        surface.dispatchEvent(new PointerEvent(type, {pointerId: 1, pointerType: 'touch', button: 0,
          clientX: 100, clientY: 100, bubbles: true}));
      };
      touch('pointerdown');
      touch('pointerup');
      await settle();
      expect(fixture.nativeElement.querySelector('.faces-shown')).toBeNull();

      await vi.advanceTimersByTimeAsync(300); // the double tap interval
      await settle();
      expect(fixture.nativeElement.querySelector('.faces-shown')).not.toBeNull();
    });

    it('stops the slideshow timer when the slideshow is paused', async () => {
      const next = vi.fn();
      fixture.componentInstance.nextPhoto.subscribe(next);
      fixture.componentRef.setInput('slideShowRunning', true);
      await settle();

      await vi.advanceTimersByTimeAsync(1100); // the slideshow speed, after the first tick, which is skipped
      expect(next).toHaveBeenCalledTimes(1);

      fixture.componentRef.setInput('slideShowRunning', false);
      await settle();
      await vi.advanceTimersByTimeAsync(3000);
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('holds the slideshow while the photo is zoomed', async () => {
      const next = vi.fn();
      fixture.componentInstance.nextPhoto.subscribe(next);
      fixture.componentRef.setInput('slideShowRunning', true);
      await settle();

      fixture.componentInstance.setZoom(2);
      await settle();
      await vi.advanceTimersByTimeAsync(3000);
      expect(next).not.toHaveBeenCalled();
      expect(fixture.nativeElement.querySelector('.controls-zoom')).not.toBeNull();

      fixture.componentInstance.setZoom(1);
      await settle();
      await vi.advanceTimersByTimeAsync(1100);
      expect(next).toHaveBeenCalledTimes(1);
    });
  });

  describe('media', () => {
    let fixture: ComponentFixture<GalleryLightboxMediaComponent>;

    beforeEach(async () => {
      fixture = TestBed.createComponent(GalleryLightboxMediaComponent);
      fixture.componentRef.setInput('gridMedia', makeGridMedia());
      fixture.componentRef.setInput('loadMedia', true);
      await settle();
    });

    afterEach(() => fixture.componentInstance.cancelActiveRequest());

    it('replaces the thumbnail with the photo once the photo is decoded', async () => {
      const images = (): HTMLImageElement[] => Array.from(fixture.nativeElement.querySelectorAll('img'));
      expect(images().length).toBe(2); // the thumbnail and the loading photo

      let decoded: () => void = () => undefined;
      mockElement(fixture.componentInstance, 'imageElement',
        {decode: () => new Promise<void>(resolve => decoded = resolve), complete: true, naturalWidth: 400});
      fixture.componentInstance.onImageLoad();
      await settle();
      expect(images().length).toBe(2);

      decoded();
      await settle();
      expect(images().length).toBe(1);
      expect(images()[0].getAttribute('decoding')).toBe('async');
    });

    it('shows the badge when the full-size photo fails to load', async () => {
      fixture.componentRef.setInput('zoom', 2);
      await settle();
      expect(fixture.nativeElement.querySelector('.high-res-error-badge')).toBeNull();

      fixture.componentInstance.onUpgradeImageError();
      await settle();
      expect(fixture.nativeElement.querySelector('.high-res-error-badge')).not.toBeNull();
    });

    it('follows the playing state of the video', async () => {
      const video = document.createElement('video');
      let paused = true;
      Object.defineProperty(video, 'paused', {get: () => paused});
      mockElement(fixture.componentInstance, 'video', video);
      const states: boolean[] = [];
      states.push(fixture.componentInstance.Paused);
      paused = false;
      fixture.componentInstance.onVideoPlayChange();
      states.push(fixture.componentInstance.Paused);
      expect(states).toEqual([true, false]);
    });
  });
});
