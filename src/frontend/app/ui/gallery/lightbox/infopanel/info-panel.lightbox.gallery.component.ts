import {Component, EventEmitter, Input, type OnChanges, type OnInit, Output, ChangeDetectionStrategy} from '@angular/core';
import {type CameraMetadata, type PhotoDTO, type PhotoMetadata, type PositionMetaData,} from '../../../../../../common/entities/PhotoDTO';
import {Config} from '../../../../../../common/config/public/Config';
import {type MediaDTO, MediaDTOUtils,} from '../../../../../../common/entities/MediaDTO';
import {type VideoDTO, type VideoMetadata,} from '../../../../../../common/entities/VideoDTO';
import {Utils} from '../../../../../../common/Utils';
import {QueryService} from '../../../../model/query.service';
import {MAP_TILE_REFERRER_POLICY, MapService} from '../../map/map.service';
import {
  type DistanceSearch, type DateSearch,
  SearchQueryTypes,
  type TextSearch,
  TextSearchQueryMatchTypes,
} from '../../../../../../common/entities/SearchQueryDTO';
import {AuthenticationService} from '../../../../model/network/authentication.service';
import {latLng, type LatLng, type LatLngLiteral, type MapOptions, marker, Marker, TileLayer, tileLayer} from 'leaflet';
import {ThemeService} from '../../../../model/theme.service';
import {ContentLoaderService} from '../../contentLoader.service';
import { DatePipe } from '@angular/common';
import {NgIconComponent} from '@ng-icons/core';
import {RouterLink} from '@angular/router';
import {LeafletModule} from '@bluehalo/ngx-leaflet';
import {DurationPipe} from '../../../../pipes/DurationPipe';
import {FileSizePipe} from '../../../../pipes/FileSizePipe';
import {SearchQueryUtils} from '../../../../../../common/SearchQueryUtils';

@Component({
  selector: 'app-info-panel',
  styleUrls: ['./info-panel.lightbox.gallery.component.css'],
  templateUrl: './info-panel.lightbox.gallery.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    NgIconComponent,
    RouterLink,
    LeafletModule,
    DatePipe,
    DurationPipe,
    FileSizePipe
]
})
export class InfoPanelLightboxComponent implements OnInit, OnChanges {
  @Input() media!: MediaDTO;
  @Output() closed = new EventEmitter();

  public readonly mapEnabled: boolean;
  public readonly searchEnabled: boolean;
  public keywords: { value: string; type: SearchQueryTypes }[] | null = null;
  public readonly SearchQueryTypes: typeof SearchQueryTypes = SearchQueryTypes;

  public baseLayer: TileLayer;
  public readonly mapOptions: MapOptions;
  // leafletOptions is only read when the map is created, so the view follows the media through leafletCenter (and leafletZoom for the first view)
  public mapCenter: LatLng | null = null;
  public markerLayer: Marker[] = [];

  constructor(
    public queryService: QueryService,
    public contentLoaderService: ContentLoaderService,
    public mapService: MapService,
    private authService: AuthenticationService,
    private themeService: ThemeService
  ) {
    this.mapEnabled = Config.Map.enabled;
    this.searchEnabled = this.authService.canSearch();
    if (this.themeService.darkMode.value) {
      this.baseLayer = tileLayer(mapService.DarkMapLayer.url, {
        attribution: mapService.ShortAttributions,
        referrerPolicy: MAP_TILE_REFERRER_POLICY,
      });
    } else {
      this.baseLayer = tileLayer(mapService.MapLayer.url, {
        attribution: mapService.ShortAttributions,
        referrerPolicy: MAP_TILE_REFERRER_POLICY,
      });
    }
    this.mapOptions = {layers: [this.baseLayer], zoomControl: false};
  }

  get FullPath(): string {
    return Utils.concatUrls(
      this.media.directory.path,
      this.media.directory.name,
      this.media.name
    );
  }

  get DirectoryPath(): string {
    return Utils.concatUrls(
      this.media.directory.path,
      this.media.directory.name
    );
  }

  get DirectoryPathStr(): string {
    const p = this.DirectoryPath;
    if (p === '.') {
      return $localize`Home`;
    }
    if (p.length > 25) {
      return '...' + p.slice(-22);
    }
    return p;
  }

  get VideoData(): VideoMetadata | null {
    if (typeof (this.media as VideoDTO).metadata.bitRate === 'undefined') {
      return null;
    }
    return (this.media as VideoDTO).metadata;
  }

  get Rating(): number | undefined {
    return (this.media as PhotoDTO).metadata.rating;
  }

  get PositionData(): PositionMetaData | undefined {
    return (this.media as PhotoDTO).metadata.positionData;
  }

  get CameraData(): CameraMetadata | undefined {
    return (this.media as PhotoDTO).metadata.cameraData;
  }

  ngOnChanges(): void {
    if (this.hasGPS()) {
      const {latitude, longitude} = this.PositionData!.GPSData! as {latitude: number; longitude: number}; // hasGPS() checked them
      this.mapCenter = latLng(latitude, longitude);
      this.markerLayer = [
        marker({
          lat: latitude,
          lng: longitude,
        } as LatLngLiteral),
      ];
    } else {
      this.mapCenter = null;
      this.markerLayer = [];
    }
  }

  ngOnInit(): void {
    const metadata = this.media.metadata as PhotoMetadata;
    if (
      (metadata.keywords && metadata.keywords.length > 0) ||
      (metadata.faces && metadata.faces.length > 0)
    ) {
      this.keywords = [];
      if (Config.Faces.enabled) {
        const names: string[] = (metadata.faces || []).map(
          (f): string => f.name
        );
        this.keywords = names
          .filter((name, index): boolean => names.indexOf(name) === index)
          .map((n): { type: SearchQueryTypes; value: string } => ({
            value: n,
            type: SearchQueryTypes.person,
          }));
      }
      this.keywords = this.keywords.concat(
        (metadata.keywords || []).map(
          (k): { type: SearchQueryTypes; value: string } => ({
            value: k,
            type: SearchQueryTypes.keyword,
          })
        )
      );
    }
  }

  isPhoto(): boolean {
    return this.media && MediaDTOUtils.isPhoto(this.media);
  }

  isLivePhoto(): boolean {
    return !!this.media?.liveVideoPath;
  }

  calcMpx(): string {
    return (
      (this.media.metadata.size.width * this.media.metadata.size.height) /
      1000000
    ).toFixed(2);
  }

  isThisYear(): boolean {
    return MediaDTOUtils.createdThisYear(this.media);
  }

  toFraction(f: number): string | number {
    if (f > 1) {
      return f;
    }
    return '1/' + Math.round(1 / f);
  }

  hasTextPositionData(): boolean {
    return this.getPositionParts().length > 0;
  }

  hasGPS(): boolean {
    const gps = (this.media as PhotoDTO)?.metadata?.positionData?.GPSData;
    return typeof gps?.latitude === 'number' && typeof gps?.longitude === 'number';
  }

  getPositionText(): string {
    return this.getPositionParts().join(', ').trim(); //Filter removes empty elements, join concats the values separated by ', '
  }

  getPositionParts(): string[] {
    if (!this.PositionData) {
      return [];
    }
    return [
      this.PositionData.city,
      this.PositionData.state,
      this.PositionData.country
    ].filter((text): text is string => !!text);
  }

  close(): void {
    this.closed.emit();
  }

  getTextSearchQuery(name: string, type: SearchQueryTypes): string {
    return SearchQueryUtils.urlify({
      type,
      matchType: TextSearchQueryMatchTypes.exact_match,
      value: name,
    } as TextSearch);
  }

  getDistanceSearchQuery(): string {
    return SearchQueryUtils.urlify({
      type: SearchQueryTypes.distance,
      from: {
        GPSData: {
          // the template offers it under hasGPS()
          latitude: this.PositionData!.GPSData!.latitude,
          longitude: this.PositionData!.GPSData!.longitude
        }
      },
      distance: 1 // 1km radius
    } as DistanceSearch);
  }

  getDateSearchQuery(): string {
    // Search for photos taken on the same date (within 24 hours)
    const creationDate = new Date(this.media.metadata.creationDate);
    const startOfDay = new Date(creationDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(creationDate);
    endOfDay.setHours(23, 59, 59, 999);

    return SearchQueryUtils.urlify({
      type: SearchQueryTypes.date,
      min: startOfDay.getTime(),
      max: endOfDay.getTime()
    } as DateSearch);
  }

}
