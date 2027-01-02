import {SearchQueryParserService} from './search-query-parser.service';
import {SearchQueryTypes, type TextSearch} from '../../../../../common/entities/SearchQueryDTO';

describe('SearchQueryParserService', () => {
  const service = new SearchQueryParserService();

  it('should drop empty brackets', () => {
    expect(service.parse('abba or ()')).toEqual({type: SearchQueryTypes.any_text, value: 'abba'} as TextSearch);
    expect(service.parse('()')).toEqual({type: SearchQueryTypes.any_text, value: ''} as TextSearch);
  });
});
