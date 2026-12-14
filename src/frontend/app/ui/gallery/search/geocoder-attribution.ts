import {SearchQueryParser} from '../../../../../common/SearchQueryParser';
import {
  ListSearchQueryTypes,
  type SearchListQuery,
  type SearchQueryDTO,
  SearchQueryTypes,
} from '../../../../../common/entities/SearchQueryDTO';

/* Injected geocoder provider flag from server side */
// eslint-disable-next-line @typescript-eslint/no-namespace -- the server injects this global into index.html
declare namespace ServerInject {
  export let GeocoderDefaultOSM: boolean | undefined;
}

const queryParser = new SearchQueryParser();

export function isDefaultOsmGeocoder(): boolean {
  return typeof ServerInject !== 'undefined' && ServerInject.GeocoderDefaultOSM === true;
}

function containsDistanceQuery(query: SearchQueryDTO | undefined): boolean {
  if (!query) {
    return false;
  }
  if (query.type === SearchQueryTypes.distance) {
    return true;
  }
  if (ListSearchQueryTypes.includes(query.type)) {
    const list = (query as SearchListQuery).list;
    return Array.isArray(list) && list.some((child) => containsDistanceQuery(child));
  }
  return false;
}

export function hasDistanceSearchText(rawSearchText: string): boolean {
  const trimmed = rawSearchText.trim();
  if (!trimmed) {
    return false;
  }
  try {
    return containsDistanceQuery(queryParser.parse(trimmed));
  } catch {
    return false;
  }
}
