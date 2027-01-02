import {AutoCompleteService, type RenderableAutoCompleteItem} from './autocomplete.service';
import type {NetworkService} from '../../../model/network/network.service';
import type {SearchQueryParserService} from './search-query-parser.service';
import type {GalleryCacheService} from '../cache.gallery.service';

describe('AutoCompleteService', () => {
  let getJson: ReturnType<typeof vi.fn>;
  let service: AutoCompleteService;

  beforeEach(() => {
    getJson = vi.fn().mockResolvedValue([]);
    service = new AutoCompleteService(
      {getJson} as unknown as NetworkService,
      {} as SearchQueryParserService,
      {
        getAutoComplete: () => null,
        setAutoComplete: vi.fn(),
        getMediaCacheGeneration: () => 0,
      } as unknown as GalleryCacheService
    );
  });

  const values = (items: RenderableAutoCompleteItem[]): string[] => items.map(i => i.value);

  it('should suggest the keywords with two values together with their values', () => {
    const suggest = (current: string): string[] => {
      const result = service.autoComplete({current, prev: ''});
      expect(result.more).toBeNull();
      return values(result.items);
    };
    expect(suggest('type:')).toEqual(['type:photo', 'type:video']);
    expect(suggest('type:v')).toEqual(['type:video']);
    expect(suggest('orientation:')).toEqual(['orientation:landscape', 'orientation:portrait']);
    expect(getJson).not.toHaveBeenCalled();
    // the values are not keywords
    for (const value of ['photo', 'video', 'landscape', 'portrait']) {
      expect(values(service.autoComplete({current: value, prev: ''}).items)).not.toContain(value + ':');
    }
  });
});
