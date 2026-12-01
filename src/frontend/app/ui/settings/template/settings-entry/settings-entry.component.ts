import {PRISM_THEME} from '../../../../../../common/config/public/PrismTheme';
import {Component, forwardRef, input, type OnChanges, signal, TemplateRef, ChangeDetectionStrategy} from '@angular/core';
import { type ControlValueAccessor, NG_VALIDATORS, NG_VALUE_ACCESSOR, type ValidationErrors, type Validator, FormsModule } from '@angular/forms';
import {Utils} from '../../../../../../common/Utils';
import {type propertyTypes} from 'typeconfig/common';
import {SearchQueryParserService} from '../../../gallery/search/search-query-parser.service';
import {
  MapLayers,
  MapPathGroupConfig,
  MapPathGroupThemeConfig,
  NavigationLinkConfig,
  NavigationLinkTypes,
  SVGIconConfig,
  ThemeConfig
} from '../../../../../../common/config/public/ClientConfig';
import {ConfigStyle, SettingsService} from '../../settings.service';
import {JobScheduleConfig, UserConfig} from '../../../../../../common/config/private/PrivateConfig';
import {enumToTranslatedArray} from '../../../EnumTranslations';
import {BsModalService, type BsModalRef} from 'ngx-bootstrap/modal';
import {CustomSettingsEntries} from '../CustomSettingsEntries';
import {DirectoryGroupByTypes, DirectorySortByTypes, GroupByTypes, SortByTypes} from '../../../../../../common/entities/SortingMethods';
import { ServerExtensionsEntryConfig } from '../../../../../../common/config/private/subconfigs/ServerExtensionsConfig';
import { GallerySearchFieldComponent } from '../../../gallery/search/search-field/search-field.gallery.component';
import { NgIconComponent } from '@ng-icons/core';
import { SortingMethodSettingsEntryComponent } from './sorting-method/sorting-method.settings-entry.component';
import { WorkflowComponent } from '../../workflow/workflow.component';
import { PopoverDirective } from 'ngx-bootstrap/popover';
import { SafeHtmlPipe } from '../../../../pipes/SafeHTMLPipe';

import {UserRoles} from '../../../../../../common/entities/UserDTO';
import {AuthenticationService} from '../../../../model/network/authentication.service';
import {DirectorySearchListSettingsComponent} from '../../directory-search-list/directory-search-list.settings.component';
import {errorMessage} from '../../../../../../common/entities/Error';

import type {DirectorySearch, SearchQueryDTO} from '../../../../../../common/entities/SearchQueryDTO';
import type {RecursiveState, StatefulConfig} from '../RecursiveState';

interface ThemeState extends StatefulConfig {
  __state: StatefulConfig['__state'] & {
    availableThemes: RecursiveState & {value: ThemeConfig[]; arrayType: typeof ThemeConfig};
    selectedTheme: RecursiveState & {value: string};
  };
}

@Component({
    selector: 'app-settings-entry',
    templateUrl: './settings-entry.component.html',
    styleUrls: ['./settings-entry.settings.component.css'],
    providers: [
        {
            provide: NG_VALUE_ACCESSOR,
            useExisting: forwardRef(() => SettingsEntryComponent),
            multi: true,
        },
        {
            provide: NG_VALIDATORS,
            useExisting: forwardRef(() => SettingsEntryComponent),
            multi: true,
        },
    ],
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [
    GallerySearchFieldComponent,
    FormsModule,
    NgIconComponent,
    SortingMethodSettingsEntryComponent,
    WorkflowComponent,
    DirectorySearchListSettingsComponent,
    PopoverDirective,
    SafeHtmlPipe
]
})
export class SettingsEntryComponent
    implements ControlValueAccessor, Validator, OnChanges {
  name?: string;
  required!: boolean; // set by ngOnChanges()
  dockerWarning?: boolean;
  experimental?: boolean;
  placeholder!: string; // set by ngOnChanges()
  allowSpaces = false;
  description?: string;
  state!: RecursiveState; // set by writeValue(), before the template renders
  isNumberArray = false;
  isNumber = false;
  // the limits of a number setting, shown on the field when the value is out of them (#1315)
  rangeError: string | null = null;
  HTMLInputType = 'text';
  title!: string; // set by ngOnChanges()
  idName!: string; // set by ngOnChanges()
  private readonly GUID = Utils.GUID();
  NavigationLinkTypes = NavigationLinkTypes;
  public type?: string | object;
  // a UI entry name (e.g. `MapLayers`) or the raw typeconfig type
  public arrayType: string | propertyTypes | null | undefined;
  public uiType: string | propertyTypes | null | undefined;
  newThemeModalRef: BsModalRef | null = null;
  iconModal?: {
    ref?: BsModalRef,
  };
  readonly iconError = signal<string | null>(null);
  /**
   * The icon modal is a root view of its own (ngx-bootstrap attaches it to the ApplicationRef), so
   * markForCheck() here does not reach it. Its template reads this through svgValue instead.
   */
  private readonly svgRevision = signal(0);
  readonly noChangeDetection = input(false);
  public readonly ConfigStyle = ConfigStyle;
  protected readonly SortByTypes = SortByTypes;
  protected readonly GroupByTypes = GroupByTypes;
  protected readonly DirectorySortByTypes = DirectorySortByTypes;
  protected readonly DirectoryGroupByTypes = DirectoryGroupByTypes;


  constructor(private searchQueryParserService: SearchQueryParserService,
              public settingsService: SettingsService,
              private modalService: BsModalService,
              private authService: AuthenticationService,
  ) {
  }

  get arrayValue(): unknown[] {
    return (this.state.value || []) as unknown[];
  }

  get mapLayers(): MapLayers[] {
    return this.arrayValue as MapLayers[];
  }

  get mapPathGroups(): (MapPathGroupConfig & StatefulConfig)[] {
    return this.arrayValue as (MapPathGroupConfig & StatefulConfig)[];
  }

  get mapPathThemes(): (MapPathGroupThemeConfig & StatefulConfig & {theme: StatefulConfig})[] {
    return this.arrayValue as (MapPathGroupThemeConfig & StatefulConfig & {theme: StatefulConfig})[];
  }

  get navigationLinks(): (NavigationLinkConfig & StatefulConfig)[] {
    return this.arrayValue as (NavigationLinkConfig & StatefulConfig)[];
  }

  get configuredUsers(): (UserConfig & StatefulConfig)[] {
    return this.arrayValue as (UserConfig & StatefulConfig)[];
  }

  get directorySearches(): DirectorySearch[] {
    return this.arrayValue as DirectorySearch[];
  }

  get svgValue(): SVGIconConfig & StatefulConfig {
    this.svgRevision();
    return this.state.value as SVGIconConfig & StatefulConfig;
  }

  get changed(): boolean {
    if (this.Disabled || this.noChangeDetection()) {
      return false;
    }

    if (this.state.isConfigArrayType) {
      const values = this.state.value as StatefulConfig[] | undefined;
      const defaults = this.state.default as Record<string, unknown>[] | undefined;
      const list = values ?? [];
      for (let i = 0; i < list.length; ++i) {
        for (const k of Object.keys(list[i].__state)) {
          if (!Utils.equalsFilter(
              list[i]?.__state[k]?.value,
              defaults?.[i]?.[k],
              ['default', '__propPath', '__created', '__prototype', '__rootConfig'])) {

            return true;
          }
        }
      }
      return false;
    }
    return !Utils.equalsFilter(this.state.value, this.state.default);
  }


  get isOriginal(): boolean {
    if (this.Disabled) {
      return true;
    }
    return Utils.equalsFilter(this.state.value, this.state.original);
  }

  get shouldHide(): boolean {
    return this.state.shouldHide?.() ?? false;
  }

  get defaultStr(): string {
    if (this.type === 'SearchQuery') {
      return (
          '\'' + this.searchQueryParserService.stringify(this.state.default as SearchQueryDTO) + '\''
      );
    }

    if (this.state.type === 'array' && this.state.arrayType === 'string') {
      return ((this.state.default || []) as unknown[]).join(';');
    }

    return String(this.state.default);
  }


  get StringValue(): unknown {
    if (
        this.state.type === 'array' &&
        (this.state.arrayType === 'string' || this.isNumberArray)
    ) {
      return this.arrayValue.join(';');
    }

    if (this.state.isConfigType) {
      return JSON.stringify((this.state.value as StatefulConfig).toJSON());
    }

    if (typeof this.state.value === 'object') {
      return JSON.stringify(this.state.value);
    }

    return this.state.value;
  }

  set StringValue(value: string) {
    if (
        this.state.type === 'array' &&
        (this.state.arrayType === 'string' || this.isNumberArray)
    ) {
      value = value.replace(new RegExp(',', 'g'), ';');
      if (!this.allowSpaces) {
        value = value.replace(new RegExp(' ', 'g'), ';');
      }
      const values = value.split(';').filter(part => part !== '');
      this.state.value = this.isNumberArray ? values.map(part => parseFloat(part)).filter(part => !Number.isNaN(part)) : values;
      return;
    }
    if (typeof this.state.value === 'object') {
      this.state.value = JSON.parse(value);
      return;
    }

    this.state.value = value;
    if (this.isNumber) {
      this.state.value = parseFloat(value);
      this.updateRangeError();
    }
  }

  selectTheme(name: string): void {
    // Older saved configurations have their own theme list. Install the palette
    // only when selected, preserving every existing/custom theme definition.
    const themes = (this.state?.rootConfig as ThemeState | undefined)?.__state?.['availableThemes'];
    if (!themes) {
      return;
    }
    if (name === 'prism' && !(themes.value ?? []).some((theme: ThemeConfig) => theme.name === name)) {
      themes.value ??= [];
      themes.value.push(new themes.arrayType('prism', PRISM_THEME));
    }
    this.onChange(name);
  }

  get AvailableThemes() {
    const themes: ThemeConfig[] = (this.state?.rootConfig as ThemeState | undefined)?.__state?.['availableThemes']?.value ?? [];
    return [{
      key: 'default',
      value: $localize`default`
    }, ...themes.map((th: ThemeConfig) => ({key: th.name, value: th.name})),
      ...(!themes.some(th => th.name === 'prism') ? [{key: 'prism', value: 'prism'}] : [])];
  }


  get SelectedThemeSettings(): ThemeConfig | {
    theme: string
  } {
    const selectedTheme = (this.state?.rootConfig as ThemeState | undefined)?.__state?.['selectedTheme']?.value;
    return ((this.state?.value ?? []) as ThemeConfig[]).find(th => th.name === selectedTheme) || {theme: 'N/A'};
  }

  get warning(): string | undefined {
    return this.state?.tags?.uiWarning?.(this.state.value);
  }

  get Disabled() {
    if (!this.state?.tags?.uiDisabled) {
      return false;
    }
    return this.state.tags.uiDisabled(this.state.rootConfig, this.settingsService.settings());
  }

  ngOnChanges(): void {
    if (!this.state) {
      return;
    }

    // cache type overrides
    this.type = this.state.tags?.uiType || this.state.type;
    this.arrayType = null;
    if (this.state.arrayType === MapLayers) {
      this.arrayType = 'MapLayers';
    } else if (this.state.arrayType === NavigationLinkConfig) {
      this.arrayType = 'NavigationLinkConfig';
    } else if (this.state.arrayType === MapPathGroupConfig) {
      this.arrayType = 'MapPathGroupConfig';
    } else if (this.state.arrayType === MapPathGroupThemeConfig) {
      this.arrayType = 'MapPathGroupThemeConfig';
    } else if (this.state.arrayType === UserConfig) {
      this.arrayType = 'UserConfig';
    } else if (this.state.arrayType === ServerExtensionsEntryConfig) {
      this.arrayType = 'ServerExtensionsEntryConfig';
    } else if (this.state.arrayType === JobScheduleConfig) {
      this.arrayType = 'JobScheduleConfig';
    } else {
      this.arrayType = this.state.arrayType;
    }

    if (this.state.tags?.uiOptions) {
      this.state.isEnumType = true;
    }
    this.uiType = this.arrayType;
    if (CustomSettingsEntries.iS(this.state)) {
      this.uiType = CustomSettingsEntries.getFullName(this.state);
    }
    if (!this.state.isEnumType &&
        !this.state.isEnumArrayType &&
        this.type !== 'boolean' &&
        this.type !== 'SearchQuery' &&
        !CustomSettingsEntries.iS(this.state) &&
        this.arrayType !== 'MapLayers' &&
        this.arrayType !== 'NavigationLinkConfig' &&
        this.arrayType !== 'MapPathGroupConfig' &&
        this.arrayType !== 'ServerExtensionsEntryConfig' &&
        this.arrayType !== 'MapPathGroupThemeConfig' &&
        this.arrayType !== 'JobScheduleConfig-Array' &&
        this.arrayType !== 'UserConfig') {
      this.uiType = 'StringInput';
    }
    if (this.type === this.state.tags?.uiType) {
      this.uiType = this.state.tags?.uiType;
    } else if (this.state.isEnumType) {
      this.uiType = 'EnumType';
    } else if (this.type === 'boolean') {
      this.uiType = 'Boolean';
    } else if (this.state.isEnumArrayType) {
      this.uiType = 'EnumArray';
    }

    this.placeholder = this.state.tags?.hint || String(this.state.default ?? '');

    this.title = '';
    if (this.state.readonly) {
      this.title = $localize`readonly` + ', ';
    }
    this.title += $localize`default value` + ': ' + this.defaultStr;
    this.name = this.state?.tags?.name;
    if (this.name) {
      this.idName =
          this.GUID + this.name.toLowerCase().replace(new RegExp(' ', 'gm'), '-');
    }
    this.isNumberArray =
        this.state.arrayType === 'unsignedInt' ||
        this.state.arrayType === 'integer' ||
        this.state.arrayType === 'float' ||
        this.state.arrayType === 'positiveFloat';
    this.isNumber =
        this.state.type === 'unsignedInt' ||
        this.state.type === 'integer' ||
        this.state.type === 'float' ||
        this.state.type === 'positiveFloat';


    if (this.isNumber) {
      this.HTMLInputType = 'number';
    } else if (this.state.type === 'password') {
      this.HTMLInputType = 'password';
    } else {
      this.HTMLInputType = 'text';
    }
    this.description = this.description || this.state.description;
    if (this.state.tags) {
      if (typeof this.dockerWarning === 'undefined') {
        this.dockerWarning = this.state.tags.dockerSensitive && this.settingsService.settings().Environment.isDocker;
      }
      this.name = this.name || this.state.tags.name;
      this.allowSpaces = this.allowSpaces || this.state.tags.uiAllowSpaces === true;
      this.required = this.required || !this.state.tags.uiOptional;
      this.experimental = this.state.tags.experimental;
    }
    this.updateRangeError();
  }

  // shown on the field, as the form can't be saved with a value out of the limits (#1315)
  private updateRangeError(): void {
    if (!this.state || !this.checkRange()) {
      this.rangeError = null;
      return;
    }
    const min = this.state.min;
    const max = this.state.max;
    if (typeof min === 'number' && typeof max === 'number') {
      this.rangeError = $localize`The value must be between ${min}:MIN: and ${max}:MAX:.`;
    } else if (typeof min === 'number') {
      this.rangeError = $localize`The value must be at least ${min}:MIN:.`;
    } else {
      this.rangeError = $localize`The value must be at most ${max}:MAX:.`;
    }
  }

  // the limits of the config metadata; the server rejects the save otherwise
  private checkRange(): ValidationErrors | null {
    const value = this.state?.value;
    if (!this.isNumber || typeof value === 'undefined' || value === null || value === '') {
      return null;
    }
    const n = Number(value);
    if (typeof this.state.min === 'number' && n < this.state.min) {
      return {min: {min: this.state.min, actual: n}};
    }
    if (typeof this.state.max === 'number' && n > this.state.max) {
      return {max: {max: this.state.max, actual: n}};
    }
    return null;
  }

  getOptionsView(state: RecursiveState & {
    optionsView?: {
      key: number | string;
      value: string | number
    }[]
  }) {
    if (!state.optionsView) {
      const eClass = state.isEnumType
          ? state.type
          : state.arrayType;
      const uiOptions = state.tags?.uiOptions;
      if (uiOptions && typeof eClass === 'object') {
        // enum with a restricted set of options
        state.optionsView = enumToTranslatedArray(eClass)
          .filter(o => uiOptions.includes(o.key));
      } else if (state.tags?.uiOptions) {
        state.optionsView = state.tags?.uiOptions.map(o => ({
          key: o,
          value: o + (state.tags?.unit ? state.tags?.unit : '')
        }));
      } else {
        state.optionsView = enumToTranslatedArray(eClass as Record<number, string>);
      }
    }
    if ((state.isEnumType ? state.type : state.arrayType) === UserRoles) {
      return state.optionsView.filter(option => this.authService.isAuthorized(Number(option.key)));
    }
    return state.optionsView;
  }

  validate(): ValidationErrors | null {
    const value = this.state ? this.state.value : undefined;
    if (typeof value === 'undefined' || value === null || value === '') {
      return this.required ? {required: true} : null;
    }
    return this.checkRange();
  }

  public onChange = (_value: unknown): void => {
    // empty
  };

  public onTouched = (): void => {
    // empty
  };
  newThemeName = '';
  readonly newDirectorySearch = () => new (this.state.arrayType as new () => DirectorySearch)();

  public writeValue(obj: RecursiveState): void {
    this.state = obj;
    this.ngOnChanges();
  }

  public registerOnChange(fn: (value: unknown) => void): void {
    this.onChange = fn;
  }

  public registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  AddNew(): void {
    this.state.value = this.state.value || [];
    if (this.state.type === 'array') {
      if (this.state.isConfigArrayType && this.state.arrayType) {
        this.arrayValue.push(new (this.state.arrayType as new () => unknown)());
        return;
      }
      this.arrayValue.push(this.arrayValue[this.arrayValue.length - 1]);
    }
  }

  remove(i: number): void {
    (this.state.value as unknown[]).splice(i, 1);
    this.onChange(null);
  }

  /**
   * MapLayer function
   */
  addNewLayer(): void {
    this.arrayValue.push({
      name: 'Layer-' + this.arrayValue.length,
      url: '',
    });
  }

  removeLayer(layer: MapLayers): void {
    this.arrayValue.splice(
        this.arrayValue.indexOf(layer),
        1
    );
  }


  addNewTheme(): void {
    const availableThemes = (this.state.rootConfig as ThemeState).__state['availableThemes'];
    if (!this.newThemeName ||
        (availableThemes.value as ThemeConfig[]).find(th => th.name === this.newThemeName)) {
      return;
    }
    this.state.value = this.newThemeName;
    availableThemes.value.push(new availableThemes.arrayType(this.newThemeName, ''));
    this.newThemeName = '';
    this.onChange(null);
    this.hideNewThemeModal();
  }


  removeTheme(): void {
    const availableThemes = (this.state.rootConfig as ThemeState).__state['availableThemes'];
    const i = (availableThemes.value as ThemeConfig[]).findIndex(th => th.name === this.state.value);
    if (i >= 0) {
      this.state.value = 'default';
      availableThemes.value.splice(i, 1);
      this.onChange(null);
    }

  }

  showNewThemeModal(template: TemplateRef<unknown>): void {
    this.newThemeModalRef = this.modalService.show(template, {
      class: 'modal-lg',
    });
    document.body.style.paddingRight = '0px';
  }


  showIconModal(template: TemplateRef<unknown>): void {
    this.iconModal = {};
    this.iconError.set(null);
    this.iconModal.ref = this.modalService.show(template, {
      class: 'modal-lg',
    });
    document.body.style.paddingRight = '0px';
  }


  public hideNewThemeModal(): void {
    this.newThemeModalRef?.hide();
    this.newThemeModalRef = null;
  }

  hideIconModal(): void {
    if (!this.iconModal) {
      return;
    }
    this.iconModal.ref?.hide();
    delete this.iconModal;
  }

  newSvgFile(event: Event): void {

    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) {
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const parser = new DOMParser();
      const doc = parser.parseFromString(reader.result as string, 'image/svg+xml');
      try {
        const wb = doc.documentElement.getAttribute('viewBox');
        const items = doc.documentElement.innerHTML;
        this.svgValue.items = items;
        this.svgValue.viewBox = wb ?? ''; // the renderer falls back to the default for both
      } catch (e) {
        console.error(e);
        this.iconError.set('Can\'t parse SVG file: ' + errorMessage(e));
      }
      // a FileReader callback does not notify Angular: the previews follow this signal
      this.svgRevision.update(r => r + 1);
      this.onChange(null);
    };
    reader.readAsText(file);

  }

}



