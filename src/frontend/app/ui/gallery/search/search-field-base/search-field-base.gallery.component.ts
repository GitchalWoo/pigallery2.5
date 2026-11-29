import {Component, ElementRef, EventEmitter, forwardRef, Input, type OnDestroy, Output, ViewChild, ChangeDetectionStrategy} from '@angular/core';
import {Router} from '@angular/router';
import {BehaviorSubject, Subscription} from 'rxjs';
import {AutoCompleteService, type RenderableAutoCompleteItem,} from '../autocomplete.service';
import {MetadataSearchQueryTypes, SearchQueryTypes,} from '../../../../../../common/entities/SearchQueryDTO';
import {Config} from '../../../../../../common/config/public/Config';
import {type ControlValueAccessor, FormsModule, NG_VALIDATORS, NG_VALUE_ACCESSOR, type ValidationErrors, type Validator} from '@angular/forms';
import {AutoCompleteRenderItem} from '../AutoCompleteRenderItem';
import {NgIconComponent} from '@ng-icons/core';

// the navbar and the search modal can show a search field at the same time
let nextAutoCompleteListId = 0;

@Component({
  selector: 'app-gallery-search-field-base',
  templateUrl: './search-field-base.gallery.component.html',
  styleUrls: ['./search-field-base.gallery.component.css'],
  providers: [
    AutoCompleteService,
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => GallerySearchFieldBaseComponent),
      multi: true,
    },
    {
      provide: NG_VALIDATORS,
      useExisting: forwardRef(() => GallerySearchFieldBaseComponent),
      multi: true,
    },
  ],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    FormsModule,
    NgIconComponent
]
})
export class GallerySearchFieldBaseComponent
  implements ControlValueAccessor, Validator, OnDestroy {
  @Input() placeholder = $localize`Search`;
  // the label of the Enter key of phone keyboards; only fields where Enter searches set it to 'search'
  @Input() enterKeyHint: 'search' | undefined;
  // not 'search': that is also a native DOM event of the host element
  @Output() searchSubmit = new EventEmitter<void>();

  @ViewChild('SearchField', {static: false}) searchField!: ElementRef;
  @ViewChild('SearchHintField', {static: false}) searchHintField!: ElementRef;

  autoCompleteRenders: AutoCompleteRenderItem[] = [];
  public rawSearchText = '';
  mouseOverAutoComplete = false;
  readonly SearchQueryTypes: typeof SearchQueryTypes;
  public readonly MetadataSearchQueryTypes: {
    value: string;
    key: SearchQueryTypes;
  }[];
  public highlightedAutoCompleteItem = -1;
  readonly autoCompleteListId = 'autocomplete-list-' + nextAutoCompleteListId++;
  inFocus = false;
  private cache = {
    lastAutocomplete: '',
    lastInstantSearch: '',
  };
  private autoCompleteItemsSubscription: Subscription | null = null;
  private autoCompleteItems?: BehaviorSubject<RenderableAutoCompleteItem[]>;

  constructor(
    private autoCompleteService: AutoCompleteService,
    public router: Router
  ) {
    this.SearchQueryTypes = SearchQueryTypes;
    this.MetadataSearchQueryTypes = MetadataSearchQueryTypes.map(
      (v): { value: string; key: SearchQueryTypes } => ({
        key: v,
        value: SearchQueryTypes[v],
      })
    );
  }

  get SearchHint(): string {
    if (!this.rawSearchText) {
      return '';
    }
    if (
      !this.inFocus ||
      !this.autoCompleteItems ||
      !this.autoCompleteItems.value ||
      this.autoCompleteItems.value.length === 0
    ) {
      return this.rawSearchText;
    }
    const itemIndex =
      this.highlightedAutoCompleteItem < 0
        ? 0
        : this.highlightedAutoCompleteItem;
    const searchText = this.getAutocompleteToken();
    if (searchText.current === '') {
      return (
        this.rawSearchText + this.autoCompleteItems.value[itemIndex].queryHint
      );
    }
    if (
      this.autoCompleteItems.value[0].queryHint.startsWith(searchText.current)
    ) {
      return (
        this.rawSearchText +
        this.autoCompleteItems.value[itemIndex].queryHint.substr(
          searchText.current.length
        )
      );
    }
    return this.rawSearchText;
  }

  ngOnDestroy(): void {
    if (this.autoCompleteItemsSubscription) {
      this.autoCompleteItemsSubscription.unsubscribe();
      this.autoCompleteItemsSubscription = null;
    }
  }

  getAutocompleteToken(): { current: string; prev: string } {
    if (this.rawSearchText.trim().length === 0) {
      return {current: '', prev: ''};
    }
    const tokens = this.rawSearchText.split(' ');
    return {
      current: tokens[tokens.length - 1],
      prev: tokens.length > 2 ? tokens[tokens.length - 2] : '',
    };
  }

  onSearchChange(): void {
    const searchText = this.getAutocompleteToken();
    if (
      Config.Search.AutoComplete.enabled &&
      this.cache.lastAutocomplete !== searchText.current
    ) {
      this.cache.lastAutocomplete = searchText.current;
      this.autocomplete(searchText).catch(console.error);
    }
  }

  public setMouseOverAutoComplete(value: boolean): void {
    this.mouseOverAutoComplete = value;
  }

  onFocus(): void {
    this.inFocus = true;
  }

  public onFocusLost(): void {
    this.inFocus = false;
    if (this.mouseOverAutoComplete === false) {
      this.autoCompleteRenders = [];
    }
  }

  applyHint($event: Event): void {
    if (($event.target as HTMLInputElement).selectionStart !== this.rawSearchText.length) {
      return;
    }
    // if no item selected, apply hint
    if (this.highlightedAutoCompleteItem < 0) {
      this.rawSearchText = this.SearchHint;
      this.onChange();
      return;
    }

    // force apply selected autocomplete item
    this.applyAutoComplete(
      this.autoCompleteRenders[this.highlightedAutoCompleteItem]
    );
  }

  applyAutoComplete(item: AutoCompleteRenderItem): void {
    const token = this.getAutocompleteToken();
    this.rawSearchText =
      this.rawSearchText.substr(
        0,
        this.rawSearchText.length - token.current.length
      ) + item.queryHint;
    this.onChange();
    this.emptyAutoComplete();
  }

  searchAutoComplete(item: AutoCompleteRenderItem): void {
    this.applyAutoComplete(item);

    if (!item.notSearchable) {
      this.searchSubmit.emit();
    }
  }

  setMouseOverAutoCompleteItem(i: number): void {
    this.highlightedAutoCompleteItem = i;
  }

  selectAutocompleteUp(): void {
    if (this.highlightedAutoCompleteItem > 0) {
      this.highlightedAutoCompleteItem--;
    }
  }

  selectAutocompleteDown(): void {
    if (
      this.autoCompleteItems &&
      this.highlightedAutoCompleteItem < this.autoCompleteItems.value.length - 1
    ) {
      this.highlightedAutoCompleteItem++;
    }
  }

  OnEnter(): boolean {
    // no autocomplete shown, just search whatever is there.
    if (
      this.autoCompleteRenders.length === 0 ||
      this.highlightedAutoCompleteItem === -1
    ) {
      this.searchSubmit.emit();
      return false;
    }
    // search selected autocomplete
    this.searchAutoComplete(
      this.autoCompleteRenders[this.highlightedAutoCompleteItem]
    );
    return false;
  }

  // eslint-disable-next-line @typescript-eslint/no-empty-function -- a no-op until Angular registers its form callback
  public onTouched(): void {
  }

  public writeValue(obj: string): void {
    this.rawSearchText = obj;
  }

  registerOnChange(fn: (_: unknown) => void): void {
    this.propagateChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.propagateTouch = fn;
  }

  public onChange(): void {
    this.propagateChange(this.rawSearchText);
  }

  // the field has no constraints, so it is always valid
  validate(): ValidationErrors | null {
    return null;
  }

  Scrolled(): void {
    this.searchHintField.nativeElement.scrollLeft =
      this.searchField.nativeElement.scrollLeft;
  }

  private emptyAutoComplete(): void {
    this.mouseOverAutoComplete = false;
    this.highlightedAutoCompleteItem = -1;
    this.autoCompleteRenders = [];
  }

  private async autocomplete(searchText: {
    current: string;
    prev: string;
  }): Promise<void> {
    if (!Config.Search.AutoComplete.enabled) {
      return;
    }

    if (this.rawSearchText.trim().length > 0) {
      // are we searching for anything?
      try {
        if (this.autoCompleteItemsSubscription) {
          this.autoCompleteItemsSubscription.unsubscribe();
          this.autoCompleteItemsSubscription = null;
        }
        const autoCompleteItems = this.autoCompleteService.autoComplete(searchText);
        this.autoCompleteItems = autoCompleteItems;
        this.autoCompleteItemsSubscription = autoCompleteItems.subscribe(
          (): void => {
            this.showSuggestions(
              autoCompleteItems.value,
              searchText.current
            );
          }
        );
      } catch (error) {
        console.error(error);
      }
    } else {
      this.emptyAutoComplete();
    }
  }

  private showSuggestions(
    suggestions: RenderableAutoCompleteItem[],
    searchText: string
  ): void {
    this.emptyAutoComplete();
    suggestions.forEach((item: RenderableAutoCompleteItem): void => {
      const renderItem = new AutoCompleteRenderItem(
        item.value,
        this.autoCompleteService.getPrefixLessSearchText(searchText),
        item.type,
        item.queryHint,
        item.notSearchable
      );
      this.autoCompleteRenders.push(renderItem);
    });
  }

  // eslint-disable-next-line @typescript-eslint/no-empty-function -- a no-op until Angular registers its form callback
  private propagateChange = (_: string): void => {
  };

  // eslint-disable-next-line @typescript-eslint/no-empty-function -- a no-op until Angular registers its form callback
  private propagateTouch = (_: never): void => {
  };

}

