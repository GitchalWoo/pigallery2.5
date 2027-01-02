import {TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {NgIconComponent, NgIconsModule} from '@ng-icons/core';
import {ionAddOutline, ionTrashOutline} from '@ng-icons/ionicons';
import {GallerySearchQueryEntryComponent} from './query-entry.search.gallery.component';
import {
  type ANDSearchQuery,
  type DistanceSearch,
  type MediaTypeSearch,
  type RangeSearch,
  type SearchQueryDTO,
  SearchQueryTypes,
  type TextSearch,
  TextSearchQueryMatchTypes
} from '../../../../../../common/entities/SearchQueryDTO';

describe('GallerySearchQueryEntryComponent match types', () => {
  // only the getters and setters are tested, they need no injected services
  const entry = (queryEntry: SearchQueryDTO): GallerySearchQueryEntryComponent => {
    const c = Object.create(GallerySearchQueryEntryComponent.prototype) as GallerySearchQueryEntryComponent;
    c.queryEntry = queryEntry;
    return c;
  };

  it('shows = and != for a range search', () => {
    const c = entry({type: SearchQueryTypes.rating, min: 1, max: 2} as RangeSearch);
    expect(c.MatchingTypes).toEqual(['=', '!=']);
    expect(c.SelectedMatchType).toBe('=');
    c.SelectedMatchType = '!=';
    expect((c.queryEntry as RangeSearch).negate).toBe(true);
    expect(c.SelectedMatchType).toBe('!=');
  });

  it('offers no negation for orientation', () => {
    const c = entry({type: SearchQueryTypes.orientation, landscape: true} as SearchQueryDTO);
    expect(c.MatchingTypes).toEqual(['=']);
    expect(c.SelectedMatchType).toBe('=');
  });

  it('offers no negation for media type, as it has none', async () => {
    TestBed.configureTestingModule({
      imports: [GallerySearchQueryEntryComponent, NgIconsModule.withIcons({ionAddOutline, ionTrashOutline})],
    });
    const fixture = TestBed.createComponent(GallerySearchQueryEntryComponent);
    fixture.componentInstance.writeValue({type: SearchQueryTypes.media_type, mediaType: 'video'} as MediaTypeSearch);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.componentInstance.MatchingTypes).toEqual(['=']);
    expect(fixture.componentInstance.SelectedMatchType).toBe('=');
    const select = (fixture.nativeElement as HTMLElement).querySelector<HTMLSelectElement>('select[id^="media-type-select"]')!;
    expect(select).not.toBeNull();
    expect(select.options[select.selectedIndex].text.trim()).toBe('Video');
    select.selectedIndex = 0;
    select.dispatchEvent(new Event('change'));
    expect(fixture.componentInstance.queryEntry).toEqual({type: SearchQueryTypes.media_type, mediaType: 'photo'});
  });

  it('starts a new media type search with photos and drops the fields of the previous type', () => {
    const c = entry({type: SearchQueryTypes.keyword, value: 'a', negate: true} as TextSearch);
    c.onChange = vi.fn();
    c.queryEntry.type = SearchQueryTypes.media_type;
    c.onChangeType();
    expect(c.queryEntry).toEqual({type: SearchQueryTypes.media_type, mediaType: 'photo'});
  });

  it('keeps the text match types', () => {
    const c = entry({type: SearchQueryTypes.any_text, value: 'a', matchType: TextSearchQueryMatchTypes.globMatch} as TextSearch);
    expect(c.SelectedMatchType).toBe('glob');
    c.SelectedMatchType = '!=';
    expect((c.queryEntry as TextSearch).matchType).toBe(TextSearchQueryMatchTypes.exact_match);
    expect((c.queryEntry as TextSearch).negate).toBe(true);
  });
});

// adapted from upstream 2372ee00: the Add button bound a name that was never registered
describe('GallerySearchQueryEntryComponent Add button', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the add icon of a list query', async () => {
    const warn = vi.spyOn(console, 'warn');
    TestBed.configureTestingModule({
      imports: [GallerySearchQueryEntryComponent, NgIconsModule.withIcons({ionAddOutline, ionTrashOutline})],
    });
    const fixture = TestBed.createComponent(GallerySearchQueryEntryComponent);
    fixture.componentInstance.writeValue({
      type: SearchQueryTypes.AND,
      list: [
        {type: SearchQueryTypes.any_text, value: 'Árvíztűrő'} as TextSearch,
        {type: SearchQueryTypes.any_text, value: 'tükörfúrógép'} as TextSearch
      ]
    } as ANDSearchQuery);
    fixture.detectChanges();
    await fixture.whenStable();

    const iconNames = fixture.debugElement.queryAll(By.directive(NgIconComponent))
      .map(d => (d.componentInstance as NgIconComponent).name());
    expect(iconNames).toContain('ionAddOutline');
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('No icon named'));
  });
});

describe('GallerySearchQueryEntryComponent geocoder attribution', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows OpenStreetMap attribution on distance search when using the default Nominatim provider', async () => {
    vi.stubGlobal('ServerInject', {GeocoderDefaultOSM: true});
    TestBed.configureTestingModule({
      imports: [GallerySearchQueryEntryComponent, NgIconsModule.withIcons({ionAddOutline, ionTrashOutline})],
    });
    const fixture = TestBed.createComponent(GallerySearchQueryEntryComponent);
    fixture.componentInstance.writeValue({
      type: SearchQueryTypes.distance,
      distance: 10,
      from: {value: 'Budapest'},
    } as DistanceSearch);
    fixture.detectChanges();
    await fixture.whenStable();

    const link = (fixture.nativeElement as HTMLElement).querySelector('a[href="https://www.openstreetmap.org/copyright"]');
    expect(link).not.toBeNull();
    expect(link?.textContent).toContain('OpenStreetMap');
  });

  it('hides OpenStreetMap attribution when a custom geocoder provider is configured', async () => {
    vi.stubGlobal('ServerInject', {GeocoderDefaultOSM: false});
    TestBed.configureTestingModule({
      imports: [GallerySearchQueryEntryComponent, NgIconsModule.withIcons({ionAddOutline, ionTrashOutline})],
    });
    const fixture = TestBed.createComponent(GallerySearchQueryEntryComponent);
    fixture.componentInstance.writeValue({
      type: SearchQueryTypes.distance,
      distance: 10,
      from: {value: 'Budapest'},
    } as DistanceSearch);
    fixture.detectChanges();
    await fixture.whenStable();

    const link = (fixture.nativeElement as HTMLElement).querySelector('a[href="https://www.openstreetmap.org/copyright"]');
    expect(link).toBeNull();
  });
});
