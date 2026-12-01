import {Component, effect, ElementRef, input, type OnChanges, untracked, viewChild, ChangeDetectionStrategy} from '@angular/core';
import {type PhotoDTO} from '../../../../../common/entities/PhotoDTO';
import {type Dimension, type IRenderable} from '../../../model/IRenderable';
import {GalleryMapLightboxComponent} from './lightbox/lightbox.map.gallery.component';
import {type FileDTO} from '../../../../../common/entities/FileDTO';
import {MAP_TILE_REFERRER_POLICY, MapService} from './map.service';
import {Config} from '../../../../../common/config/public/Config';
import {type LatLngLiteral, Map, type MapOptions, Marker, marker, tileLayer, TileLayer} from 'leaflet';
import {ThemeService} from '../../../model/theme.service';
import {MarkerFactory} from './MarkerFactory';
import {LeafletModule} from '@bluehalo/ngx-leaflet';
import {LeafletResizeGuardDirective} from './leaflet-resize-guard.directive';
import {QueryService} from '../../../model/query.service';
import {Router} from '@angular/router';

@Component({
  selector: 'app-gallery-map',
  templateUrl: './map.gallery.component.html',
  styleUrls: ['./map.gallery.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [GalleryMapLightboxComponent, LeafletModule, LeafletResizeGuardDirective]
})
export class GalleryMapComponent implements OnChanges, IRenderable {
  readonly photos = input.required<PhotoDTO[]>();
  readonly gpxFiles = input.required<FileDTO[]>();
  readonly mapElement = viewChild<ElementRef>('map');

  leafletMap!: Map; // set by onMapReady(), before the map shows
  layers!: { light: TileLayer, dark: TileLayer }; // set by initThemeModes(), which the constructor calls

  options: MapOptions = {
    zoomControl: false,
    dragging: false,
    keyboard: false,
    tapHold: false,
    doubleClickZoom: false,
    boxZoom: false,
    zoom: 0,
    center: [0, 0],
  };
  markerLayer: Marker[] = [];

  constructor(public mapService: MapService,
              private queryService: QueryService,
              private router: Router,
              private themeService: ThemeService) {
    this.initThemeModes();
  }

  initThemeModes() {
    this.layers = {
      'light': tileLayer(this.mapService.MapLayer.url, {
        attribution: this.mapService.ShortAttributions,
        referrerPolicy: MAP_TILE_REFERRER_POLICY,
      }),
      'dark':
        tileLayer(this.mapService.DarkMapLayer.url, {
          attribution: this.mapService.ShortAttributions,
          referrerPolicy: MAP_TILE_REFERRER_POLICY,
        })
    };
    if (this.themeService.darkMode()) {
      this.options.layers = [this.layers.dark];
    } else {
      this.options.layers = [this.layers.light];
    }
    // update map theme on dark theme
    // effect: swapping the Leaflet layer is an imperative call to a third-party library
    effect(() => {
      const isDark = this.themeService.darkMode();
      untracked(() => this.applyTheme(isDark));
    });
  }

  private applyTheme(isDark: boolean): void {
    if (!this.leafletMap) {
      return;
    }

    if (isDark) {
      if (this.leafletMap.hasLayer(this.layers.dark)) {
        return;
      }
      this.leafletMap.removeLayer(this.layers.light);
      this.leafletMap.addLayer(this.layers.dark);
    } else {
      if (this.leafletMap.hasLayer(this.layers.light)) {
        return;
      }
      this.leafletMap.removeLayer(this.layers.dark);
      this.leafletMap.addLayer(this.layers.light);
    }
  }

  onMapReady(map: Map): void {
    this.leafletMap = map;
    if (!this.leafletMap) {
      return;
    }
    if (this.markerLayer.length > 0) {
      this.leafletMap.setView(this.markerLayer[0].getLatLng(), 99);
      this.leafletMap.fitBounds(
        this.markerLayer.map(
          (mp): [number, number] =>
            [mp.getLatLng().lat, mp.getLatLng().lng] as [number, number]
        )
      );
    }
    this.leafletMap.setZoom(0);
  }

  ngOnChanges(): void {
    this.markerLayer = this.photos()
      .filter((p): boolean => {
        const gps = p.metadata?.positionData?.GPSData;
        // 0 is a valid coordinate (the equator, the prime meridian)
        return typeof gps?.latitude === 'number' && typeof gps?.longitude === 'number';
      })
      .slice(0, Config.Map.maxPreviewMarkers)
      .map((p): Marker => {
        return marker({
          // filtered above: only photos with coordinates
          lat: p.metadata.positionData!.GPSData!.latitude,
          lng: p.metadata.positionData!.GPSData!.longitude,
        } as LatLngLiteral).setIcon(MarkerFactory.defIconSmall);
      });

    if (this.leafletMap && this.markerLayer.length > 0) {
      this.options.center = this.markerLayer[0].getLatLng();
      this.leafletMap.setView(this.markerLayer[0].getLatLng(), 99);
      this.leafletMap.fitBounds(
        this.markerLayer.map(
          (mp): [number, number] =>
            [mp.getLatLng().lat, mp.getLatLng().lng] as [number, number]
        )
      );
      this.leafletMap.setZoom(0);
    }
  }

  click(): void {
    this.router.navigate([], {
      queryParams: this.queryService.getParams({map:true}),
    });
  }

  /**
   * An arrow function: the map lightbox calls it when it opens or closes, so the page layout is not
   * measured on every change detection.
   */
  public readonly getDimension = (): Dimension => {
    const element = this.mapElement()?.nativeElement as HTMLElement | undefined;
    const offsetParent = element?.parentElement?.offsetParent as HTMLElement | null | undefined;
    if (!element || isNaN(offsetParent?.offsetTop as number)) {
      return {top: 0, left: 0, width: 0, height: 0};
    }
    return {
      top: offsetParent!.offsetTop, // checked above
      left: element.parentElement!.offsetLeft,
      width: element.offsetWidth,
      height: element.offsetHeight,
    };
  };
}

