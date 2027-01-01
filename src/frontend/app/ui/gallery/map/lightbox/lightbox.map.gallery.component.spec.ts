import {signal} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {GalleryMapLightboxComponent} from './lightbox.map.gallery.component';
import {MapService} from '../map.service';
import {FullScreenService} from '../../fullscreen.service';
import {ThumbnailManagerService} from '../../thumbnailManager.service';
import {ThemeService} from '../../../../model/theme.service';
import {QueryService} from '../../../../model/query.service';
import {DurationPipe} from '../../../../pipes/DurationPipe';

type ParsedGPX = Awaited<ReturnType<MapService['getMapCoordinates']>>;

class MockMapService {
  get MapLayer() {
    return {name: 'Standard', url: 'https://example.com/{z}/{x}/{y}.png'};
  }
  get DarkMapLayer() {
    return {name: 'Dark', url: 'https://example.com/dark/{z}/{x}/{y}.png'};
  }
  get Layers() {
    return [this.MapLayer, this.DarkMapLayer];
  }
  get ShortAttributions() {
    return '';
  }
  getMapCoordinates = vi.fn<MapService['getMapCoordinates']>();
}

class MockThemeService {
  readonly darkMode = signal(false);
}

class MockFullScreenService {
  readonly fullScreenEnabled = signal(false);
  isFullScreenEnabled = () => false;
}

class MockThumbnailManagerService {
  getIcon = () => ({});
  getThumbnail = () => ({});
}

class MockQueryService {
  getParams = () => ({});
  getQueryString = () => '';
}

describe('GalleryMapLightboxComponent - GPX popup', () => {
  let component: GalleryMapLightboxComponent;
  let fixture: ComponentFixture<GalleryMapLightboxComponent>;
  let mapService: MockMapService;

  beforeEach(async () => {
    mapService = new MockMapService();
    await TestBed.configureTestingModule({
      imports: [GalleryMapLightboxComponent],
      providers: [
        DurationPipe,
        {provide: MapService, useValue: mapService},
        {provide: ThemeService, useClass: MockThemeService},
        {provide: FullScreenService, useClass: MockFullScreenService},
        {provide: ThumbnailManagerService, useClass: MockThumbnailManagerService},
        {provide: QueryService, useClass: MockQueryService},
        provideRouter([]),
      ],
    })
      .overrideComponent(GalleryMapLightboxComponent, {set: {template: ''}})
      .compileComponents();

    fixture = TestBed.createComponent(GalleryMapLightboxComponent);
    component = fixture.componentInstance;
  });

  it('renders GPX filename, name, author, and description strictly as text nodes (GHSA-mm2c-wvwj-2g5g)', () => {
    const xss = '<img src=x onerror="window.__gpxXss = 1"><script>window.__gpxXss = 2</script>';
    const gpx: ParsedGPX = {
      name: 'Track ' + xss,
      author: 'Alice ' + xss,
      description: 'Desc ' + xss,
      path: [],
      markers: [],
      stats: {distance: 1500, duration: 3600000, averageSpeed: 12.34},
    };

    const popup = (component as unknown as {
      getGpxPopup(fileName: string, parsed: ParsedGPX): HTMLElement;
    }).getGpxPopup('file ' + xss + '.gpx', gpx);

    expect(popup.querySelector('img')).toBeNull();
    expect(popup.querySelector('script')).toBeNull();
    expect(popup.querySelectorAll('br')).toHaveLength(2);

    const text = popup.textContent ?? '';
    expect(text).toContain(`file ${xss}.gpx: Track ${xss}`);
    expect(text).toContain(`Author: Alice ${xss}`);
    expect(text).toContain(`Description: Desc ${xss}`);
    expect(text).toContain('1.5 km');
    expect(text).toContain('1h');
    expect(text).toContain('12.3 km/h');
    expect(popup.querySelectorAll('span[title]')).toHaveLength(3);
    expect(popup.querySelectorAll(':scope > div > span[title] > svg')).toHaveLength(3);
  });

  it('binds a popup factory function to the start marker so each open returns a fresh text-only element', async () => {
    const xss = '<img src=x onerror=alert(1)>';
    mapService.getMapCoordinates.mockResolvedValue({
      name: xss,
      author: xss,
      description: xss,
      path: [[{lat: 10, lng: 20}, {lat: 10.01, lng: 20.01}]],
      markers: [],
      stats: {distance: 0, duration: 0, averageSpeed: 0},
    });
    (component as unknown as {leafletMap: unknown}).leafletMap = {
      fitBounds: vi.fn(),
      removeLayer: vi.fn(),
      hasLayer: () => false,
      addLayer: vi.fn(),
    };
    fixture.componentRef.setInput('photos', []);
    fixture.componentRef.setInput('gpxFiles', [{id: 1, name: xss + '.gpx', directory: {name: '.', path: '.'}}]);

    await (component as unknown as {loadGPXFiles(): Promise<void>}).loadGPXFiles();

    const layers = (component as unknown as {
      pathLayersConfigOrdered: { layer: { getLayers(): { getPopup?: () => { getContent(): unknown } | undefined }[] } }[];
    }).pathLayersConfigOrdered;
    const markerWithPopup = layers.flatMap(pl => pl.layer.getLayers()).find(l => l.getPopup?.());
    expect(markerWithPopup).toBeDefined();

    const contentFn = markerWithPopup!.getPopup!()!.getContent();
    expect(typeof contentFn).toBe('function');

    const el1 = (contentFn as () => HTMLElement)();
    const el2 = (contentFn as () => HTMLElement)();
    expect(el1).toBeInstanceOf(HTMLElement);
    expect(el2).toBeInstanceOf(HTMLElement);
    expect(el1).not.toBe(el2);
    expect(el1.querySelector('img')).toBeNull();
    expect(el1.textContent).toContain(`${xss}.gpx: ${xss}`);
    expect(el1.querySelectorAll('svg')).toHaveLength(0);
  });
});
