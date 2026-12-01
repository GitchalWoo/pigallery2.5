import {ComponentFixture, TestBed} from '@angular/core/testing';

import {GalleryPhotoComponent} from './photo.grid.gallery.component';
import {GridMedia} from '../GridMedia';
import {PhotoDTO} from '../../../../../../common/entities/PhotoDTO';
import {ThumbnailManagerService} from '../../thumbnailManager.service';
import {AuthenticationService} from '../../../../model/network/authentication.service';
import {ExtensionService} from '../../../../model/extension.service';
import {MediaButtonModalService} from './media-button-modal/media-button-modal.service';
import {provideRouter} from '@angular/router';
import {PageHelper} from '../../../../model/page.helper';
import {QueryService} from '../../../../model/query.service';
import {type IMetadataFilter} from '../../../../../../common/entities/extension/IClientUIConfig';
import {ThumbnailLoaderService, type ThumbnailLoadingListener} from '../../thumbnailLoader.service';
import {Config} from '../../../../../../common/config/public/Config';
import {provideZonelessTesting, rendered} from '../../../../../testing/zoneless';

class MockThumbnailManagerService {
  mockThumbnail: any = {
    Available: true,
    Src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
    Error: false,
    loading: false,
    Visible: false,
    destroy() {},
  };

  getThumbnail() {
    return this.mockThumbnail;
  }
}

class MockAuthenticationService {
  canSearch() {
    return false;
  }
}

class MockExtensionService {
  UIExtensionConfig: unknown[] = [];
}

class MockQueryService {
  getLightboxLink(media: any) { return {queryParams: {p: media?.name || ''}, state: {lightboxClosesWithBack: true, lightboxRevealsInGrid: true}}; }
  getParams() { return {}; }
}

class MockMediaButtonModalService {
  showModal() {
  }

  executeButtonAction() {
  }
}

function makeGridMedia(overrides: Partial<PhotoDTO> = {}): GridMedia {
  const media = {
    name: 'IMG_001.HEIC',
    directory: {name: 'photos', path: '/'},
    metadata: {
      size: {width: 4032, height: 3024},
      creationDate: Date.now(),
      fileSize: 2048000,
    },
    ...overrides,
  } as any;
  return new GridMedia(media, 100, 100, 0);
}

describe('GalleryPhotoComponent - Live Photo badge', () => {
  let component: GalleryPhotoComponent;
  let fixture: ComponentFixture<GalleryPhotoComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [GalleryPhotoComponent],
      providers: [
        {provide: ThumbnailManagerService, useClass: MockThumbnailManagerService},
        {provide: AuthenticationService, useClass: MockAuthenticationService},
        {provide: ExtensionService, useClass: MockExtensionService},
        {provide: MediaButtonModalService, useClass: MockMediaButtonModalService},
        {provide: QueryService, useClass: MockQueryService},
        provideRouter([]),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(GalleryPhotoComponent);
    component = fixture.componentInstance;
  });

  it('should render the LIVE badge for paired Live Photos', () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia({
      liveVideoPath: 'photos/IMG_001_HEVC.MOV',
    } as any));

    fixture.detectChanges();

    const badge = fixture.nativeElement.querySelector('.live-photo-indicator');
    expect(badge).not.toBeNull();
    expect(badge.textContent.trim()).toBe('LIVE');
  });

  it('matches whole array entries and case-sensitive string substrings', () => {
    const tile = makeGridMedia();
    Object.assign(tile.Photo.metadata, {keywords: ['favorite', '4'], caption: 'Summer 2026', rating: 4});
    fixture.componentRef.setInput('gridMedia', tile);
    fixture.detectChanges();
    const matches = (...filters: IMetadataFilter[]) => component.matchesMetadataFilter(filters);

    expect(matches({field: 'keywords', comparator: 'contains', value: 'favorite'})).toBe(true);
    expect(matches({field: 'keywords', comparator: 'contains', value: 'fav'})).toBe(false);
    expect(matches({field: 'keywords', comparator: 'contains', value: 4})).toBe(true);
    expect(matches({field: 'caption', comparator: 'contains', value: 'Summer'})).toBe(true);
    expect(matches({field: 'caption', comparator: '!contains', value: 'summer'})).toBe(true);
    expect(matches({field: 'rating', comparator: 'contains', value: 4})).toBe(false);
    expect(matches({field: 'rating', comparator: '!contains', value: 4})).toBe(true);
    expect(matches({field: 'size.width', comparator: '>=', value: 400},
      {field: 'rating', comparator: '==', value: '4'},
      {field: 'keywords', comparator: '!contains', value: 'favorite'})).toBe(false);
  });

  it('treats missing fields as containing no value', () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    fixture.detectChanges();
    expect(component.matchesMetadataFilter([{field: 'keywords', comparator: '!contains', value: 'favorite'}])).toBe(true);
    expect(component.matchesMetadataFilter([{field: 'positionData.city', comparator: 'contains', value: 'Warsaw'}])).toBe(false);
    expect(component.matchesMetadataFilter([{field: 'positionData.city', comparator: '==', value: 'Warsaw'}])).toBe(false);
  });

  it('should not render the LIVE badge for regular photos', () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());

    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector('.live-photo-indicator')
    ).toBeNull();
  });

  it('should display loading component while loaded is false', () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    component.loaded = false;
    fixture.detectChanges();

    const loadingComp = fixture.nativeElement.querySelector('app-gallery-grid-photo-loading');
    expect(loadingComp).not.toBeNull();

    const img = fixture.nativeElement.querySelector('img');
    expect(img).not.toBeNull();
    expect(img.classList.contains('loaded')).toBe(false);
  });

  it('should remove loading component and add loaded class when loaded is true', () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    component.loaded = true;
    fixture.detectChanges();

    const loadingComp = fixture.nativeElement.querySelector('app-gallery-grid-photo-loading');
    expect(loadingComp).toBeNull();

    const img = fixture.nativeElement.querySelector('img');
    expect(img).not.toBeNull();
    expect(img.classList.contains('loaded')).toBe(true);
  });

  it('should mark loaded as true on onImageLoad()', () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    component.loaded = false;
    fixture.detectChanges();

    component.onImageLoad();
    expect(component.loaded).toBe(true);
  });
});

describe('GalleryPhotoComponent - Loading feedback and error handling', () => {
  let component: GalleryPhotoComponent;
  let fixture: ComponentFixture<GalleryPhotoComponent>;
  let mockThumbnailService: MockThumbnailManagerService;

  beforeEach(async () => {
    mockThumbnailService = new MockThumbnailManagerService();
    await TestBed.configureTestingModule({
      imports: [GalleryPhotoComponent],
      providers: [
        {provide: ThumbnailManagerService, useValue: mockThumbnailService},
        {provide: AuthenticationService, useClass: MockAuthenticationService},
        {provide: ExtensionService, useClass: MockExtensionService},
        {provide: MediaButtonModalService, useClass: MockMediaButtonModalService},
        {provide: QueryService, useClass: MockQueryService},
        provideRouter([]),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(GalleryPhotoComponent);
    component = fixture.componentInstance;
  });

  it('should request animated feedback while queued, actively generating, or awaiting decode', () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    mockThumbnailService.mockThumbnail.Available = true;
    mockThumbnailService.mockThumbnail.loading = false;
    mockThumbnailService.mockThumbnail.Error = false;
    fixture.detectChanges();

    expect(component.loaded).toBe(false);
    expect(component.hasError).toBe(false);

    const loadingComp = fixture.nativeElement.querySelector('app-gallery-grid-photo-loading');
    expect(loadingComp).not.toBeNull();
    expect(loadingComp.querySelector('.sk-cube-grid.animate')).not.toBeNull();
  });

  it('should show static warning on thumbnail service error', () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    mockThumbnailService.mockThumbnail.Available = false;
    mockThumbnailService.mockThumbnail.loading = false;
    mockThumbnailService.mockThumbnail.Error = true;
    fixture.detectChanges();

    expect(component.hasError).toBe(true);
    const loadingComp = fixture.nativeElement.querySelector('app-gallery-grid-photo-loading');
    expect(loadingComp).not.toBeNull();
    expect(loadingComp.querySelector('.static')).not.toBeNull();
    expect(loadingComp.querySelector('.sk-cube-grid')).toBeNull();
  });

  it('should show static warning on img element error', () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    mockThumbnailService.mockThumbnail.Available = true;
    mockThumbnailService.mockThumbnail.Error = false;
    fixture.detectChanges();

    component.onImageError();
    fixture.detectChanges();

    expect(component.imageError).toBe(true);
    expect(component.hasError).toBe(true);
    expect(component.loaded).toBe(false);

    const loadingComp = fixture.nativeElement.querySelector('app-gallery-grid-photo-loading');
    expect(loadingComp).not.toBeNull();
    expect(loadingComp.querySelector('.static')).not.toBeNull();
  });

  describe('retrying a failed thumbnail (FI3)', () => {
    let inView: boolean;

    beforeEach(() => {
      fixture.componentRef.setInput('gridMedia', makeGridMedia());
      mockThumbnailService.mockThumbnail.Available = false;
      mockThumbnailService.mockThumbnail.Error = true;
      mockThumbnailService.mockThumbnail.retry = vi.fn(() => {
        mockThumbnailService.mockThumbnail.Error = false;
        return true;
      });
      fixture.detectChanges();
      inView = true;
      vi.spyOn(component, 'isInView').mockImplementation(() => inView);
    });

    it('does not retry while the tile stays in view', () => {
      component.retryFailedThumbnail();
      component.retryFailedThumbnail();

      expect(mockThumbnailService.mockThumbnail.retry).not.toHaveBeenCalled();
      expect(component.hasError).toBe(true);
    });

    it('retries when the tile comes back into view', () => {
      component.retryFailedThumbnail();
      inView = false;
      component.retryFailedThumbnail();
      expect(mockThumbnailService.mockThumbnail.retry).not.toHaveBeenCalled();

      inView = true;
      component.retryFailedThumbnail();
      fixture.detectChanges();

      expect(mockThumbnailService.mockThumbnail.retry).toHaveBeenCalledTimes(1);
      expect(component.hasError).toBe(false);
      expect(fixture.nativeElement.querySelector('app-gallery-grid-photo-loading .sk-cube-grid.animate')).not.toBeNull();
    });

    it('leaves a tile alone once the thumbnail refuses another retry', () => {
      mockThumbnailService.mockThumbnail.retry = vi.fn(() => false);
      inView = false;
      component.retryFailedThumbnail();
      inView = true;
      component.retryFailedThumbnail();
      inView = false;
      component.retryFailedThumbnail();
      inView = true;
      component.retryFailedThumbnail();

      expect(mockThumbnailService.mockThumbnail.retry).toHaveBeenCalledTimes(2);
      expect(component.hasError).toBe(true);
    });

    it('does nothing for a thumbnail without an error', () => {
      mockThumbnailService.mockThumbnail.Error = false;
      inView = false;
      component.retryFailedThumbnail();
      inView = true;
      component.retryFailedThumbnail();

      expect(mockThumbnailService.mockThumbnail.retry).not.toHaveBeenCalled();
    });
  });

  it('should clear local image error when thumbnail receives a new source via OnLoad', () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    mockThumbnailService.mockThumbnail.Available = true;
    mockThumbnailService.mockThumbnail.Src = 'http://example.com/thumb1.jpg';
    fixture.detectChanges();

    component.onImageError();
    expect(component.imageError).toBe(true);

    mockThumbnailService.mockThumbnail.Src = 'http://example.com/thumb2.jpg';
    mockThumbnailService.mockThumbnail.OnLoad();
    expect(component.imageError).toBe(false);
  });

  it('should keep placeholder mounted while decode is pending and remove upon resolution', async () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    fixture.detectChanges();

    let resolveDecode: () => void = () => {};
    const decodePromise = new Promise<void>((resolve) => {
      resolveDecode = resolve;
    });

    const imgEl = component.imageRef()!.nativeElement;
    imgEl.decode = () => decodePromise;

    component.onImageLoad();
    expect(component.loaded).toBe(false);

    resolveDecode();
    await decodePromise;
    expect(component.loaded).toBe(true);
  });

  it('should fall back to loaded=true when decode rejects on a valid image', async () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    fixture.detectChanges();

    const imgEl = component.imageRef()!.nativeElement;
    Object.defineProperty(imgEl, 'complete', {value: true, configurable: true});
    Object.defineProperty(imgEl, 'naturalWidth', {value: 100, configurable: true});
    imgEl.decode = () => Promise.reject(new Error('decode failed'));

    component.onImageLoad();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(component.loaded).toBe(true);
  });

  it('should not mark loaded=true when decode rejects on an invalid image with naturalWidth 0', async () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    fixture.detectChanges();

    const imgEl = component.imageRef()!.nativeElement;
    Object.defineProperty(imgEl, 'complete', {value: false, configurable: true});
    Object.defineProperty(imgEl, 'naturalWidth', {value: 0, configurable: true});
    imgEl.decode = () => Promise.reject(new Error('decode failed'));

    component.onImageLoad();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(component.loaded).toBe(false);
  });

  it('should not mark loaded=true if component was destroyed during decode', async () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    fixture.detectChanges();

    let resolveDecode: () => void = () => {};
    const decodePromise = new Promise<void>((resolve) => {
      resolveDecode = resolve;
    });

    const imgEl = component.imageRef()!.nativeElement;
    imgEl.decode = () => decodePromise;

    component.onImageLoad();
    component.ngOnDestroy();

    resolveDecode();
    await decodePromise;
    expect(component.loaded).toBe(false);
  });

  it('should not mark loaded=true if image element identity changed during decode', async () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    fixture.detectChanges();

    let resolveDecode: () => void = () => {};
    const decodePromise = new Promise<void>((resolve) => {
      resolveDecode = resolve;
    });

    const imgEl = component.imageRef()!.nativeElement;
    imgEl.decode = () => decodePromise;

    component.onImageLoad();

    // Image element replaced in the view query
    const replaced = {nativeElement: document.createElement('img')};
    Object.defineProperty(component, 'imageRef', {value: () => replaced});

    resolveDecode();
    await decodePromise;
    expect(component.loaded).toBe(false);
  });

  it('should not mark loaded=true if image source changed during decode', async () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    fixture.detectChanges();

    let resolveDecode: () => void = () => {};
    const decodePromise = new Promise<void>((resolve) => {
      resolveDecode = resolve;
    });

    const imgEl = component.imageRef()!.nativeElement;
    imgEl.decode = () => decodePromise;

    component.onImageLoad();

    // Source changes while decode is in flight
    imgEl.src = 'http://example.com/new-source.jpg';

    resolveDecode();
    await decodePromise;
    expect(component.loaded).toBe(false);
  });

  it('should not mark loaded=true when old decode resolves after src changed but currentSrc is still old URL', async () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    mockThumbnailService.mockThumbnail.Available = true;
    mockThumbnailService.mockThumbnail.Src = 'http://example.com/thumb-old.jpg';
    fixture.detectChanges();

    let resolveDecode: () => void = () => {};
    const decodePromise = new Promise<void>((resolve) => {
      resolveDecode = resolve;
    });

    const imgEl = component.imageRef()!.nativeElement;
    imgEl.src = 'http://example.com/thumb-old.jpg';
    Object.defineProperty(imgEl, 'currentSrc', {
      value: 'http://example.com/thumb-old.jpg',
      writable: true,
      configurable: true,
    });
    imgEl.decode = () => decodePromise;

    component.onImageLoad();

    // New thumbnail requested: src changes, but per WHATWG processing model,
    // currentSrc remains the old image URL while the new image request is pending
    mockThumbnailService.mockThumbnail.Src = 'http://example.com/thumb-new.jpg';
    mockThumbnailService.mockThumbnail.OnLoad();
    imgEl.src = 'http://example.com/thumb-new.jpg';
    imgEl.setAttribute('src', 'http://example.com/thumb-new.jpg');
    // Verify that currentSrc reflects old image while src reflects new request
    expect(imgEl.currentSrc).toBe('http://example.com/thumb-old.jpg');
    expect(imgEl.src).toBe('http://example.com/thumb-new.jpg');

    // Old decode finishes
    resolveDecode();
    await decodePromise;

    // Must NOT mark loaded=true for the pending tile
    expect(component.loaded).toBe(false);
  });

  it('should not mark loaded=true if image errored while decode was pending', async () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    fixture.detectChanges();

    let resolveDecode: () => void = () => {};
    const decodePromise = new Promise<void>((resolve) => {
      resolveDecode = resolve;
    });

    const imgEl = component.imageRef()!.nativeElement;
    imgEl.decode = () => decodePromise;

    component.onImageLoad();
    component.onImageError();

    resolveDecode();
    await decodePromise;
    expect(component.loaded).toBe(false);
    expect(component.hasError).toBe(true);
  });

  it('should mark loaded=true in ngAfterViewInit when image is already cached', () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    fixture.detectChanges();

    const imgEl = component.imageRef()!.nativeElement;
    Object.defineProperty(imgEl, 'complete', {value: true, configurable: true});
    Object.defineProperty(imgEl, 'naturalWidth', {value: 200, configurable: true});

    component.loaded = false;
    component.ngAfterViewInit();
    expect(component.loaded).toBe(true);
  });

  it('should preserve usable preview when replacement thumbnail was loaded even if full thumbnail fails', () => {
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    component.loaded = true; // replacement preview already loaded
    mockThumbnailService.mockThumbnail.Error = true;
    fixture.detectChanges();

    expect(component.hasError).toBe(false);
    expect(component.loaded).toBe(true);

    const loadingComp = fixture.nativeElement.querySelector('app-gallery-grid-photo-loading');
    expect(loadingComp).toBeNull();
    const img = fixture.nativeElement.querySelector('img');
    expect(img.classList.contains('loaded')).toBe(true);
  });
});

describe('GalleryPhotoComponent - Geometry and Visibility', () => {
  let component: GalleryPhotoComponent;
  let fixture: ComponentFixture<GalleryPhotoComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [GalleryPhotoComponent],
      providers: [
        {provide: ThumbnailManagerService, useClass: MockThumbnailManagerService},
        {provide: AuthenticationService, useClass: MockAuthenticationService},
        {provide: ExtensionService, useClass: MockExtensionService},
        {provide: MediaButtonModalService, useClass: MockMediaButtonModalService},
        {provide: QueryService, useClass: MockQueryService},
        provideRouter([]),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(GalleryPhotoComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('gridMedia', makeGridMedia());
    fixture.detectChanges();
  });

  it('isInView() should return true when container overlaps viewport', () => {
    vi.spyOn(component.container()!.nativeElement, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      left: 100,
      bottom: 300,
      right: 300,
      width: 200,
      height: 200,
    } as DOMRect);

    expect(component.isInView()).toBe(true);
  });

  it('isInView() should return false when container is fully outside viewport', () => {
    const el = component.container()!.nativeElement;

    // Above viewport
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
      top: -300,
      left: 100,
      bottom: -100,
      right: 300,
      width: 200,
      height: 200,
    } as DOMRect);
    expect(component.isInView()).toBe(false);

    // Below viewport
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
      top: window.innerHeight + 50,
      left: 100,
      bottom: window.innerHeight + 250,
      right: 300,
      width: 200,
      height: 200,
    } as DOMRect);
    expect(component.isInView()).toBe(false);

    // To the left of viewport
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      left: -300,
      bottom: 300,
      right: -100,
      width: 200,
      height: 200,
    } as DOMRect);
    expect(component.isInView()).toBe(false);

    // To the right of viewport
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      left: window.innerWidth + 50,
      bottom: 300,
      right: window.innerWidth + 250,
      width: 200,
      height: 200,
    } as DOMRect);
    expect(component.isInView()).toBe(false);
  });

  it('isInView() should return false for edge-only contact and zero-size elements', () => {
    const el = component.container()!.nativeElement;

    // Edge contact on top (bottom == 0)
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
      top: -200,
      left: 100,
      bottom: 0,
      right: 300,
      width: 200,
      height: 200,
    } as DOMRect);
    expect(component.isInView()).toBe(false);

    // Edge contact on bottom (top == window.innerHeight)
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
      top: window.innerHeight,
      left: 100,
      bottom: window.innerHeight + 200,
      right: 300,
      width: 200,
      height: 200,
    } as DOMRect);
    expect(component.isInView()).toBe(false);

    // Zero-size element
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      left: 100,
      bottom: 100,
      right: 100,
      width: 0,
      height: 0,
    } as DOMRect);
    expect(component.isInView()).toBe(false);
  });

  it('onScroll() should update thumbnail.Visible on transition without redundant writes', () => {
    (component.thumbnail as any).Available = false;
    (component.thumbnail as any).Error = false;
    component.thumbnail.Visible = false;

    vi.spyOn(component, 'isInView').mockReturnValue(true);
    component.onScroll();
    expect(component.thumbnail.Visible).toBe(true);

    const visibleSpy = vi.spyOn(component.thumbnail, 'Visible', 'set');
    component.onScroll();
    expect(visibleSpy).not.toHaveBeenCalled();
  });

  it('getDimension() should return document-space coordinates combining bounding rect with PageHelper.ScrollX and ScrollY', () => {
    vi.spyOn(PageHelper, 'ScrollY', 'get').mockReturnValue(900);
    vi.spyOn(PageHelper, 'ScrollX', 'get').mockReturnValue(30);

    vi.spyOn(component.imageRef()!.nativeElement, 'getBoundingClientRect').mockReturnValue({
      top: 120,
      left: 80,
      width: 196,
      height: 147,
    } as DOMRect);

    const dim = component.getDimension();
    expect(dim).toEqual({
      top: 1020,
      left: 110,
      width: 196,
      height: 147,
    });
  });

  it('getDimension() should fall back to container rectangle when img has zero dimensions', () => {
    vi.spyOn(PageHelper, 'ScrollY', 'get').mockReturnValue(100);
    vi.spyOn(PageHelper, 'ScrollX', 'get').mockReturnValue(20);

    vi.spyOn(component.imageRef()!.nativeElement, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      left: 0,
      width: 0,
      height: 0,
    } as DOMRect);

    vi.spyOn(component.container()!.nativeElement, 'getBoundingClientRect').mockReturnValue({
      top: 50,
      left: 40,
      width: 200,
      height: 150,
    } as DOMRect);

    const dim = component.getDimension();
    expect(dim).toEqual({
      top: 150,
      left: 60,
      width: 200,
      height: 150,
    });
  });

  it('getDimension() should fall back to zero dimensions when neither element has usable geometry', () => {
    vi.spyOn(component.imageRef()!.nativeElement, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      left: 0,
      width: 0,
      height: 0,
    } as DOMRect);

    vi.spyOn(component.container()!.nativeElement, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      left: 0,
      width: 0,
      height: 0,
    } as DOMRect);

    const dim = component.getDimension();
    expect(dim).toEqual({
      top: 0,
      left: 0,
      width: 0,
      height: 0,
    });
  });
});

// Phase 1 of ZONELESS_MIGRATION_PLAN.md: the tile follows its thumbnail and its caption timer by itself
describe('GalleryPhotoComponent without Zone.js', () => {
  let listener: ThumbnailLoadingListener | null;

  beforeEach(async () => {
    listener = null;
    const loader = {
      loadImage: (_media: unknown, _priority: unknown, l: ThumbnailLoadingListener) => {
        listener = l;
        return {priority: 0};
      },
      removeTask: () => undefined,
    };
    await TestBed.configureTestingModule({
      imports: [GalleryPhotoComponent],
      providers: [
        provideZonelessTesting(),
        ThumbnailManagerService,
        {provide: ThumbnailLoaderService, useValue: loader},
        {provide: AuthenticationService, useClass: MockAuthenticationService},
        {provide: ExtensionService, useClass: MockExtensionService},
        {provide: MediaButtonModalService, useClass: MockMediaButtonModalService},
        {provide: QueryService, useClass: MockQueryService},
        provideRouter([]),
      ],
    }).compileComponents();
  });

  // a tile whose own thumbnail size is not generated yet; with a smaller one, the smaller is its preview
  const render = (withPreview: boolean) => {
    // big enough to have a smaller thumbnail size below its own
    const tile = new GridMedia(makeGridMedia().media, 1000, 1000, 0);
    const sizes = Config.Media.Photo.generateThumbnailMap();
    const own = sizes[tile.getThumbnailSize()];
    tile.media.missingThumbnails = withPreview ? own : Object.values(sizes).reduce((a, b) => a | b, 0);
    const fixture = TestBed.createComponent(GalleryPhotoComponent);
    fixture.componentRef.setInput('gridMedia', tile);
    return {fixture, tile};
  };

  it('shows the thumbnail once it is generated', async () => {
    const {fixture, tile} = render(false);
    let element = await rendered(fixture);
    expect(element.querySelector('img')).toBeNull();
    expect(element.querySelector('app-gallery-grid-photo-loading')).not.toBeNull();

    listener!.onLoad();
    element = await rendered(fixture);
    expect(element.querySelector('img')!.getAttribute('src')).toBe(tile.getThumbnailPath());
  });

  it('shows the failure of the thumbnail generation', async () => {
    const {fixture} = render(false);
    let element = await rendered(fixture);
    expect(element.querySelector('app-gallery-grid-photo-loading .static')).toBeNull();

    listener!.onError(new Event('error'));
    element = await rendered(fixture);
    expect(element.querySelector('app-gallery-grid-photo-loading .static')).not.toBeNull();
  });

  it('replaces the smaller preview with the generated thumbnail', async () => {
    const {fixture, tile} = render(true);
    let element = await rendered(fixture);
    expect(element.querySelector('img')!.getAttribute('src')).toBe(tile.getReplacementThumbnailPath());

    listener!.onLoad();
    element = await rendered(fixture);
    expect(element.querySelector('img')!.getAttribute('src')).toBe(tile.getThumbnailPath());
  });

  it('hides the caption after its timer', async () => {
    const {fixture} = render(false);
    const component = fixture.componentInstance;
    await rendered(fixture);
    component.mouseOver();
    let element = await rendered(fixture);
    expect(element.querySelector('.info')).not.toBeNull();

    component.mouseOut();
    await new Promise(resolve => setTimeout(resolve, 600));
    element = await rendered(fixture);
    expect(element.querySelector('.info')).toBeNull();
  });
});
