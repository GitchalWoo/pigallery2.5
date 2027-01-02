import {TextSearchMatchingTypes} from './TextSearchMatchingTypes';
import {Component, forwardRef, input, output, ChangeDetectionStrategy} from '@angular/core';
import {
  DatePatternFrequency,
  type DatePatternSearch,
  type DistanceSearch,
  ListSearchQueryTypes,
  type MediaTypeSearch,
  type NegatableSearchQuery,
  type OrientationSearch,
  type RangeSearch,
  RangeSearchQueryTypes,
  type SearchListQuery,
  type SearchQueryDTO,
  SearchQueryTypes,
  type SomeOfSearchQuery,
  type TextSearch,
  TextSearchQueryMatchTypes,
  TextSearchQueryTypes,
} from '../../../../../../common/entities/SearchQueryDTO';
import {Utils} from '../../../../../../common/Utils';
import {
  type ControlValueAccessor,
  FormsModule,
  NG_VALIDATORS,
  NG_VALUE_ACCESSOR,
  type ValidationErrors,
  type Validator
} from '@angular/forms';
import { DatePipe } from '@angular/common';
import {NgIconComponent} from '@ng-icons/core';
import {StringifySearchType} from '../../../../pipes/StringifySearchType';
import {isDefaultOsmGeocoder} from '../geocoder-attribution';

@Component({
  selector: 'app-gallery-search-query-entry',
  templateUrl: './query-entry.search.gallery.component.html',
  styleUrls: ['./query-entry.search.gallery.component.css'],
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => GallerySearchQueryEntryComponent),
      multi: true,
    },
    {
      provide: NG_VALIDATORS,
      useExisting: forwardRef(() => GallerySearchQueryEntryComponent),
      multi: true,
    },
  ],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    FormsModule,
    NgIconComponent,
    DatePipe,
    StringifySearchType
]
})
export class GallerySearchQueryEntryComponent
  implements ControlValueAccessor, Validator {
  public queryEntry!: SearchQueryDTO; // set by writeValue()
  public SearchQueryTypesEnum: { value: string; key: SearchQueryTypes }[];
  public SearchQueryTypes = SearchQueryTypes;
  public DatePatternFrequency = DatePatternFrequency;
  public TextSearchQueryMatchTypes = TextSearchQueryMatchTypes;
  readonly delete = output<void>();
  readonly id = input('NA');

  public locationInputText = '';

  constructor() {
    this.SearchQueryTypesEnum = Utils.enumToArray(SearchQueryTypes);
    // Range queries need to be added as AND with min and max sub entry
    this.SearchQueryTypesEnum = this.SearchQueryTypesEnum.filter(
      (e): boolean => e.key !== SearchQueryTypes.UNKNOWN_RELATION
    );
  }

  get showOsmGeocoderAttribution(): boolean {
    return isDefaultOsmGeocoder();
  }

  get IsTextQuery(): boolean {
    return (
      this.queryEntry && TextSearchQueryTypes.includes(this.queryEntry.type)
    );
  }

  get IsListQuery(): boolean {
    return (
      this.queryEntry && ListSearchQueryTypes.includes(this.queryEntry.type)
    );
  }

  get IsRangeQuery(): boolean {
    return (
      this.queryEntry && (RangeSearchQueryTypes.includes(this.queryEntry.type))
    );
  }

  get AsListQuery(): SearchListQuery {
    return this.queryEntry as SearchListQuery;
  }

  public get AsRangeQuery(): RangeSearch {
    return this.queryEntry as RangeSearch;
  }

  get AsOrientationQuery(): OrientationSearch {
    return this.queryEntry as OrientationSearch;
  }

  get AsMediaTypeQuery(): MediaTypeSearch {
    return this.queryEntry as MediaTypeSearch;
  }

  get AsDatePatternQuery(): DatePatternSearch {
    return this.queryEntry as DatePatternSearch;
  }

  get AsDistanceQuery(): DistanceSearch {
    return this.queryEntry as DistanceSearch;
  }

  get AsSomeOfQuery(): SomeOfSearchQuery {
    return this.queryEntry as SomeOfSearchQuery;
  }

  get AsTextQuery(): TextSearch {
    return this.queryEntry as TextSearch;
  }

  get MatchingTypes(): string[] {
    if (this.IsListQuery) {
      return [];
    }
    if (this.IsTextQuery) {
      return TextSearchMatchingTypes.values;
    }
    if (this.queryEntry?.type === SearchQueryTypes.orientation || this.queryEntry?.type === SearchQueryTypes.media_type) {
      // orientation and media type have no negation: the opposite is their other value
      return ['='];
    }
    return ['=', '!=']; //normal negatable query
  }

  get SelectedMatchType(): string {
    if (!this.IsTextQuery) {
      return (this.queryEntry as NegatableSearchQuery)?.negate ? '!=' : '=';
    }
    return TextSearchMatchingTypes.get(this.AsTextQuery);
  }

  set SelectedMatchType(value: string) {
    if (this.IsListQuery) {
      return;
    }
    if (this.IsTextQuery) {
      TextSearchMatchingTypes.set(this.AsTextQuery, value);
    } else {
      (this.queryEntry as NegatableSearchQuery).negate = value === '!=';
    }
  }

  getMatchingTypesDescription(type: string): string | undefined {
    return TextSearchMatchingTypes.getDescription(type, this.IsTextQuery);
  }

  // the field has no constraints, so it is always valid
  validate(): ValidationErrors | null {
    return null;
  }

  addQuery(): void {
    if (!this.IsListQuery) {
      return;
    }
    this.AsListQuery.list.push({
      type: SearchQueryTypes.any_text,
      value: '',
    } as TextSearch);
  }

  onChangeType(): void {
    if (this.IsListQuery) {
      delete (this.AsTextQuery as {value?: unknown}).value;
      this.AsListQuery.list = this.AsListQuery.list || [
        {type: SearchQueryTypes.any_text, value: ''} as TextSearch,
        {type: SearchQueryTypes.any_text, value: ''} as TextSearch,
      ];
    } else {
      delete (this.AsListQuery as {list?: unknown}).list;
    }
    if (!this.IsTextQuery) {
      delete (this.AsTextQuery as {value?: unknown}).value;
      delete (this.AsTextQuery as {matchType?: unknown}).matchType;
    }
    if (this.IsListQuery || this.queryEntry.type === SearchQueryTypes.orientation || this.queryEntry.type === SearchQueryTypes.media_type) {
      delete (this.queryEntry as NegatableSearchQuery).negate;
    }
    if (this.queryEntry.type === SearchQueryTypes.distance) {
      this.AsDistanceQuery.distance = 1;
      // Initialize location input text
      if (this.AsDistanceQuery.from?.GPSData) {
        this.locationInputText = `${this.AsDistanceQuery.from.GPSData.latitude}, ${this.AsDistanceQuery.from.GPSData.longitude}`;
      } else {
        this.locationInputText = this.AsDistanceQuery.from?.value || '';
      }
    } else {
      delete (this.AsDistanceQuery as {from?: unknown}).from;
      delete (this.AsDistanceQuery as {distance?: unknown}).distance;
    }

    if (this.IsRangeQuery) {
      if (this.AsRangeQuery.min !== undefined) {
        this.AsRangeQuery.min = isNaN(this.AsRangeQuery.min) ? 0 : this.AsRangeQuery.min;
      }
      if (this.AsRangeQuery.max !== undefined) {
        this.AsRangeQuery.max = isNaN(this.AsRangeQuery.max) ? 0 : this.AsRangeQuery.max;
      }

    }

    if (this.queryEntry.type === SearchQueryTypes.orientation) {
      this.AsOrientationQuery.landscape = true;
    } else {
      delete (this.AsOrientationQuery as {landscape?: unknown}).landscape;
    }

    if (this.queryEntry.type === SearchQueryTypes.media_type) {
      this.AsMediaTypeQuery.mediaType = 'photo';
    } else {
      delete (this.AsMediaTypeQuery as {mediaType?: unknown}).mediaType;
    }


    if (this.queryEntry.type === SearchQueryTypes.date_pattern) {
      this.AsDatePatternQuery.daysLength = 0;
      this.AsDatePatternQuery.frequency = DatePatternFrequency.every_year;
    } else {
      delete (this.AsDatePatternQuery as {daysLength?: unknown}).daysLength;
      delete (this.AsDatePatternQuery as {frequency?: unknown}).frequency;
      delete (this.AsDatePatternQuery as {agoNumber?: unknown}).agoNumber;
    }
    this.onChange();
  }

  /**
   * Date inputs emit 'yyyy-MM-dd' strings, but RangeSearch expects UTC timestamps
   */
  onDateChange(field: 'min' | 'max', value: string): void {
    const parts = (value || '').split('-').map((t) => parseInt(t, 10));
    if (parts.length === 3 && parts.every((p) => !isNaN(p))) {
      this.AsRangeQuery[field] = Date.UTC(parts[0], parts[1] - 1, parts[2]);
    } else {
      delete this.AsRangeQuery[field];
    }
    // keep the range valid: moving one end past the other drags the other end along
    const q = this.AsRangeQuery;
    if (q.min !== undefined && q.max !== undefined && q.min > q.max) {
      if (field === 'min') {
        q.max = q.min;
      } else {
        q.min = q.max;
      }
    }
    this.onChange();
  }

  onLocationInputChange(value: string): void {
    // Check if input matches coordinate pattern (number, number)
    const coordMatch = value.match(/^\s*(-?\d+\.?\d*)\s*,\s*(-?\d+\.?\d*)\s*$/);
    if (coordMatch) {
      // It's coordinates
      const latitude = parseFloat(coordMatch[1]);
      const longitude = parseFloat(coordMatch[2]);

      // Validate coordinate ranges
      if (latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180) {
        this.AsDistanceQuery.from = {
          GPSData: {
            latitude,
            longitude
          }
        };
      } else {
        // Invalid coordinates, treat as text
        this.AsDistanceQuery.from = {value: value};
      }
    } else {
      // It's a location name
      this.AsDistanceQuery.from = {value: value};
    }

    this.locationInputText = value;
    this.onChange();
  }

  deleteItem(): void {
    this.delete.emit();
  }

  itemDeleted(index: number): void {
    this.AsListQuery.list.splice(index, 1);
    this.onChange();
  }

  // eslint-disable-next-line @typescript-eslint/no-empty-function -- a no-op until Angular registers its form callback
  public onTouched(): void {
  }

  public writeValue(obj: SearchQueryDTO): void {
    this.queryEntry = obj;

    // Initialize location input text if this is a distance search
    if (obj?.type === SearchQueryTypes.distance) {
      const distanceSearch = obj as DistanceSearch;
      if (distanceSearch.from?.GPSData) {
        this.locationInputText = `${distanceSearch.from.GPSData.latitude}, ${distanceSearch.from.GPSData.longitude}`;
      } else {
        this.locationInputText = distanceSearch.from?.value || '';
      }
    }
  }

  registerOnChange(fn: (_: unknown) => void): void {
    this.propagateChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.propagateTouch = fn;
  }

  public onChange(): void {
    this.propagateChange(this.queryEntry);
  }


  // eslint-disable-next-line @typescript-eslint/no-empty-function -- a no-op until Angular registers its form callback
  private propagateChange = (_: unknown): void => {
  };

  // eslint-disable-next-line @typescript-eslint/no-empty-function -- a no-op until Angular registers its form callback
  private propagateTouch = (_: unknown): void => {
  };
}
