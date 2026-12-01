import {TestBed} from '@angular/core/testing';
import {AlbumsComponent} from './albums.component';
import {AlbumsService} from './albums.service';
import {SearchQueryParserService} from '../gallery/search/search-query-parser.service';
import {RangeSearch, SearchQueryDTO, SearchQueryTypes, TextSearch} from '../../../../common/entities/SearchQueryDTO';

describe('AlbumsComponent - IsSearchQueryEmpty', () => {
  let component: AlbumsComponent;

  beforeEach(() => {
    const albumsService = {getAlbums: () => Promise.resolve()} as unknown as AlbumsService;
    // its signal queries need an injection context
    component = TestBed.runInInjectionContext(() => new AlbumsComponent(
      albumsService, null!, null!, null!, null!, null!, null!,
      new SearchQueryParserService()
    ));
  });

  const withQuery = (q: SearchQueryDTO): boolean => {
    component.savedSearch.searchQuery = q as TextSearch;
    return component.IsSearchQueryEmpty;
  };

  it('should be empty for an empty text query', () => {
    expect(withQuery({type: SearchQueryTypes.any_text, value: ''} as TextSearch)).toBe(true);
  });

  it('should not be empty for a text query', () => {
    expect(withQuery({type: SearchQueryTypes.any_text, value: 'cat'} as TextSearch)).toBe(false);
  });

  it('should be empty for a date query without dates', () => {
    expect(withQuery({type: SearchQueryTypes.date} as RangeSearch)).toBe(true);
  });

  it('should not be empty for a date query with dates', () => {
    expect(withQuery({type: SearchQueryTypes.date, min: Date.UTC(2024, 0, 10)} as RangeSearch)).toBe(false);
    expect(withQuery({type: SearchQueryTypes.date, max: Date.UTC(2024, 0, 10)} as RangeSearch)).toBe(false);
    expect(withQuery({
      type: SearchQueryTypes.date,
      min: Date.UTC(2024, 0, 10),
      max: Date.UTC(2024, 1, 20)
    } as RangeSearch)).toBe(false);
  });

  it('should not be empty for a date query with a leftover empty text value', () => {
    // switching the type in the query builder used to leave value: '' behind
    expect(withQuery({type: SearchQueryTypes.date, value: '', min: Date.UTC(2024, 0, 10)} as unknown as RangeSearch)).toBe(false);
  });
});
