import {fakeUser} from '../../../testing/fake-user';
import {VersionService} from '../../model/version.service';
import {UserRoles} from '../../../../common/entities/UserDTO';
import {type ContentWrapper, type PackedContentWrapperWithError} from '../../../../common/entities/ContentWrapper';
import {ThemeModes} from '../../../../common/config/public/ClientConfig';
import {SearchQueryTypes, type TextSearch} from '../../../../common/entities/SearchQueryDTO';
import {GroupByTypes, SortByTypes} from '../../../../common/entities/SortingMethods';
import {GridSizes} from '../../../../common/entities/GridSizes';
import {GalleryCacheService} from './cache.gallery.service';

describe('GalleryCacheService media ownership', () => {
  const admin = {id: 1, name: 'admin', role: UserRoles.Admin, projectionKey: 'projection'};
  const directory = {directory: {name: 'photos', path: ''}} as PackedContentWrapperWithError;
  const setup = () => {
    const user = fakeUser();
    const getSharingKey = vi.fn().mockReturnValue(null);
    const version = new VersionService({} as never);
    const cache = new GalleryCacheService(
      version, {user: user.signal, userChanges: user.changes} as any, {getSharingKey} as any
    );
    return {cache, user, getSharingKey, version};
  };

  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('preserves media for the same account and projection across login and reload', () => {
    const first = setup();
    first.user.next(admin);
    first.cache.setDirectory(directory);
    first.user.next(null);
    expect(first.cache.getDirectory('photos')).toBeNull();

    const second = setup();
    second.user.next({...admin});
    expect(second.cache.getDirectory('photos')).toEqual(directory);
  });

  it('clears directory entries when entering a share or changing projection and keeps preferences', () => {
    const {cache, user, getSharingKey} = setup();
    user.next(admin);
    cache.setDirectory(directory);
    cache.setThemeMode(ThemeModes.dark);
    getSharingKey.mockReturnValue('share');
    expect(cache.getDirectory('photos')).toBeNull();

    user.next({id: 0, name: 'Guest', role: UserRoles.LimitedGuest, usedSharingKey: 'share'});
    expect(cache.getDirectory('photos')!.directory).toBeUndefined();
    cache.setDirectory(directory);
    user.next({...user.value!, projectionKey: 'changed'});
    expect(cache.getDirectory('photos')!.directory).toBeUndefined();
    expect(localStorage.getItem('THEME_MODE')).toBe(ThemeModes[ThemeModes.dark]);
  });

  it('ignores a late write from another tab using a former owner’s cache key', () => {
    const {cache, user} = setup();
    user.next(admin);
    cache.setDirectory(directory);
    const oldKey = Object.keys(localStorage).find(key => key.startsWith('CONTENT:'));
    const oldValue = localStorage.getItem(oldKey!);
    user.next({id: 2, name: 'reader', role: UserRoles.User});
    localStorage.setItem(oldKey!, oldValue!);
    expect(cache.getDirectory('photos')!.directory).toBeUndefined();
  });

  it('clears the cached content as soon as a new data version arrives', () => {
    const {cache, user, version} = setup();
    user.next(admin);
    version.onNewVersion('v1');
    cache.setDirectory(directory);
    expect(cache.getDirectory('photos')).toEqual(directory);

    version.onNewVersion('v1');
    expect(cache.getDirectory('photos')).toEqual(directory);

    // synchronously: the response that brought the version is cached right after
    version.onNewVersion('v2');
    expect(cache.getDirectory('photos')!.directory).toBeUndefined();
    expect(localStorage.getItem('VERSION')).toBe('v2');
  });

  it('clears content cached under an older version when it starts after the version arrived', () => {
    const first = setup();
    first.user.next(admin);
    first.version.onNewVersion('v1');
    first.cache.setDirectory(directory);

    const user = fakeUser();
    const version = new VersionService({} as never);
    version.onNewVersion('v2');
    const cache = new GalleryCacheService(
      version, {user: user.signal, userChanges: user.changes} as any, {getSharingKey: () => null} as any
    );
    user.next({...admin});
    expect(cache.getDirectory('photos')!.directory).toBeUndefined();
  });

  describe('content that does not fit', () => {
    const searchQuery = {type: SearchQueryTypes.any_text, value: 'a'} as TextSearch;
    const search = (length: number) =>
      ({searchResult: {searchQuery, media: [{n: 'x'.repeat(length)}]}}) as unknown as PackedContentWrapperWithError;
    const TOO_BIG = 10 * 1000 * 1000; // browsers (and jsdom) store about 5M characters

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('should keep the rest of the cache and preferences when a search result is too big', () => {
      const {cache, user} = setup();
      user.next(admin);
      const cw = {directory: {name: 'photos', path: ''}} as ContentWrapper;
      cache.setDirectory(directory);
      cache.setThemeMode(ThemeModes.dark);
      cache.setSorting(cw, {method: SortByTypes.Name, ascending: true});
      cache.setGrouping(cw, {method: GroupByTypes.Date, ascending: false});
      cache.setGridSize(cw, GridSizes.large);
      const ownerBefore = localStorage.getItem('MEDIA_CACHE_OWNER');

      cache.setSearch(search(TOO_BIG));

      expect(cache.getSearch(searchQuery)).toBeNull();
      expect(cache.getDirectory('photos')!.directory).toBeDefined();
      expect(cache.getThemeMode()).toBe(ThemeModes.dark);
      expect(cache.getSorting(cw)).toEqual({method: SortByTypes.Name, ascending: true});
      expect(cache.getGrouping(cw)).toEqual({method: GroupByTypes.Date, ascending: false});
      expect(cache.getGridSize(cw)).toBe(GridSizes.large);
      expect(localStorage.getItem('MEDIA_CACHE_OWNER')).toBe(ownerBefore);
    });

    it('should not keep the old version of a search result that became too big', () => {
      const {cache, user} = setup();
      user.next(admin);
      cache.setSearch(search(10));
      expect(cache.getSearch(searchQuery)).not.toBeNull();
      cache.setSearch(search(TOO_BIG));
      expect(cache.getSearch(searchQuery)).toBeNull();
    });

    it('should keep the rest of the cache when a directory is too big', () => {
      const {cache, user} = setup();
      user.next(admin);
      cache.setDirectory(directory);
      cache.setDirectory({directory: {name: 'big', path: './', media: [{n: 'x'.repeat(TOO_BIG)}]}} as unknown as PackedContentWrapperWithError);
      expect(cache.getDirectory('big')!.directory).toBeUndefined();
      expect(cache.getDirectory('photos')!.directory).toBeDefined();
    });

    it('should still empty the cache when it is full of small items', () => {
      vi.spyOn(console, 'error').mockReturnValue();
      const {cache, user} = setup();
      user.next(admin);
      cache.setDirectory(directory);
      localStorage.setItem('SEARCH:other', 'x'.repeat(4.9 * 1000 * 1000));
      cache.setSearch(search(500 * 1000));
      expect(localStorage.getItem('SEARCH:other')).toBeNull();
      expect(cache.getDirectory('photos')!.directory).toBeUndefined();
    });
  });
});
