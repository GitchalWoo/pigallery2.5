import {type AfterViewInit, Component, computed, ElementRef, HostListener, type OnInit, signal, viewChild, ChangeDetectionStrategy} from '@angular/core';
import {FacesService} from './faces.service';
import {QueryService} from '../../model/query.service';
import {type PersonDTO} from '../../../../common/entities/PersonDTO';
import {PiTitleService} from '../../model/pi-title.service';
import { FrameComponent } from '../frame/frame.component';
import { FaceComponent } from './face/face.component';
import {SortByDirectionalTypes} from '../../../../common/entities/SortingMethods';
import { FacesNavigatorComponent } from './navigator/navigator.faces.component';
import {EmptyStateComponent} from '../utils/empty-state/empty-state.component';
import {SpinnerComponent} from '../utils/spinner/spinner.component';

@Component({
    selector: 'app-faces',
    templateUrl: './faces.component.html',
    styleUrls: ['./faces.component.css'],
    changeDetection: ChangeDetectionStrategy.Eager,
    providers: [FacesService],
    imports: [
    FrameComponent,
    FaceComponent,
    FacesNavigatorComponent,
    EmptyStateComponent,
    SpinnerComponent
]
})
export class FacesComponent implements OnInit, AfterViewInit {
  readonly container = viewChild.required<ElementRef>('container');
  public readonly size = signal(0); // set by updateSize() once the view exists
  readonly loadError = signal(false);
  private readonly sortedPersons = computed((): PersonDTO[] => {
    const sorting = this.facesService.sorting();
    // sorting a copy: the service's list must not change in place
    return [...(this.facesService.persons() ?? [])].sort((p1: PersonDTO, p2: PersonDTO) => {
      let res: number;
      if (sorting.method === SortByDirectionalTypes.PersonCount) {
        res = (p1.cache?.count || 0) - (p2.cache?.count || 0);
      } else {
        res = p1.name.localeCompare(p2.name);
      }
      return res * (sorting.ascending ? 1 : -1);
    });
  });
  readonly favourites = computed(() => this.sortedPersons().filter((p) => p.isFavourite));
  readonly nonFavourites = computed(() => this.sortedPersons().filter((p) => !p.isFavourite));

  constructor(
      public facesService: FacesService,
      public queryService: QueryService,
      private piTitleService: PiTitleService
  ) {
    this.loadFaces();
  }

  loadFaces(): void {
    this.loadError.set(false);
    this.facesService.getPersons().catch(() => {
      this.loadError.set(true);
    });
  }

  ngOnInit(): void {
    this.piTitleService.setTitle($localize`Faces`);
  }

  ngAfterViewInit(): void {
    this.updateSize();
  }

  @HostListener('window:resize')
  onResize(): void {
    this.updateSize();
  }

  private updateSize(): void {
    const element = this.container().nativeElement as HTMLElement;
    const style = getComputedStyle(element);
    const width = Math.max(1, element.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0));
    const columns = Math.max(1, Math.round(width / 225));
    this.size.set(Math.max(1, Math.floor(width / columns) - 10));
  }
}

