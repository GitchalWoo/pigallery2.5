import {BehaviorSubject, of} from 'rxjs';
import {signal} from '@angular/core';
import {GalleryNavigatorService} from './navigator.service';
import {GalleryCacheService} from '../cache.gallery.service';
import {GridSizes} from '../../../../../common/entities/GridSizes';
import {Config} from '../../../../../common/config/public/Config';
import {type ContentWrapperWithError} from '../../../../../common/entities/ContentWrapper';

describe('GalleryNavigatorService grid size', () => {
  const folder = (name: string) => ({directory: {path: 'Trips/', name}} as ContentWrapperWithError);
  const timelineKey = 'GRID_SIZE:timeline';
  let defaultSize: GridSizes;

  const setup = (initial = folder('Lake')) => {
    const content = new BehaviorSubject<ContentWrapperWithError>(initial);
    const cache = new GalleryCacheService(
      {version: new BehaviorSubject(null)} as never, {user: signal(null), userChanges: of(null)} as never,
      {getSharingKey: () => null} as never
    );
    const service = new GalleryNavigatorService(cache, {content} as never);
    return {content, service};
  };

  beforeEach(() => {
    localStorage.clear();
    defaultSize = Config.Gallery.NavBar.defaultGidSize;
    Config.Gallery.NavBar.defaultGidSize = GridSizes.medium;
  });
  afterEach(() => {
    localStorage.clear();
    Config.Gallery.NavBar.defaultGidSize = defaultSize;
  });

  it('keeps the Timeline size apart from the last opened folder', () => {
    const {service} = setup();
    service.setGridSize(GridSizes.large);
    expect(localStorage.getItem('GRID_SIZE:Trips//Lake')).toBe(String(GridSizes.large));

    service.showTimeline();
    expect(service.girdSize.value).toBe(GridSizes.medium);
    expect(service.isDefaultGridSize()).toBe(true);

    service.setGridSize(GridSizes.extraSmall);
    expect(localStorage.getItem(timelineKey)).toBe(String(GridSizes.extraSmall));
    expect(localStorage.getItem('GRID_SIZE:Trips//Lake')).toBe(String(GridSizes.large));

    service.showContent();
    expect(service.girdSize.value).toBe(GridSizes.large);
    service.showTimeline();
    expect(service.girdSize.value).toBe(GridSizes.extraSmall);
  });

  it('removes the saved Timeline size when the default is chosen again', () => {
    const {service} = setup();
    service.showTimeline();
    service.setGridSize(GridSizes.small);
    service.setGridSize(GridSizes.medium);
    expect(localStorage.getItem(timelineKey)).toBeNull();
  });

  it('reads a saved Timeline size after a reload (a new service)', () => {
    localStorage.setItem(timelineKey, String(GridSizes.extraLarge));
    const {service} = setup();
    service.showTimeline();
    expect(service.girdSize.value).toBe(GridSizes.extraLarge);
  });

  it('does not take a folder size that loads while the Timeline is shown', () => {
    localStorage.setItem('GRID_SIZE:Trips//Forest', String(GridSizes.small));
    const {content, service} = setup();
    service.showTimeline();
    content.next(folder('Forest'));
    expect(service.girdSize.value).toBe(GridSizes.medium);

    service.showContent();
    expect(service.girdSize.value).toBe(GridSizes.small);
    content.next(folder('Lake'));
    expect(service.girdSize.value).toBe(GridSizes.medium);
  });
});
