import {signal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {NgIconsModule} from '@ng-icons/core';
import {ionCalendarOutline, ionFolderOutline, ionImageOutline, ionLocationOutline, ionPricetagOutline, ionVideocamOutline} from '@ng-icons/ionicons';
import {By} from '@angular/platform-browser';
import {LeafletDirective} from '@bluehalo/ngx-leaflet';
import {Marker, TileLayer} from 'leaflet';

import {InfoPanelLightboxComponent} from './info-panel.lightbox.gallery.component';
import {QueryService} from '../../../../model/query.service';
import {MapService} from '../../map/map.service';
import {AuthenticationService} from '../../../../model/network/authentication.service';
import {ThemeService} from '../../../../model/theme.service';
import {ContentLoaderService} from '../../contentLoader.service';
import {MediaDTO} from '../../../../../../common/entities/MediaDTO';

class MockQueryService {
  getParams() {
    return {};
  }
}

class MockMapService {
  get MapLayer() {
    return {url: ''};
  }

  get DarkMapLayer() {
    return {url: ''};
  }

  get ShortAttributions() {
    return '';
  }
}

class MockAuthenticationService {
  canSearch() {
    return false;
  }
}

class MockThemeService {
  readonly darkMode = signal(false);
}

class MockContentLoaderService {
  isSearchResult() {
    return false;
  }
}

function makePhoto(overrides: any = {}): MediaDTO {
  return {
    name: 'IMG_7936.HEIC',
    directory: {name: 'vacation', path: '/photos'},
    metadata: {
      size: {width: 4032, height: 3024},
      creationDate: Date.now(),
      fileSize: 2048000,
    },
    ...overrides,
  } as MediaDTO;
}

describe('InfoPanelLightboxComponent - Live Photo', () => {
  let component: InfoPanelLightboxComponent;
  let fixture: ComponentFixture<InfoPanelLightboxComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        InfoPanelLightboxComponent,
        NgIconsModule.withIcons({
          ionImageOutline,
          ionVideocamOutline,
          ionCalendarOutline,
          ionFolderOutline,
          ionLocationOutline,
          ionPricetagOutline,
        }),
      ],
      providers: [
        provideRouter([]),
        {provide: QueryService, useClass: MockQueryService},
        {provide: MapService, useClass: MockMapService},
        {provide: AuthenticationService, useClass: MockAuthenticationService},
        {provide: ThemeService, useClass: MockThemeService},
        {provide: ContentLoaderService, useClass: MockContentLoaderService},
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(InfoPanelLightboxComponent);
    component = fixture.componentInstance;
  });

  const setMedia = (media: MediaDTO): void => fixture.componentRef.setInput('media', media);
  const markers = (): Marker[] => component.mapLayers().filter((l): l is Marker => l instanceof Marker);

  it('exposes a focusable directory link with hover and focus underlines', () => {
    vi.spyOn(TestBed.inject(ContentLoaderService), 'isSearchResult').mockReturnValue(true);
    setMedia(makePhoto({directory: {path: '/', name: 'Family'}}));
    fixture.detectChanges();
    const link = (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('a.dir-link');
    expect(link!.getAttribute('href')).toBe('/gallery/Family');
    link!.focus();
    expect(document.activeElement).toBe(link);
    const styles = [...document.head.querySelectorAll('style')].map(style => style.textContent).join('\n');
    expect(styles).toMatch(/a\.dir-link[^,{]*:hover[^,{]*,\s*a\.dir-link[^,{]*:focus-visible[^{]*\{\s*text-decoration:\s*underline/);
  });

  it('should show companion video row when media is a Live Photo', () => {
    setMedia(makePhoto({
      liveVideoPath: 'vacation/IMG_7936_HEVC.MOV',
      liveVideoInfo: {
        name: 'IMG_7936_HEVC.MOV',
        size: {width: 1920, height: 1080},
        fileSize: 4500000,
        duration: 3000,
      },
    }));
    fixture.detectChanges();

    const root: HTMLElement = fixture.nativeElement;
    const rows = root.querySelectorAll('.row');
    const videoRow = Array.from(rows).find(
      row => row.querySelector('ng-icon[name="ionVideocamOutline"]')
    );
    expect(videoRow).toBeTruthy();
    expect(videoRow!.textContent).toContain('IMG_7936_HEVC.MOV');
    expect(videoRow!.textContent).toContain('1920');
    expect(videoRow!.textContent).toContain('1080');
  });

  it('should not show companion video row for regular photos', () => {
    setMedia(makePhoto());
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    // Should not have a videocam icon in the file info area
    // (videocam may appear in other sections for regular videos)
    const fileInfoRows = el.querySelectorAll('.row[title="File information and properties"], .row[title="Companion video"]');
    let hasCompanionRow = false;
    fileInfoRows.forEach(row => {
      if (row.getAttribute('title') === 'Companion video') {
        hasCompanionRow = true;
      }
    });
    expect(hasCompanionRow).toBe(false);
  });

  it('isLivePhoto() should return true when liveVideoPath is set', () => {
    setMedia(makePhoto({
      liveVideoPath: 'vacation/IMG_7936_HEVC.MOV',
    }));
    expect(component.isLivePhoto()).toBe(true);
  });

  it('isLivePhoto() should return false for regular photos', () => {
    setMedia(makePhoto());
    expect(component.isLivePhoto()).toBe(false);
  });

  it('should place a marker and recenter the map when switching photos', () => {
    setMedia(makePhoto({
      metadata: {
        size: {width: 4032, height: 3024},
        creationDate: Date.now(),
        fileSize: 2048000,
        positionData: {GPSData: {latitude: 47.4979, longitude: 19.0402}},
      },
    }));
    fixture.detectChanges();

    expect(component.mapCenter()).toEqual(expect.objectContaining({lat: 47.4979, lng: 19.0402}));
    expect(markers()).toHaveLength(1);
    expect(markers()[0].getLatLng()).toEqual(expect.objectContaining({lat: 47.4979, lng: 19.0402}));

    const leafletDir = fixture.debugElement.query(By.directive(LeafletDirective))?.injector.get(LeafletDirective);
    expect(leafletDir).toBeTruthy();
    expect(leafletDir.center).toEqual(expect.objectContaining({lat: 47.4979, lng: 19.0402}));

    // Switch to a second photo (including 0 coordinate on prime meridian)
    setMedia(makePhoto({
      name: 'Greenwich.jpg',
      metadata: {
        size: {width: 4032, height: 3024},
        creationDate: Date.now(),
        fileSize: 2048000,
        positionData: {GPSData: {latitude: 51.4779, longitude: 0}},
      },
    }));
    fixture.detectChanges();

    expect(component.mapCenter()).toEqual(expect.objectContaining({lat: 51.4779, lng: 0}));
    expect(markers()).toHaveLength(1);
    expect(markers()[0].getLatLng()).toEqual(expect.objectContaining({lat: 51.4779, lng: 0}));
    expect(leafletDir.center).toEqual(expect.objectContaining({lat: 51.4779, lng: 0}));

    // Switch to a photo without GPS
    setMedia(makePhoto({name: 'NoGps.jpg'}));
    fixture.detectChanges();

    expect(component.mapCenter()).toBeNull();
    expect(markers()).toHaveLength(0);
    expect(fixture.nativeElement.querySelector('#map')).toBeNull();
  });

  // the panel stays open while the lightbox goes to the next photo
  it('shows the keywords of the photo it shows now', () => {
    const withKeywords = (name: string, keywords: string[]): MediaDTO => makePhoto({
      name, metadata: {size: {width: 4032, height: 3024}, creationDate: Date.now(), keywords},
    });
    const keywordsText = (): string | null => fixture.nativeElement.querySelector('.keywords')?.textContent ?? null;
    setMedia(withKeywords('first.jpg', ['beach']));
    fixture.detectChanges();
    expect(keywordsText()).toContain('beach');

    setMedia(withKeywords('second.jpg', ['mountain']));
    fixture.detectChanges();
    expect(keywordsText()).toContain('mountain');
    expect(keywordsText()).not.toContain('beach');

    setMedia(makePhoto({name: 'third.jpg'}));
    fixture.detectChanges();
    expect(keywordsText()).toBeNull();
  });

  it('switches the map tiles with the dark mode', () => {
    const theme = TestBed.inject(ThemeService) as unknown as MockThemeService;
    setMedia(makePhoto());
    const tiles = (): TileLayer[] => component.mapLayers().filter((l): l is TileLayer => l instanceof TileLayer);
    const light = tiles();
    expect(light).toHaveLength(1);
    theme.darkMode.set(true);
    expect(tiles()).toHaveLength(1);
    expect(tiles()[0]).not.toBe(light[0]);
    theme.darkMode.set(false);
    expect(tiles()[0]).toBe(light[0]);
  });
});
