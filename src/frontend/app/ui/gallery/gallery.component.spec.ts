import {ComponentFixture, TestBed} from '@angular/core/testing';
import {ActivatedRoute, provideRouter} from '@angular/router';
import {of} from 'rxjs';
import {ChangeDetectorRef, signal} from '@angular/core';
import {provideHttpClient, withInterceptorsFromDi, withXhr} from '@angular/common/http';
import {provideHttpClientTesting} from '@angular/common/http/testing';
import {DatePipe} from '@angular/common';

import {GalleryComponent} from './gallery.component';
import {ContentLoaderService} from './contentLoader.service';
import {ContentService} from './content.service';
import {AuthenticationService} from '../../model/network/authentication.service';
import {ShareService} from './share.service';
import {NavigationService} from '../../model/navigation.service';
import {FilterService} from './filter/filter.service';
import {GallerySortingService, type GroupedDirectoryContent} from './navigator/sorting.service';
import {PiTitleService} from '../../model/pi-title.service';
import {GPXFilesFilterPipe} from '../../pipes/GPXFilesFilterPipe';
import {MDFilesFilterPipe} from '../../pipes/MDFilesFilterPipe';
import {Config} from '../../../../common/config/public/Config';
import {SearchQueryTypes} from '../../../../common/entities/SearchQueryDTO';
import {LeafletMarkerClusterModule} from '@bluehalo/ngx-leaflet-markercluster';
import {GalleryCacheService} from './cache.gallery.service';
import {ContentWrapperWithError} from '../../../../common/entities/ContentWrapper';
import {FullScreenService} from './fullscreen.service';
import {OverlayService} from './overlay.service';
import {ANIMATION_MODULE_TYPE} from '@angular/core';
import {QueryService} from '../../model/query.service';
import {NotificationService} from '../../model/notification.service';
import {GalleryNavigatorService} from './navigator/navigator.service';
import {GridSizes} from '../../../../common/entities/GridSizes';
import {MediaButtonModalService} from './grid/photo/media-button-modal/media-button-modal.service';
import {type SortingMethod} from '../../../../common/entities/SortingMethods';
import {SearchQueryParserService} from './search/search-query-parser.service';
import {BlogService, GroupedMarkdown} from './blog/blog.service';
import {UploaderService} from './uploader/uploader.service';
import {type UserDTO, UserRoles} from '../../../../common/entities/UserDTO';
import {LightboxService} from './lightbox/lightbox.service';
import {QueryParams} from '../../../../common/QueryParams';


// Mock services
class MockContentLoaderService {
  readonly content = signal<ContentWrapperWithError>({} as ContentWrapperWithError);
  loadDirectory = vi.fn();
  search = vi.fn().mockResolvedValue(undefined);
  showBrokenSearchLink = vi.fn();
  canRetry = false;
  reloadCurrentContent = vi.fn().mockResolvedValue(undefined);

  constructor(private initialContent: ContentWrapperWithError = null!) {
    if (initialContent) {
      this.content.set(initialContent);
    }
  }
}

class MockContentService {
  readonly sortedFilteredContent = signal<GroupedDirectoryContent | null>(null);
}

class MockAuthenticationService {
  preventDownload = false;
  readonly user = signal<UserDTO | null>({role: UserRoles.Admin} as UserDTO);
  isAuthenticated = vi.fn().mockReturnValue(true);
  hasSession = vi.fn().mockReturnValue(true);
  canSearch = vi.fn().mockReturnValue(true);
  isAuthorized = vi.fn().mockReturnValue(true);
  logout = vi.fn();
}

class MockShareService {
  readonly sharing = signal(null);

  wait = vi.fn().mockResolvedValue(undefined);
  isSharing = vi.fn().mockReturnValue(false);
  getSharingKey = vi.fn().mockReturnValue('test-key');
  getCurrentSharing = vi.fn().mockResolvedValue({sharingKey: 'test-key'});
  getDefaultRoute = vi.fn().mockReturnValue(['/gallery', 'family']);
}

class MockNavigationService {
  toLogin = vi.fn().mockResolvedValue(true);
  toGallery = vi.fn().mockResolvedValue(true);
}

class MockFilterService {
  readonly filteredContent = signal({content: null, filters: {areFiltersActive: false, filtersVisible: false}});
}

class MockCacheService {
  getThemeMode(): any {
    return null;
  }

  setThemeMode() {
  }
}

class MockBlogService{
  getMarkDowns(_date: Date): GroupedMarkdown[] {
    return [];
  }
}


class MockGallerySortingService {
  readonly sorting = signal({} as SortingMethod);
  readonly grouping = signal({} as SortingMethod);
  applySorting = vi.fn().mockReturnValue(null);
  isDefaultSortingAndGrouping = vi.fn().mockReturnValue(of(true));
}

class MockPiTitleService {
  setSearchTitle = vi.fn();
  setDirectoryTitle = vi.fn();
}

class MockGPXFilesFilterPipe {
  transform = vi.fn().mockReturnValue([]);
}

class MockMDFilesFilterPipe {
  transform = vi.fn().mockReturnValue([]);
}


class MockUploaderService{
  public uploadProgress: unknown[] = [];
  public canUpload = vi.fn().mockReturnValue(false);
}


describe('GalleryComponent', () => {
  let component: GalleryComponent;
  let fixture: ComponentFixture<GalleryComponent>;
  let mockContentLoader: MockContentLoaderService;
  let mockAuthService: MockAuthenticationService;
  let mockShareService: MockShareService;
  let mockCacheService: MockCacheService;

  const setUp = async () => {
    // Reset Config to default state
    Config.load();
    Config.Server.languages = ['en'];

    mockContentLoader = new MockContentLoaderService();
    mockAuthService = new MockAuthenticationService();
    mockShareService = new MockShareService();
    mockCacheService = new MockCacheService();

    await TestBed.configureTestingModule({
      imports: [GalleryComponent],
      providers: [
        ChangeDetectorRef,
        DatePipe,
        {provide: GalleryCacheService, useValue: mockCacheService},
        {provide: ContentLoaderService, useValue: mockContentLoader},
        {provide: ContentService, useClass: MockContentService},
        {provide: AuthenticationService, useValue: mockAuthService},
        {provide: ShareService, useValue: mockShareService},
        {provide: NavigationService, useValue: MockNavigationService},
        {provide: FilterService, useClass: MockFilterService},
        {provide: GallerySortingService, useClass: MockGallerySortingService},
        {provide: PiTitleService, useClass: MockPiTitleService},
        {provide: GPXFilesFilterPipe, useClass: MockGPXFilesFilterPipe},
        {provide: BlogService, useClass: MockBlogService},
        {provide: MDFilesFilterPipe, useClass: MockMDFilesFilterPipe},
        {provide: UploaderService, useClass: MockUploaderService},
        {provide: FullScreenService, useValue: {mock: vi.fn()}},
        {provide: OverlayService, useValue: {mock: vi.fn()}},
        {provide: QueryService, useValue: {getParams: vi.fn(), getMediaStringId: vi.fn(), getParamsForDirs: vi.fn()}},
        {provide: NotificationService, useValue: {numberOfNotifications: signal(0)}},
        {
          provide: GalleryNavigatorService, useValue: {
            isDefaultGridSize: () => true,
            showContent: vi.fn(),
            girdSize: signal(GridSizes.medium)
          }
        },
        {
          provide: MediaButtonModalService, useValue: {
            modalData: signal(null)
          }
        },
        {provide: SearchQueryParserService, useValue: {stringify: () => ''}},
        {
          provide: ActivatedRoute,
          useValue: {
            params: of({}),
            queryParams: of({})
          }
        },
        LeafletMarkerClusterModule,
        provideHttpClient(withXhr(), withInterceptorsFromDi()),
        provideHttpClientTesting(),
        {provide: ANIMATION_MODULE_TYPE, useValue: 'NoopAnimations'},
        provideRouter([])
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(GalleryComponent);
    component = fixture.componentInstance;
  };

  beforeEach(setUp);

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('loads the share default without replacing its address', async () => {
    mockAuthService.user.set({role: UserRoles.LimitedGuest, usedSharingKey: 'test-key'} as UserDTO);
    await (component as any).onRoute({sharingKey: 'test-key'});
    expect(mockContentLoader.loadDirectory).toHaveBeenCalledWith('family');
    expect(mockShareService.getDefaultRoute).toHaveBeenCalledWith({sharingKey: 'test-key'});
  });

  it('searches for the text of a hand-typed /search/<text> link', async () => {
    await component['onRoute']({[QueryParams.gallery.search.query]: 'cat'});
    expect(mockContentLoader.search).toHaveBeenCalledWith({type: SearchQueryTypes.any_text, value: 'cat'});
    expect(mockContentLoader.showBrokenSearchLink).not.toHaveBeenCalled();
  });

  it.each(['{"broken JSON', '{"type":99999}', '{"type":1,"list":[{"type":812}]}'])(
    'shows a broken link without loading %s', async query => {
      await component['onRoute']({[QueryParams.gallery.search.query]: query});
      expect(mockContentLoader.showBrokenSearchLink).toHaveBeenCalledOnce();
      expect(mockContentLoader.search).not.toHaveBeenCalled();
      expect(mockContentLoader.loadDirectory).not.toHaveBeenCalled();
    });

  it('shows an empty search or complete empty folder after loading', () => {
    expect(component.emptyState).toBeNull();
    mockContentLoader.content.set({directory: {isPartial: true}} as ContentWrapperWithError);
    expect(component.emptyState).toBeNull();
    mockContentLoader.content.set({directory: {media: [], directories: []}} as unknown as ContentWrapperWithError);
    expect(component.emptyState?.message).toBe('This folder is empty.');
    mockContentLoader.content.set({searchResult: {media: [], directories: []}} as unknown as ContentWrapperWithError);
    expect(component.emptyState?.message).toBe('No search results.');
    mockContentLoader.content.set({error: 'unavailable'} as ContentWrapperWithError);
    expect(component.emptyState).toBeNull();
  });

  it('offers an upload in an empty folder containing only configuration files when allowed', () => {
    const uploader = TestBed.inject(UploaderService) as unknown as MockUploaderService;
    const directory = {metaFile: [{name: '.uploader.PG2CONF'}]};
    mockContentLoader.content.set({directory} as ContentWrapperWithError);
    expect(component.emptyState?.upload).toBe(false);

    uploader.canUpload.mockReturnValue(true);
    expect(component.emptyState?.upload).toBe(true);
    mockContentLoader.content.set({directory: {...directory, metaFile: [{name: 'notes.md'}]}} as ContentWrapperWithError);
    expect(component.emptyState).toBeNull();
  });
  it('shows the full-screen empty frame only after a successful empty result', () => {
    vi.spyOn(TestBed.inject(LightboxService), 'playback').mockReturnValue(true);
    component.directoryContent.set({mediaGroups: []} as any);
    expect(component.isEmptyFrame).toBe(false);
    mockContentLoader.content.set({directory: {isPartial: true}} as any);
    expect(component.isEmptyFrame).toBe(false);
    mockContentLoader.content.set({searchResult: {media: []}} as any);
    expect(component.isEmptyFrame).toBe(true);
    component.directoryContent.set({mediaGroups: [{media: [{}]}]} as any);
    expect(component.isEmptyFrame).toBe(false);
    mockContentLoader.content.set({error: 'unavailable'} as any);
    expect(component.isEmptyFrame).toBe(false);
  });

  it('rechecks an elapsed share countdown once and never shows negative values', () => {
    mockShareService.sharing.set({sharingKey: 'test-key', expires: Date.now() - 1} as never);
    component.updateTimer(0);
    component.updateTimer(1);
    expect(component.countDown).toEqual({day: 0, hour: 0, minute: 0, second: 0});
    expect(mockContentLoader.reloadCurrentContent).toHaveBeenCalledOnce();
  });

  it('blocks ordinary save gestures on displayed media only during a restricted share', () => {
    const preventDefault = vi.fn();
    const imageEvent = {target: document.createElement('img'), preventDefault} as unknown as Event;
    component.preventSavingMedia(imageEvent);
    expect(preventDefault).not.toHaveBeenCalled();
    mockAuthService.preventDownload = true;
    component.preventSavingMedia({target: document.createElement('button'), preventDefault} as unknown as Event);
    expect(preventDefault).not.toHaveBeenCalled();
    component.preventSavingMedia(imageEvent);
    expect(preventDefault).toHaveBeenCalledOnce();
  });

  it('should initialize with default values', () => {
    expect(component.showSearchBar).toBe(false);
    expect(component.showShare).toBe(false);
    expect(component.showRandomPhotoBuilder).toBe(false);
    expect(component.blogOpen).toBe(Config.Gallery.TopBlogStartsOpen);
    expect(component.mapEnabled).toBe(Config.Map.enabled);
  });

  describe('ContentWrapper getter', () => {
    it('should return the current content from contentLoader', () => {
      const testContent = {} as ContentWrapperWithError;
      testContent.directory = {name: 'test', path: 'test'} as any;
      mockContentLoader.content.set(testContent);

      expect(component.ContentWrapper).toBe(testContent);
    });

    it('should return null when contentLoader has no content', () => {
      mockContentLoader.content.set(null!);
      expect(component.ContentWrapper).toBeNull();
    });
  });

  describe('when caching is disabled', () => {
    beforeEach(async () => {
      // Reset TestBed before reconfiguring
      TestBed.resetTestingModule();
      // Simulate caching disabled scenario
      Config.Gallery.enableCache = false;
      await setUp();
    });

    afterEach(() => {
      // Reset config after each test in this describe block
      Config.Gallery.enableCache = true;
    });


    it('should handle null ContentWrapper gracefully', () => {
      // Simulate the scenario when cache is disabled and ContentWrapper is null
      mockContentLoader.content.set(null!);
      fixture.detectChanges();

      expect(component.ContentWrapper).toBeNull();
      expect(() => fixture.detectChanges()).not.toThrow();
    });

    it('should not crash when accessing ContentWrapper properties with null value', () => {
      mockContentLoader.content.set(null!);
      fixture.detectChanges();

      // These should not throw errors due to the null checks in the template
      expect(() => {
        const _hasError = component.ContentWrapper?.error;
        const _hasDirectory = component.ContentWrapper?.directory;
        const _hasSearchResult = component.ContentWrapper?.searchResult;
      }).not.toThrow();
    });

    it('should render template correctly with null ContentWrapper', () => {
      mockContentLoader.content.set(null!);
      fixture.detectChanges();

      const compiled = fixture.nativeElement;

      // Main content container should not be visible when ContentWrapper is null
      const mainContainer = compiled.querySelector('.app-gallery-body');
      console.log(mainContainer);
      expect(mainContainer).toBeNull();

      // Spinner container should also not be visible
      const spinnerContainer = compiled.querySelector('app-spinner');
      expect(spinnerContainer).toBeNull();
    });

    it('should show main content when ContentWrapper is not null', () => {
      const contentWrapper = {} as ContentWrapperWithError;
      contentWrapper.directory = {name: 'test', path: 'test'} as any;
      mockContentLoader.content.set(contentWrapper);
      fixture.detectChanges();

      const compiled = fixture.nativeElement;
      const mainContainer = compiled.querySelector('.app-gallery-body');
      expect(mainContainer).toBeTruthy();
    });
  });

  describe('error handling', () => {
    it('should display error message when ContentWrapper has error', () => {
      const contentWrapper = {} as ContentWrapperWithError;
      contentWrapper.error = 'Test error message';
      mockContentLoader.content.set(contentWrapper);
      fixture.detectChanges();

      const compiled = fixture.nativeElement;
      const errorAlert = compiled.querySelector('app-empty-state [role="alert"]');
      expect(errorAlert).toBeTruthy();
      expect(errorAlert.textContent.trim()).toBe('Test error message');
    });

    it('should not show error alert when there is no error', () => {
      const contentWrapper = {} as ContentWrapperWithError;
      contentWrapper.directory = {name: 'test', path: 'test'} as any;
      mockContentLoader.content.set(contentWrapper);
      fixture.detectChanges();

      const compiled = fixture.nativeElement;
      const errorAlert = compiled.querySelector('.alert-danger');
      expect(errorAlert).toBeNull();
    });
  });

  describe('content display', () => {
    it('should show directory content when available', () => {
      const contentWrapper = {} as ContentWrapperWithError;
      contentWrapper.directory = {
        name: 'test',
        path: 'test',
        directories: [],
        media: [],
        metaFile: []
      } as any;
      mockContentLoader.content.set(contentWrapper);

      component.directoryContent.set({
        directories: [],
        mediaGroups: [],
        metaFile: []
      });

      fixture.detectChanges();

      const compiled = fixture.nativeElement;
      const galleryGrid = compiled.querySelector('app-gallery-grid');
      expect(galleryGrid).toBeTruthy();
    });

    it('should show search result when available', () => {
      const contentWrapper = {} as ContentWrapperWithError;
      contentWrapper.searchResult = {
        media: [],
        directories: [],
        resultOverflow: false
      } as any;
      mockContentLoader.content.set(contentWrapper);
      fixture.detectChanges();

      const compiled = fixture.nativeElement;
      const galleryGrid = compiled.querySelector('app-gallery-grid');
      expect(galleryGrid).toBeTruthy();
    });

    it('should show search result overflow warning when applicable', () => {
      const contentWrapper = {} as ContentWrapperWithError;
      contentWrapper.searchResult = {
        media: [],
        directories: [],
        resultOverflow: true
      } as any;
      mockContentLoader.content.set(contentWrapper);
      fixture.detectChanges();

      const compiled = fixture.nativeElement;
      const overflowAlert = compiled.querySelector('.alert-info');
      expect(overflowAlert).toBeTruthy();
      expect(overflowAlert.textContent).toContain('Too many results');
    });
  });

  describe('spinner display', () => {
    it('should show spinner when directory is partial', () => {
      const contentWrapper = {} as ContentWrapperWithError;
      contentWrapper.directory = {
        name: 'test',
        path: 'test',
        isPartial: true
      } as any;
      mockContentLoader.content.set(contentWrapper);
      fixture.detectChanges();

      const compiled = fixture.nativeElement;
      const spinner = compiled.querySelector('app-spinner [role="status"]');
      expect(spinner).toBeTruthy();
    });

    it('should not show spinner when directory is complete', () => {
      const contentWrapper = {} as ContentWrapperWithError;
      contentWrapper.directory = {
        name: 'test',
        path: 'test',
        isPartial: false
      } as any;
      mockContentLoader.content.set(contentWrapper);
      fixture.detectChanges();

      const compiled = fixture.nativeElement;
      const spinner = compiled.querySelector('app-spinner');
      expect(spinner).toBeNull();
    });

    it('should not show spinner when there is an error', () => {
      const contentWrapper = {} as ContentWrapperWithError;
      contentWrapper.error = 'Test error';
      mockContentLoader.content.set(contentWrapper);
      fixture.detectChanges();

      const compiled = fixture.nativeElement;
      const spinner = compiled.querySelector('app-spinner');
      expect(spinner).toBeNull();
    });

    it('should not show spinner when there is search result', () => {
      const contentWrapper = {} as ContentWrapperWithError;
      contentWrapper.searchResult = {
        media: [],
        directories: [],
        resultOverflow: false
      } as any;
      mockContentLoader.content.set(contentWrapper);
      fixture.detectChanges();

      const compiled = fixture.nativeElement;
      const spinner = compiled.querySelector('app-spinner');
      expect(spinner).toBeNull();
    });
  });

  describe('authentication and permissions', () => {
    it('should set showSearchBar based on authentication', async () => {
      mockAuthService.canSearch.mockReturnValue(true);
      await component.ngOnInit();
      expect(component.showSearchBar).toBe(true);

      mockAuthService.canSearch.mockReturnValue(false);
      await component.ngOnInit();
      expect(component.showSearchBar).toBe(false);
    });

    it('should set showShare based on config and authorization', async () => {
      Config.Sharing.enabled = true;
      mockAuthService.isAuthorized.mockReturnValue(true);
      await component.ngOnInit();
      expect(component.showShare).toBe(true);

      Config.Sharing.enabled = false;
      await component.ngOnInit();
      expect(component.showShare).toBe(false);
    });

    it('should set showRandomPhotoBuilder based on config and authorization', async () => {
      Config.RandomPhoto.enabled = true;
      mockAuthService.isAuthorized.mockReturnValue(true);
      await component.ngOnInit();
      expect(component.showRandomPhotoBuilder).toBe(true);

      Config.RandomPhoto.enabled = false;
      await component.ngOnInit();
      expect(component.showRandomPhotoBuilder).toBe(false);
    });
  });

  describe('component lifecycle', () => {
    it('should properly clean up subscriptions on destroy', () => {
      component.ngOnDestroy();
      // If there were subscription errors, they would be thrown here
      expect(() => component.ngOnDestroy()).not.toThrow();
    });
  });

  describe('ShowMarkDown getter', () => {
    it('should return true when markdown is enabled and metaFile has MD files', () => {
      Config.MetaFile.markdown = true;
      component.directoryContent.set({
        directories: [],
        mediaGroups: [],
        metaFile: [{name: 'README.md'} as any]
      });

      const mockMDPipe = TestBed.inject(MDFilesFilterPipe) as any;
      mockMDPipe.transform.mockReturnValue([{name: 'README.md'}]);

      expect(component.ShowMarkDown).toBe(true);
    });

    it('should return false when markdown is disabled', () => {
      Config.MetaFile.markdown = false;
      component.directoryContent.set({
        directories: [],
        mediaGroups: [],
        metaFile: [{name: 'README.md'} as any]
      });

      expect(component.ShowMarkDown).toBe(false);
    });
  });

  describe('ShowMap getter', () => {
    // isPhotoWithLocation follows the content
    const photoWithLocation = () => ({
      directories: [],
      metaFile: [],
      mediaGroups: [{name: '', media: [{metadata: {positionData: {GPSData: {longitude: 19.04, latitude: 47.5}}}}]}]
    } as unknown as GroupedDirectoryContent);

    it('should return true when photos have GPS data and map is enabled', () => {
      component.directoryContent.set(photoWithLocation());
      expect(component.ShowMap).toBe(true);
    });

    it('should return false when map is disabled', () => {
      const originalMapEnabled = component.mapEnabled;
      (component as any).mapEnabled = false;
      component.directoryContent.set(photoWithLocation());

      expect(component.ShowMap).toBe(false);

      (component as any).mapEnabled = originalMapEnabled;
    });
  });
});
