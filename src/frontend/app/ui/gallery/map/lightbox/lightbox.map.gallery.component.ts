import {Component, effect, ElementRef, HostListener, input, type OnChanges, type OnDestroy, type SimpleChanges, signal, untracked, viewChild, ChangeDetectionStrategy, OnInit} from '@angular/core';
import {type PhotoDTO} from '../../../../../../common/entities/PhotoDTO';
import {type Dimension} from '../../../../model/IRenderable';
import {FullScreenService} from '../../fullscreen.service';
import {IconThumbnail, Thumbnail, ThumbnailBase, ThumbnailManagerService,} from '../../thumbnailManager.service';
import {MediaIcon} from '../../MediaIcon';
import {Media} from '../../Media';
import {PageHelper} from '../../../../model/page.helper';
import {type FileDTO} from '../../../../../../common/entities/FileDTO';
import {Utils} from '../../../../../../common/Utils';
import {Config} from '../../../../../../common/config/public/Config';
import {MAP_TILE_REFERRER_POLICY, MapService} from '../map.service';
import {
  control,
  Control,
  DivIcon,
  divIcon,
  featureGroup,
  FeatureGroup,
  icon,
  latLng,
  LatLngBounds,
  type LatLngLiteral,
  Map,
  type Layer,
  type MapOptions,
  Marker,
  marker,
  type MarkerCluster,
  type MarkerClusterGroup,
  Point,
  polyline,
  tileLayer,
  TileLayer
} from 'leaflet';
import 'leaflet.markercluster';
import {ThemeService} from '../../../../model/theme.service';
import {Subscription} from 'rxjs';
import {MarkerFactory} from '../MarkerFactory';
import {ionImageOutline, ionSpeedometerOutline, ionTimeOutline, ionTrailSignOutline, ionWarningOutline} from '@ng-icons/ionicons';
import {LeafletControlLayersConfig, LeafletModule} from '@bluehalo/ngx-leaflet';
import {LeafletResizeGuardDirective} from '../leaflet-resize-guard.directive';

import {NgIconComponent} from '@ng-icons/core';
import {DurationPipe} from '../../../../pipes/DurationPipe';
import {ActivatedRoute, type Params, Router} from '@angular/router';
import {QueryParams} from '../../../../../../common/QueryParams';
import {QueryService} from '../../../../model/query.service';


@Component({
  selector: 'app-gallery-map-lightbox',
  styleUrls: ['./lightbox.map.gallery.component.css'],
  templateUrl: './lightbox.map.gallery.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    LeafletModule, LeafletResizeGuardDirective,
    NgIconComponent
]
})
export class GalleryMapLightboxComponent implements OnChanges, OnDestroy, OnInit {
  readonly photos = input.required<PhotoDTO[]>();
  readonly gpxFiles = input.required<FileDTO[]>();
  /** Read only when the lightbox opens or closes, so the parent is not measured on every change detection. */
  readonly getParentDimension = input.required<() => Dimension>();
  // the view state changes after timers and route changes, so it is signals
  public readonly lightboxDimension = signal<Dimension>({
    top: 0,
    left: 0,
    width: 0,
    height: 0,
  });
  public readonly mapDimension = signal<Dimension>({
    top: 0,
    left: 0,
    width: 0,
    height: 0,
  });
  public readonly visible = signal(false);
  public readonly controllersVisible = signal(false);
  public readonly opacity = signal(1.0);
  readonly elementRef = viewChild.required<ElementRef>('root');
  public mapOptions: MapOptions = {
    zoom: 2,
    // setting max zoom is needed to MarkerCluster https://github.com/Leaflet/Leaflet.markercluster/issues/611
    maxZoom: 2,
    center: latLng(0, 0),
  };
  // set by the constructor, which throws without them
  defLayer!: TileLayer;
  darkLayer!: TileLayer;
  mapLayerControl: Control.Layers;
  private routeSubscription: Subscription | null = null;
  private smallIconSize = new Point(
    Config.Media.Photo.iconSize * 0.75,
    Config.Media.Photo.iconSize * 0.75
  );
  private iconSize = new Point(
    Config.Media.Photo.iconSize,
    Config.Media.Photo.iconSize
  );
  private usedIconSize = this.iconSize;
  private mapLayersControlOption: LeafletControlLayersConfig & {
    overlays: {
      Photos: MarkerClusterGroup;
      [name: string]: FeatureGroup;
    };
  } = {
    baseLayers: {},
    overlays: {
      Photos: MarkerFactory.createMarkerClusterGroup({
        maxClusterRadius: 20,
        iconCreateFunction: (cluster: MarkerCluster) => {
          const childCount = cluster.getChildCount();
          let size: number;
          let c = ' marker-cluster-';
          if (childCount < 10) {
            c += 'small';
            size = 30;
          } else if (childCount < 100) {
            c += 'medium';
            size = 40;
          } else {
            c += 'large';
            size = 50;
          }

          return divIcon({
            html: '<div><span>' + childCount + '</span></div>',
            className: 'marker-cluster' + c,
            iconSize: new Point(size, size),
          });
        },
      }),
    },
  };
  // ordered list
  private pathLayersConfigOrdered: {
    name: string,
    layer: FeatureGroup,
    themes?: {
      matchers?: RegExp[],
      theme?: { color: string, dashArray: string },
      icon?: DivIcon
    }[],
  }[] = [];
  private thumbnailsOnLoad: ThumbnailBase[] = [];
  private leafletMap!: Map; // set by onMapReady(), before the map shows
  // the delayed end of the close animation; the map may be gone before it runs (the page was left)
  private hideTimer: number | null = null;
  private destroyed = false;
  private longPathSEPairs: Record<string, number> = {}; // stores how often a long distance path pair comes up

  constructor(
    public fullScreenService: FullScreenService,
    private thumbnailService: ThumbnailManagerService,
    public mapService: MapService,
    private themeService: ThemeService,
    private route: ActivatedRoute,
    private queryService: QueryService,
    private router: Router,
    private durationPipe: DurationPipe
  ) {
    this.setUpPathLayers();
    const layers: Layer[] = [this.mapLayersControlOption.overlays.Photos];
    this.mapOptions.layers = layers;
    this.pathLayersConfigOrdered.forEach(pl => layers.push(pl.layer));
    for (const l of mapService.Layers) {
      const tl = tileLayer(l.url, {attribution: mapService.Attributions, referrerPolicy: MAP_TILE_REFERRER_POLICY});
      if (l.url === mapService.MapLayer.url) {
        this.defLayer = tl;
      }
      if (l.url === mapService.DarkMapLayer.url) {
        this.darkLayer = tl;
      }
      this.mapLayersControlOption.baseLayers[l.name] = tl;
    }
    if (!this.defLayer || !this.darkLayer) {
      throw new Error('Cant find default or dark layer');
    }
    layers.push(this.themeService.darkMode() ? this.darkLayer : this.defLayer);

    this.mapLayerControl = control.layers(
      this.mapLayersControlOption.baseLayers,
      this.mapLayersControlOption.overlays,
      {position: 'bottomright'}
    );

    // update map theme on dark theme
    // effect: swapping the Leaflet layer is an imperative call to a third-party library
    effect(() => {
      this.themeService.darkMode();
      untracked(this.selectBaseLayer);
    });
  }

  private static getScreenWidth(): number {
    return window.innerWidth;
  }

  private static getScreenHeight(): number {
    return window.innerHeight;
  }

  private static getScreenDimension(): Dimension {
    return {
      top: 0,
      left: 0,
      width: GalleryMapLightboxComponent.getScreenWidth(),
      height: GalleryMapLightboxComponent.getScreenHeight(),
    };
  }

  setUpPathLayers() {
    Config.Map.MapPathGroupConfig.forEach((conf) => {
      let nameI18n = conf.name;
      switch (conf.name) {
        case 'Sport':
          nameI18n = $localize`Sport`;
          break;
        case 'Transportation':
          nameI18n = $localize`Transportation`;
          break;
        case 'Other paths':
          nameI18n = $localize`Other paths`;
          break;
      }
      const pl = {
        name: nameI18n,
        layer: featureGroup([]),
        themes: conf.matchers.map(ths => {
          return {
            matchers: ths.matchers.map(s => new RegExp(s, 'i')),
            theme: ths.theme,
            icon: MarkerFactory.getSvgIcon({
              color: ths.theme.color,
              svgItems: ths.theme.svgIcon?.items,
              viewBox: ths.theme.svgIcon?.viewBox
            })
          };
        })
      };

      this.pathLayersConfigOrdered.push(pl);

    });
    if (this.pathLayersConfigOrdered.length === 0) {
      this.pathLayersConfigOrdered.push({name: $localize`Other paths`, layer: featureGroup([])});
    }

    this.pathLayersConfigOrdered.forEach(pl => {
      this.mapLayersControlOption.overlays[pl.name] = pl.layer;
    });
  }

  ngOnInit(): void {
    this.routeSubscription = this.route.queryParams.subscribe(
      (params: Params) => {
        if (params[QueryParams.gallery.map.show]) {
          this.show().catch(console.error);
        } else {
          this.hide();
        }
      }
    );
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.routeSubscription?.unsubscribe();
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (this.visible() === false) {
      return;
    }
    if (changes['photos'] || changes['gpxFiles']) {
      this.showImages();
    }
  }


  @HostListener('window:resize')
  async onResize(): Promise<void> {
    this.lightboxDimension.set(GalleryMapLightboxComponent.getScreenDimension());
    this.mapDimension.set(GalleryMapLightboxComponent.getScreenDimension());
    await Utils.wait(0);
    if (!this.destroyed) {
      this.leafletMap.invalidateSize();
    }
  }

  showImages(): void {
    this.clearImages();

    // make sure to enable photos layers when opening map
    if (
      this.leafletMap &&
      !this.leafletMap.hasLayer(this.mapLayersControlOption.overlays.Photos)
    ) {
      this.leafletMap.addLayer(this.mapLayersControlOption.overlays.Photos);
    }
    this.thumbnailsOnLoad = [];
    this.photos()
      .filter((p): boolean => {
        return !!(
          p.metadata &&
          p.metadata.positionData &&
          p.metadata.positionData.GPSData &&
          p.metadata.positionData.GPSData.latitude &&
          p.metadata.positionData.GPSData.longitude
        );
      })
      .forEach((p): void => {
        // filtered above: only photos with coordinates
        const mkr = marker({
          lat: p.metadata.positionData!.GPSData!.latitude!,
          lng: p.metadata.positionData!.GPSData!.longitude!,
        });
        this.mapLayersControlOption.overlays.Photos.addLayer(mkr);
        let width = 500;
        let height = 500;
        const size = p.metadata.size;
        if (size.width > size.height) {
          height = width * (size.height / size.width);
        } else {
          width = height * (size.width / size.height);
        }
        const photoTh = this.thumbnailService.getLazyThumbnail(
          new Media(p, width, height)
        );
        this.thumbnailsOnLoad.push(photoTh);

        // Setting popup photo
        const setPopUpPhoto = () => {
          const photoPopup =
            `<img style="width: ${width}px; height: ${height}px" ` +
            `class="clickable" ` +
            `src="${photoTh.Src}" alt="preview">`;
          if (!mkr.getPopup()) {
            mkr.bindPopup(photoPopup, {minWidth: width});
          } else {
            mkr.setPopupContent(photoPopup);
          }
          mkr.on('popupopen', () => {
            const popup = mkr.getPopup();
            const container = popup?.getElement();
            if (container) {
              const img = container.querySelector('img');
              if (img) {
                img.onclick = () => {
                  this.router.navigate([], {
                    queryParams: this.queryService.getParams({media: p}),
                  }).catch(console.error);
                };
              }
            }
          });
        };

        if (photoTh.Available) {
          setPopUpPhoto();
        } else {
          const noPhotoPopup = `<div class="lightbox-map-gallery-component-preview-loading"
                                 style="width: ${width}px; height: ${height}px">
                  ${photoTh.Error ? ionWarningOutline : ionImageOutline}
                  </div>`;

          mkr.bindPopup(noPhotoPopup, {minWidth: width});
          mkr.on('popupopen', () => {
            photoTh.load();
            photoTh.CurrentlyWaiting = true;
          });
          photoTh.OnLoad = setPopUpPhoto;
        }

        mkr.setIcon(MarkerFactory.defIcon);
        // Setting photo icon
        if (Config.Map.useImageMarkers === true) {
          mkr.on('add', () => {
            mkr.off('add');
            const iconTh = this.thumbnailService.getIcon(new MediaIcon(p));
            this.thumbnailsOnLoad.push(iconTh);
            iconTh.Visible = true;
            const setIcon = () => {
              mkr.setIcon(
                icon({
                  iconUrl: iconTh.Src!, // set when the icon is available, see below
                  iconSize: this.usedIconSize, // size of the icon
                  className: 'photo-icon',
                })
              );
              mkr.options.alt = p.name;
              mkr.on('mouseover', () => {
                mkr.getIcon().options.iconSize = [
                  this.usedIconSize.x * 1.5,
                  this.usedIconSize.y * 1.5,
                ];
                mkr.setIcon(mkr.getIcon());
              });
              mkr.on('mouseout', () => {
                mkr.getIcon().options.iconSize = this.usedIconSize;
                mkr.setIcon(mkr.getIcon());
              });
            };
            if (iconTh.Available === true) {
              setIcon();
            } else {
              iconTh.OnLoad = setIcon;
            }
          });
        }
      });
    if (this.gpxFiles()) {
      this.loadGPXFiles().catch(console.error);
    }
  }

  public loadPreview(mp: MapPhoto): void {
    mp.preview.thumbnail.load();
    mp.preview.thumbnail.CurrentlyWaiting = true;
  }

  clearMap() {
    this.clearImages();
    this.clearPath();
  }

  clearImages(): void {
    this.thumbnailsOnLoad.forEach((th): void => {
      th.destroy();
    });
    this.thumbnailsOnLoad = [];

    this.mapLayersControlOption.overlays.Photos.clearLayers();
  }

  clearPath(): void {
    this.pathLayersConfigOrdered.forEach(p => {
      p.layer.clearLayers();
      this.mapLayerControl.removeLayer(
        p.layer
      );
    });
    this.longPathSEPairs = {};

  }

  @HostListener('window:keydown', ['$event'])
  onKeyPress(event: KeyboardEvent): void {
    if (this.visible() !== true) {
      return;
    }
    switch (event.key) {
      case 'f':
      case 'F':
        if (this.fullScreenService.isFullScreenEnabled()) {
          this.fullScreenService.exitFullScreen();
        } else {
          this.fullScreenService.showFullScreen(this.elementRef().nativeElement);
        }
        break;
      case 'Escape':
        this.close();
        break;
    }
  }

  onMapReady(map: Map): void {
    this.leafletMap = map;
    this.leafletMap.setMaxZoom(undefined as unknown as number); // no limit: the zoom of the layers
    this.leafletMap.zoomControl.setPosition('bottomright');
    this.mapLayerControl.addTo(this.leafletMap);
  }

  onLeafletZoom(): void {
    if (Config.Map.useImageMarkers === false) {
      return;
    }
    if (
      (this.leafletMap.getZoom() < 15 &&
        this.usedIconSize === this.smallIconSize) ||
      (this.leafletMap.getZoom() >= 15 && this.usedIconSize === this.iconSize)
    ) {
      // all set no change needed
      return;
    }
    this.usedIconSize =
      this.leafletMap.getZoom() < 15 ? this.smallIconSize : this.iconSize;
    (
      this.mapLayersControlOption.overlays.Photos.getLayers() as Marker[]
    ).forEach((mkr) => {
      // if alt is not present icon is not yet set, so do not change the size
      if (!mkr.options.alt) {
        return;
      }
      mkr.getIcon().options.iconSize = this.usedIconSize;
      mkr.setIcon(mkr.getIcon());
    });
  }

  public close() {
    this.router
      .navigate([], {queryParams: this.queryService.getParams()})
      .catch(console.error);

  }

  private async show(): Promise<void> {
    if (this.visible() === true) {
      return;
    }
    this.clearMap();
    this.visible.set(true);
    this.opacity.set(1.0);
    const from = Utils.clone(this.getParentDimension()());
    from.top -= PageHelper.ScrollY;
    this.lightboxDimension.set(from);
    this.mapDimension.set(GalleryMapLightboxComponent.getScreenDimension());
    this.showImages();
    //  this.centerMap();
    PageHelper.hideScrollY('map-lightbox');
    await Utils.wait(0);
    this.lightboxDimension.set(GalleryMapLightboxComponent.getScreenDimension());
    await Utils.wait(350);
    if (this.destroyed) {
      return;
    }
    this.leafletMap.invalidateSize();
    this.centerMap();
    this.controllersVisible.set(true);
  }

  private hide(): void {
    if (this.visible() === false) {
      this.clearMap();
      return;
    }
    this.fullScreenService.exitFullScreen();
    this.controllersVisible.set(false);
    const to = this.getParentDimension()();

    // if target image out of screen -> scroll to there
    if (
      PageHelper.ScrollY > to?.top ||
      PageHelper.ScrollY + GalleryMapLightboxComponent.getScreenHeight() <
      to?.top
    ) {
      PageHelper.ScrollY = to?.top;
    }

    this.lightboxDimension.set({...to, top: to.top - PageHelper.ScrollY});
    PageHelper.showScrollY('map-lightbox');
    this.opacity.set(0.0);
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
    }
    this.hideTimer = window.setTimeout((): void => {
      this.hideTimer = null;
      this.visible.set(false);
      this.clearMap();
      // the map is hidden: an animated zoom would only start a transition that can outlive the map
      this.leafletMap.setZoom(2, {animate: false});
    }, 500);
  }

  private selectBaseLayer = () => {
    if (!this.leafletMap) {
      return;
    }
    if (this.leafletMap.hasLayer(this.defLayer) && this.themeService.darkMode()) {
      this.leafletMap.removeLayer(this.defLayer);
      this.leafletMap.addLayer(this.darkLayer);
    }
    if (this.leafletMap.hasLayer(this.darkLayer) && !this.themeService.darkMode()) {
      this.leafletMap.removeLayer(this.darkLayer);
      this.leafletMap.addLayer(this.defLayer);
    }
  };

  private centerMap(): void {
    let bounds: LatLngBounds | null = null;
    for (const k of Object.keys(this.mapLayersControlOption.overlays)) {
      const b = this.mapLayersControlOption?.overlays?.[k]?.getBounds();
      if (!b) {
        continue;
      }
      if (!bounds) {
        bounds = b;
        continue;
      }
      bounds.extend(b);
    }
    if (!bounds) {
      return;
    }
    // no zoom animation: Leaflet 1.9.4's remove() does not stop it, so leaving the page while it runs threw in its
    // transition end on the removed map; the lightbox's own opening animation covers this step anyway
    this.leafletMap.fitBounds(bounds, {animate: false});
  }

  private addArchForLongDistancePaths(path: LatLngLiteral[]) {

    for (let i = 0; i < path.length - 1; ++i) {
      const dst = (a: LatLngLiteral, b: LatLngLiteral) => {
        return Math.sqrt(Math.pow(a.lat - b.lat, 2) +
          Math.pow(a.lng - b.lng, 2));
      };

      /**
       * Sort points then prints them as string
       * @param a
       * @param b
       */
      const getKey = (a: LatLngLiteral, b: LatLngLiteral) => {
        const KEY_PRECISION = 2;
        if (parseFloat(a.lat.toFixed(KEY_PRECISION)) > parseFloat(b.lat.toFixed(KEY_PRECISION))) {
          const tmp = b;
          b = a;
          a = tmp;
        } else if (a.lat.toFixed(KEY_PRECISION) == b.lat.toFixed(KEY_PRECISION)) { // let's keep string so no precision issue
          if (parseFloat(a.lng.toFixed(KEY_PRECISION)) > parseFloat(b.lng.toFixed(KEY_PRECISION))) {
            const tmp = b;
            b = a;
            a = tmp;
          }
        }
        return `${a.lat.toFixed(KEY_PRECISION)},${a.lng.toFixed(KEY_PRECISION)},${b.lat.toFixed(KEY_PRECISION)},${b.lng.toFixed(KEY_PRECISION)}`;

      };
      if (Math.abs(path[i].lng - path[i + 1].lng) > Config.Map.bendLongPathsTrigger) {
        const s = path[i];
        const e = path[i + 1];
        const k = getKey(s, e);
        this.longPathSEPairs[k] = (this.longPathSEPairs[k] || 0) + 1;
        const occurrence = this.longPathSEPairs[k] - 1;
        // transofrming occurrence to the following
        // 0, 1, -1, 2, -2, 3, -3;
        // 0, 1,  2, 3,  4, 6,  7;
        const multip = (((occurrence) % 2 == 1 ? 1 : -1) * Math.floor((occurrence + 1) / 2));
        const archScale = 0.3 + multip * 0.1;
        const d = dst(s, e); //start end distance
        const newPoints: LatLngLiteral[] = [];

        const N = Math.round(d / Config.Map.bendLongPathsTrigger); // number of new points
        const m: LatLngLiteral = { //mid point
          lat: (s.lat + e.lat) / 2,
          lng: (s.lng + e.lng) / 2,
        };
        const md = d / 2; // distance of the ends form mid point
        for (let j = 1; j < N; ++j) {
          const p = {
            lat: s.lat + (j / N) * (e.lat - s.lat),
            lng: s.lng + (j / N) * (e.lng - s.lng)
          };
          // simple pythagorean to have something like an arch.
          const a = dst(p, m);
          const c = md;
          const b = Math.sqrt(Math.pow(c, 2) - Math.pow(a, 2));
          p.lat += b * archScale;//* d10p;

          newPoints.push(p);
        }
        newPoints.forEach(mc => {

          const mkr = marker(mc);
          mkr.setIcon(MarkerFactory.defIconSmall);
        });

        path.splice(i + 1, 0, ...newPoints);
        i += newPoints.length;
      }
    }

  }


  /**
   * The name, author, description and stats of a GPX track.
   * The texts come from the file (not trusted), so they are only set as text (GHSA-mm2c-wvwj-2g5g).
   */
  private getGpxPopup(fileName: string, gpx: Awaited<ReturnType<MapService['getMapCoordinates']>>): HTMLElement {
    const popup = document.createElement('div');
    const addLine = (text: string): void => {
      if (popup.childNodes.length > 0) {
        popup.append(document.createElement('br'));
      }
      popup.append(text);
    };
    addLine(`${fileName}: ${gpx.name}`);
    if (gpx.author) {
      addLine('Author: ' + gpx.author);
    }
    if (gpx.description) {
      addLine('Description: ' + gpx.description);
    }

    const stats: { title: string, icon: string, text: string }[] = [];
    const {distance = 0, duration = 0, averageSpeed = 0} = gpx.stats ?? {};
    if (distance > 0) {
      stats.push({title: 'Distance', icon: ionTrailSignOutline, text: this.formatDistance(distance)});
    }
    if (duration > 0) {
      stats.push({title: 'Duration', icon: ionTimeOutline, text: this.durationPipe.transform(duration * 1000)}); // DurationPipe takes ms
    }
    if (averageSpeed > 0) {
      stats.push({title: 'Average Speed', icon: ionSpeedometerOutline, text: averageSpeed.toFixed(1) + ' km/h'});
    }
    if (stats.length > 0) {
      const row = document.createElement('div');
      row.style.cssText = 'margin-top: 8px; display: flex; gap: 12px; align-items: center;';
      for (const stat of stats) {
        const span = document.createElement('span');
        span.title = stat.title;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 512 512');
        svg.setAttribute('style', 'width: 16px; height: 16px; vertical-align: middle;');
        svg.innerHTML = stat.icon; // a static icon of the app
        span.append(svg, ' ' + stat.text);
        row.append(span);
      }
      popup.append(row);
    }
    return popup;
  }

  private async loadGPXFiles(): Promise<void> {
    this.clearPath();
    if (this.gpxFiles().length === 0) {
      this.pathLayersConfigOrdered.forEach(p => {
        // remove from controls
        this.mapLayerControl.removeLayer(p.layer);
        // remove from map
        if (this.leafletMap) {
          this.leafletMap.removeLayer(p.layer);
        }
      });
      return;
    }

    const loadAFile = async (file: FileDTO) => {
      const parsedGPX = await this.mapService.getMapCoordinates(file);

      let pathLayer: { layer: FeatureGroup, icon: DivIcon, theme?: { color?: string, dashArray?: string } } | undefined;
      for (const pl of this.pathLayersConfigOrdered) {
        pathLayer = {layer: pl.layer, icon: MarkerFactory.defIcon};
        if (!pl.themes || pl.themes.length === 0) {
          break;
        }
        const th = pl.themes.find((th) => {
          return !th.matchers || th.matchers.length == 0 || // null/empty matchers match everything
            (parsedGPX.name &&
              th.matchers.findIndex(m => m.test(parsedGPX.name)) !== -1);
        });
        if (th) {
          pathLayer.theme = th.theme;
          pathLayer.icon = th.icon || pathLayer.icon;
          break;
        }
      }
      if (!pathLayer) {
        pathLayer = {layer: this.pathLayersConfigOrdered[0].layer, icon: MarkerFactory.defIcon};
      }

      if (parsedGPX.path.length !== 0 && parsedGPX.path[0].length !== 0) {
        // Create the start marker
        const startMarker = marker(parsedGPX.path[0][0]);
        pathLayer.layer.addLayer(startMarker);
        startMarker.setIcon(pathLayer.icon);

        // a new element for each popup: the GPX file is not trusted, its texts never become html
        const popup = (): HTMLElement => this.getGpxPopup(file.name, parsedGPX);
        startMarker.bindPopup(popup);

        //add arch for long paths
        parsedGPX.path.forEach(p => {
          this.addArchForLongDistancePaths(p);
          const pathLine = polyline(p, {
            smoothFactor: 3,
            interactive: true,
            className: 'gpx-line',
            color: pathLayer?.theme?.color,
            dashArray: pathLayer?.theme?.dashArray
          });

          // Add hover effect
          pathLine.on('mouseover', () => {
            startMarker.getElement()?.classList.add('gpx-marker-highlighted');
          });

          pathLine.on('mouseout', () => {
            startMarker.getElement()?.classList.remove('gpx-marker-highlighted');
          });

          // Add click handler to show popup
          pathLine.on('click', () => {
            startMarker.openPopup();
          });

          pathLayer.layer.addLayer(pathLine);
        });
      }

      parsedGPX.markers.forEach((mc) => {
        const mkr = marker(mc);
        mkr.setIcon(pathLayer.icon);
        pathLayer.layer.addLayer(mkr);
        mkr.bindPopup($localize`Latitude` + ': ' + mc.lat + ', ' + $localize`longitude` + ': ' + mc.lng);
      });
    };

    await Promise.all(this.gpxFiles().map(f => loadAFile(f)));

    // Add layer to the map
    this.pathLayersConfigOrdered.filter(pl => pl.layer.getLayers().length > 0).forEach((pl) => {
      this.mapLayerControl.addOverlay(
        pl.layer,
        pl.name
      );
      if (
        this.leafletMap &&
        !this.leafletMap.hasLayer(pl.layer)
      ) {
        this.leafletMap.addLayer(pl.layer);
      }
    });
    // center map on paths if no photos to center map on
    if (!this.photos()?.length) {
      this.centerMap();
    }
  }


  private formatDistance(meters: number): string {
    if (meters >= 1000) {
      return `${(meters / 1000).toFixed(1)} km`;
    }
    return `${Math.round(meters)} m`;
  }
}

export interface MapPhoto {
  name: string;
  lat: number;
  lng: number;
  iconUrl?: string;
  iconThumbnail: IconThumbnail;
  preview: {
    width: number;
    height: number;
    thumbnail: Thumbnail;
  };
}
