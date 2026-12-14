import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {GallerySearchFieldBaseComponent} from './search-field-base.gallery.component';
import {AutoCompleteService} from '../autocomplete.service';
import {AutoCompleteRenderItem} from '../AutoCompleteRenderItem';
import {SearchQueryTypes} from '../../../../../../common/entities/SearchQueryDTO';
import {type AutoCompleteResult, type RenderableAutoCompleteItem} from '../autocomplete.service';
import {Config} from '../../../../../../common/config/public/Config';
import {provideZonelessTesting, rendered} from '../../../../../testing/zoneless';

describe('GallerySearchFieldBaseComponent - Enter key hint', () => {

  const setUp = async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([])]
    });
    TestBed.overrideComponent(GallerySearchFieldBaseComponent, {
      set: {providers: [{provide: AutoCompleteService, useValue: {}}]}
    });
    const fixture = TestBed.createComponent(GallerySearchFieldBaseComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const input = (fixture.nativeElement as HTMLElement).querySelector('input.search-text') as HTMLInputElement;
    return {fixture, input};
  };

  // the settings and the random link use the field too, where Enter does not search
  it('should not show a search key on phone keyboards by default', async () => {
    const {input} = await setUp();

    expect(input.hasAttribute('enterkeyhint')).toBe(false);
  });

  it('should show a search key on phone keyboards where Enter searches', async () => {
    const {fixture, input} = await setUp();

    fixture.componentRef.setInput('enterKeyHint', 'search');
    fixture.detectChanges();
    await fixture.whenStable();

    expect(input.getAttribute('enterkeyhint')).toBe('search');
  });
});

describe('GallerySearchFieldBaseComponent - autocomplete accessibility', () => {

  const create = () => {
    const fixture = TestBed.createComponent(GallerySearchFieldBaseComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return {fixture, el, input: el.querySelector('input.search-text') as HTMLInputElement};
  };
  const showSuggestions = (fixture: ReturnType<typeof create>['fixture']) => {
    fixture.componentInstance.autoCompleteRenders.set([
      new AutoCompleteRenderItem('Alice', 'al', SearchQueryTypes.person, 'person:Alice'),
      new AutoCompleteRenderItem('Albania', 'al', SearchQueryTypes.position, 'position:Albania'),
    ]);
    fixture.detectChanges();
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter([])]
    });
    TestBed.overrideComponent(GallerySearchFieldBaseComponent, {
      set: {providers: [{provide: AutoCompleteService, useValue: {}}]}
    });
  });

  it('should be a collapsed combobox without suggestions', () => {
    const {el, input} = create();

    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-autocomplete')).toBe('list');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('[role="listbox"]')).toBeNull();
  });

  it('should point the combobox at the suggestion list', () => {
    const {fixture, el, input} = create();
    showSuggestions(fixture);

    const list = el.querySelector('[role="listbox"]') as HTMLElement;
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(list.id).toBeTruthy();
    expect(input.getAttribute('aria-controls')).toBe(list.id);
    expect(list.querySelectorAll('[role="option"]').length).toBe(2);
  });

  it('should mark the highlighted suggestion as selected', () => {
    const {fixture, el} = create();
    showSuggestions(fixture);

    const options = Array.from(el.querySelectorAll('[role="option"]'));
    expect(options.map(o => o.getAttribute('aria-selected'))).toEqual(['false', 'false']);

    options[0].dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(options.map(o => o.getAttribute('aria-selected'))).toEqual(['true', 'false']);

    options[1].dispatchEvent(new MouseEvent('mouseenter'));
    fixture.detectChanges();
    expect(options.map(o => o.getAttribute('aria-selected'))).toEqual(['false', 'true']);
  });

  // the navbar and the search modal can show a search field at the same time
  it('should give every field its own list id', () => {
    const a = create();
    const b = create();

    expect(a.input.getAttribute('aria-controls')).not.toBe(b.input.getAttribute('aria-controls'));
  });
});

describe('GallerySearchFieldBaseComponent - autocomplete results', () => {
  const oldEnabled = Config.Search.AutoComplete.enabled;
  const item = (value: string): RenderableAutoCompleteItem =>
    ({value, type: SearchQueryTypes.keyword, queryHint: value});
  const deferred = () => {
    let resolve!: (items: RenderableAutoCompleteItem[] | null) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<RenderableAutoCompleteItem[] | null>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return {promise, resolve, reject};
  };
  let autoComplete: ReturnType<typeof vi.fn<(text: {current: string}) => AutoCompleteResult>>;

  beforeEach(() => {
    Config.Search.AutoComplete.enabled = true;
    autoComplete = vi.fn();
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideZonelessTesting()]
    });
    TestBed.overrideComponent(GallerySearchFieldBaseComponent, {
      set: {providers: [{provide: AutoCompleteService, useValue: {autoComplete, getPrefixLessSearchText: (t: string) => t}}]}
    });
  });

  afterEach(() => {
    Config.Search.AutoComplete.enabled = oldEnabled;
  });

  const create = async () => {
    const fixture = TestBed.createComponent(GallerySearchFieldBaseComponent);
    await rendered(fixture);
    const type = (text: string) => {
      fixture.componentInstance.rawSearchText.set(text);
      fixture.componentInstance.onSearchChange();
    };
    const options = async () => Array.from((await rendered(fixture)).querySelectorAll('[role="option"]'))
      .map(o => o.textContent!.trim());
    return {fixture, type, options};
  };

  it('shows the keywords at once and the server results when they arrive', async () => {
    const more = deferred();
    autoComplete.mockReturnValue({items: [item('kw')], more: more.promise});
    const {type, options} = await create();

    type('al');
    expect(await options()).toEqual(['kw']);

    more.resolve([item('alice'), item('kw')]);
    await vi.waitFor(async () => expect(await options()).toEqual(['alice', 'kw']));
  });

  it('drops the late server results of an older request', async () => {
    const first = deferred();
    const second = deferred();
    autoComplete
      .mockReturnValueOnce({items: [], more: first.promise})
      .mockReturnValueOnce({items: [], more: second.promise});
    const {type, options} = await create();

    type('a');
    type('ab');
    second.resolve([item('abba')]);
    await vi.waitFor(async () => expect(await options()).toEqual(['abba']));

    first.resolve([item('alice')]);
    await first.promise;
    await Promise.resolve();
    expect(await options()).toEqual(['abba']);
  });

  it('keeps the shown items when the server fails or the answer is no longer valid', async () => {
    const failed = deferred();
    const stale = deferred();
    autoComplete
      .mockReturnValueOnce({items: [item('kw')], more: failed.promise})
      .mockReturnValueOnce({items: [item('kw2')], more: stale.promise});
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const {type, options} = await create();

    type('a');
    failed.reject(new Error('offline'));
    await vi.waitFor(() => expect(error).toHaveBeenCalled());
    expect(await options()).toEqual(['kw']);

    type('ab');
    stale.resolve(null);
    await stale.promise;
    await Promise.resolve();
    expect(await options()).toEqual(['kw2']);
  });

  it('shows the hint of the first suggestion while the field has focus', async () => {
    autoComplete.mockReturnValue({items: [item('person:alice')], more: null});
    const {fixture, type} = await create();
    fixture.componentInstance.onFocus();
    type('person:al');
    expect(fixture.componentInstance.SearchHint()).toBe('person:alice');
    fixture.componentInstance.onFocusLost();
    expect(fixture.componentInstance.SearchHint()).toBe('person:al');
  });
});

describe('GallerySearchFieldBaseComponent - OpenStreetMap geocoder attribution', () => {
  const oldEnabled = Config.Search.AutoComplete.enabled;
  let autoComplete: ReturnType<typeof vi.fn<(text: {current: string}) => AutoCompleteResult>>;

  beforeEach(() => {
    Config.Search.AutoComplete.enabled = true;
    vi.stubGlobal('ServerInject', {GeocoderDefaultOSM: true});
    autoComplete = vi.fn().mockReturnValue({items: [], more: null});
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideZonelessTesting()]
    });
    TestBed.overrideComponent(GallerySearchFieldBaseComponent, {
      set: {providers: [{provide: AutoCompleteService, useValue: {autoComplete, getPrefixLessSearchText: (t: string) => t}}]}
    });
  });

  afterEach(() => {
    Config.Search.AutoComplete.enabled = oldEnabled;
    vi.unstubAllGlobals();
  });

  const osmLink = (el: HTMLElement) =>
    el.querySelector('a[href="https://www.openstreetmap.org/copyright"]');

  it('shows attribution when a distance autocomplete suggestion is visible', async () => {
    autoComplete.mockReturnValue({
      items: [{value: 'Budapest', type: SearchQueryTypes.distance, queryHint: '10-km-from:Budapest'}],
      more: null,
    });
    const fixture = TestBed.createComponent(GallerySearchFieldBaseComponent);
    await rendered(fixture);
    fixture.componentInstance.rawSearchText.set('10-km-from:Budapest');
    fixture.componentInstance.onSearchChange();

    const el = await rendered(fixture);
    expect(osmLink(el)).not.toBeNull();
  });

  it('shows attribution for a distance query even when autocomplete has no matching suggestions', async () => {
    autoComplete.mockReturnValue({items: [], more: null});
    const fixture = TestBed.createComponent(GallerySearchFieldBaseComponent);
    await rendered(fixture);
    fixture.componentInstance.rawSearchText.set('10-km-from:Budapest');
    fixture.componentInstance.onSearchChange();

    const el = await rendered(fixture);
    expect(el.querySelector('[role="listbox"]')).toBeNull();
    expect(el.querySelector('.geocoder-attribution')).not.toBeNull();
    expect(el.querySelector('.geocoder-attribution-floating')).toBeNull();
    expect(osmLink(el)).not.toBeNull();
  });

  it('uses floating attribution only when floatingAttribution is enabled (navbar)', async () => {
    autoComplete.mockReturnValue({items: [], more: null});
    const fixture = TestBed.createComponent(GallerySearchFieldBaseComponent);
    fixture.componentRef.setInput('floatingAttribution', true);
    await rendered(fixture);
    fixture.componentInstance.rawSearchText.set('10-km-from:Budapest');
    fixture.componentInstance.onSearchChange();

    const el = await rendered(fixture);
    expect(el.querySelector('.geocoder-attribution-floating')).not.toBeNull();
    expect(el.querySelector('.geocoder-attribution')).toBeNull();
    expect(osmLink(el)).not.toBeNull();
  });

  it('shows attribution for a distance query when autocomplete is disabled', async () => {
    Config.Search.AutoComplete.enabled = false;
    const fixture = TestBed.createComponent(GallerySearchFieldBaseComponent);
    await rendered(fixture);
    fixture.componentInstance.rawSearchText.set('10-km-from:Budapest');
    fixture.componentInstance.onSearchChange();

    const el = await rendered(fixture);
    expect(autoComplete).not.toHaveBeenCalled();
    expect(osmLink(el)).not.toBeNull();
  });

  it('hides attribution for non-distance queries or when a custom geocoder is configured', async () => {
    const fixture = TestBed.createComponent(GallerySearchFieldBaseComponent);
    await rendered(fixture);
    fixture.componentInstance.rawSearchText.set('person:Alice');
    fixture.componentInstance.onSearchChange();
    expect(osmLink(await rendered(fixture))).toBeNull();

    vi.stubGlobal('ServerInject', {GeocoderDefaultOSM: false});
    const customFixture = TestBed.createComponent(GallerySearchFieldBaseComponent);
    await rendered(customFixture);
    customFixture.componentInstance.rawSearchText.set('10-km-from:Budapest');
    customFixture.componentInstance.onSearchChange();
    expect(osmLink(await rendered(customFixture))).toBeNull();
  });
});
