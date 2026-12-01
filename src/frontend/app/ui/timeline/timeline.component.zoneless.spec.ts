import {CUSTOM_ELEMENTS_SCHEMA, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {ActivatedRoute} from '@angular/router';
import {of, Subject} from 'rxjs';
import {UserRoles} from '../../../../common/entities/UserDTO';
import {GridSizes} from '../../../../common/entities/GridSizes';
import {AuthenticationService} from '../../model/network/authentication.service';
import {NavigationService} from '../../model/navigation.service';
import {PiTitleService} from '../../model/pi-title.service';
import {ScrollRestorationService} from '../../model/scroll-restoration.service';
import {provideZonelessTesting, rendered} from '../../../testing/zoneless';
import {FrameComponent} from '../frame/frame.component';
import {GalleryGridComponent} from '../gallery/grid/grid.gallery.component';
import {MediaButtonModalComponent} from '../gallery/grid/photo/media-button-modal/media-button-modal.component';
import {GalleryLightboxComponent} from '../gallery/lightbox/lightbox.gallery.component';
import {GalleryNavigatorService} from '../gallery/navigator/navigator.service';
import {ShareService} from '../gallery/share.service';
import {GridSizeMenuComponent} from '../utils/grid-size-menu/grid-size-menu.component';
import {TimelineScrubberComponent} from './scrubber/timeline-scrubber.component';
import {TimelineComponent} from './timeline.component';
import {TimelineStore} from './timeline.store';

// The Timeline template reads the store's plain state: a store change must render it without a zone tick
describe('TimelineComponent without Zone.js', () => {
  it('shows what the summary request loaded without another event', async () => {
    const store = {
      changes: new Subject<void>(),
      days: null as unknown[] | null,
      summary: null,
      error: null as string | null,
      loading: false,
      revision: 0,
      shouldRefreshSummary: false,
      placeholderAspect: null,
      dayOfMedia: () => null,
      runAround: () => null,
      ensureLoaded: () => Promise.resolve(),
      // the response arrives after the page rendered, with no event of the page
      loadSummary: vi.fn(async (): Promise<void> => {
        await new Promise(resolve => setTimeout(resolve));
        store.days = [];
        store.revision++;
        store.changes.next();
      }),
    };
    TestBed.configureTestingModule({
      providers: [
        provideZonelessTesting(),
        {provide: TimelineStore, useValue: store},
        {provide: AuthenticationService, useValue: {isAuthenticated: () => true, user: signal({role: UserRoles.Admin})}},
        {provide: ShareService, useValue: {wait: () => Promise.resolve()}},
        {provide: NavigationService, useValue: {}},
        {provide: PiTitleService, useValue: {setTitle: vi.fn()}},
        {provide: ScrollRestorationService, useValue: {}},
        {provide: ActivatedRoute, useValue: {snapshot: {queryParams: {}}, queryParams: of({})}},
        {provide: GalleryNavigatorService, useValue: {
          showTimeline: vi.fn(), girdSize: signal(GridSizes.medium), isDefaultGridSize: () => true, setGridSize: vi.fn(),
        }},
      ],
    });
    TestBed.overrideComponent(TimelineComponent, {
      remove: {imports: [FrameComponent, GalleryGridComponent, GalleryLightboxComponent, MediaButtonModalComponent,
          TimelineScrubberComponent, GridSizeMenuComponent]},
      add: {schemas: [CUSTOM_ELEMENTS_SCHEMA]},
    });
    const fixture = TestBed.createComponent(TimelineComponent);
    const view = await rendered(fixture);

    await vi.waitFor(() => expect(store.loadSummary).toHaveBeenCalled());
    await vi.waitFor(() => expect(view.textContent).toContain('No media to show.'));
    expect(view.querySelector('[role="status"]')).toBeNull();
  });
});
