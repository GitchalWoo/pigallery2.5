import {CUSTOM_ELEMENTS_SCHEMA, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {provideIcons} from '@ng-icons/core';
import {ionAddOutline, ionPeopleOutline, ionWarningOutline} from '@ng-icons/ionicons';
import {BsModalService} from 'ngx-bootstrap/modal';
import {provideZonelessTesting, rendered} from '../../testing/zoneless';
import {UserRoles} from '../../../common/entities/UserDTO';
import {type PersonDTO} from '../../../common/entities/PersonDTO';
import {SortByDirectionalTypes} from '../../../common/entities/SortingMethods';
import {AuthenticationService} from '../model/network/authentication.service';
import {NetworkService} from '../model/network/network.service';
import {NavigationService} from '../model/navigation.service';
import {PiTitleService} from '../model/pi-title.service';
import {QueryService} from '../model/query.service';
import {AlbumsComponent} from './albums/albums.component';
import {AlbumsService} from './albums/albums.service';
import {FacesComponent} from './faces/faces.component';
import {FacesService} from './faces/faces.service';
import {DuplicateComponent} from './duplicates/duplicates.component';
import {DuplicatesPhotoComponent} from './duplicates/photo/photo.duplicates.component';
import {FacesNavigatorComponent} from './faces/navigator/navigator.faces.component';
import {FrameComponent} from './frame/frame.component';
import {SearchQueryParserService} from './gallery/search/search-query-parser.service';
import {ShareService} from './gallery/share.service';
import {FaceComponent} from './faces/face/face.component';
import {AlbumComponent} from './albums/album/album.component';

/**
 * The collection pages without Zone.js: what arrives after a request or a timer must show
 * without a manual detectChanges().
 */
describe('Collection pages without Zone.js', () => {
  const getJson = vi.fn();

  beforeEach(() => {
    getJson.mockReset();
    TestBed.configureTestingModule({
      providers: [
        provideZonelessTesting(),
        provideRouter([]),
        AlbumsService,
        SearchQueryParserService,
        provideIcons({ionAddOutline, ionPeopleOutline, ionWarningOutline}),
        {provide: NetworkService, useValue: {getJson}},
        {provide: BsModalService, useValue: {}},
        {provide: AuthenticationService, useValue: {
          user: signal({role: UserRoles.Admin}),
          isAuthenticated: () => true,
        }},
        {provide: ShareService, useValue: {wait: () => Promise.resolve()}},
        {provide: NavigationService, useValue: {}},
        {provide: QueryService, useValue: {getParams: () => ({})}},
        {provide: PiTitleService, useValue: {setTitle: vi.fn()}},
      ],
    });
    TestBed.overrideComponent(AlbumsComponent, {
      remove: {imports: [FrameComponent, AlbumComponent]},
      add: {schemas: [CUSTOM_ELEMENTS_SCHEMA]},
    });
    TestBed.overrideComponent(FacesComponent, {
      remove: {imports: [FrameComponent, FacesNavigatorComponent, FaceComponent]},
      add: {schemas: [CUSTOM_ELEMENTS_SCHEMA]},
    });
    TestBed.overrideComponent(DuplicateComponent, {
      remove: {imports: [FrameComponent, DuplicatesPhotoComponent]},
      add: {schemas: [CUSTOM_ELEMENTS_SCHEMA]},
    });
  });

  it('shows the loaded albums and the Add saved search tile', async () => {
    getJson.mockResolvedValue([{id: 1, name: 'Trips'}]);
    const fixture = TestBed.createComponent(AlbumsComponent);
    const view = await rendered(fixture);
    expect(view.querySelectorAll('app-album').length).toBe(1);
    expect(view.querySelector('.add-saved-search')).not.toBeNull();
  });

  it('shows the Faces error and then the retried result', async () => {
    getJson.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([]);
    const fixture = TestBed.createComponent(FacesComponent);
    let view = await rendered(fixture);
    expect(view.querySelector('[role="alert"]')!.textContent).toContain('Could not load faces.');
    view.querySelector('button')!.click();
    view = await rendered(fixture);
    expect(view.textContent).toContain('No faces to show.');
  });

  it('splits and sorts the faces, and follows a new sorting without changing the loaded list', async () => {
    const persons = [
      {id: 1, name: 'Bob', isFavourite: false, cache: {count: 5}},
      {id: 2, name: 'Alice', isFavourite: true, cache: {count: 1}},
      {id: 3, name: 'Carol', isFavourite: false, cache: {count: 9}},
    ] as PersonDTO[];
    getJson.mockResolvedValue(persons);
    const fixture = TestBed.createComponent(FacesComponent);
    const facesService = fixture.debugElement.injector.get(FacesService);
    facesService.setSorting({method: SortByDirectionalTypes.Name, ascending: true});
    let view = await rendered(fixture);
    // without the face component, [person] is set as a property of the element
    const names = () => Array.from(view.querySelectorAll('app-face, hr')).map(e =>
      e.tagName === 'HR' ? '|' : (e as unknown as {person: PersonDTO}).person.name);
    expect(names()).toEqual(['Alice', '|', 'Bob', 'Carol']);

    facesService.setSorting({method: SortByDirectionalTypes.PersonCount, ascending: false});
    view = await rendered(fixture);
    expect(names()).toEqual(['Alice', '|', 'Carol', 'Bob']);
    expect(facesService.persons()!.map(p => p.name)).toEqual(['Bob', 'Alice', 'Carol']);
  });

  it('renders the duplicates progressively from a timer', async () => {
    const media = (name: string) => ({
      name, directory: {path: '', name: 'trip'}, metadata: {fileSize: 1, creationDate: 0},
    });
    getJson.mockResolvedValue([
      {media: [media('a.jpg'), media('b.jpg')]},
      {media: [media('c.jpg'), media('d.jpg')]},
    ]);
    // hold the component's render timer (Angular's own timers still run), so every step can be checked
    const realSetTimeout = window.setTimeout.bind(window);
    const renderSteps: (() => void)[] = [];
    let component: DuplicateComponent | undefined;
    vi.spyOn(window, 'setTimeout').mockImplementation(((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
      if (component && handler === component.renderMore) {
        renderSteps.push(component.renderMore);
        return 0;
      }
      return realSetTimeout(handler, timeout, ...args);
    }) as typeof window.setTimeout);
    try {
      const fixture = TestBed.createComponent(DuplicateComponent);
      component = fixture.componentInstance;
      let view = await rendered(fixture);
      await vi.waitFor(() => expect(view.querySelectorAll('.card').length).toBe(1));
      // the first pair only; the second one waits for the timer
      expect(view.textContent).toContain('Listing 2 duplicates (4 photos).');
      expect(view.textContent).toContain('a.jpg');
      expect(view.textContent).not.toContain('d.jpg');
      expect(renderSteps.length).toBe(1);

      renderSteps.shift()!();
      view = await rendered(fixture);
      expect(view.querySelectorAll('.card').length).toBe(2);
      expect(view.textContent).toContain('d.jpg');
    } finally {
      vi.restoreAllMocks();
    }
  });
});
