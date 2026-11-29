import {Component, ElementRef, HostListener, type OnInit, ViewChild, ChangeDetectionStrategy} from '@angular/core';
import {FacesService} from './faces.service';
import {QueryService} from '../../model/query.service';
import {combineLatest, Observable} from 'rxjs';
import {map} from 'rxjs/operators';
import {type PersonDTO} from '../../../../common/entities/PersonDTO';
import {PiTitleService} from '../../model/pi-title.service';
import { FrameComponent } from '../frame/frame.component';
import { AsyncPipe } from '@angular/common';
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
    AsyncPipe,
    FacesNavigatorComponent,
    EmptyStateComponent,
    SpinnerComponent
]
})
export class FacesComponent implements OnInit {
  @ViewChild('container', {static: true}) container!: ElementRef;
  public size!: number; // set by updateSize(), which ngOnInit() calls
  loadError = false;
  favourites: Observable<PersonDTO[]>;
  nonFavourites: Observable<PersonDTO[]>;

  constructor(
      public facesService: FacesService,
      public queryService: QueryService,
      private piTitleService: PiTitleService
  ) {
    this.loadFaces();

    const sortedPersons = combineLatest([this.facesService.persons, this.facesService.sorting]).pipe(
      map(([persons, sorting]) => {
        return [...(persons ?? [])].sort((p1: PersonDTO, p2: PersonDTO) => {
          let res: number;
          if (sorting.method === SortByDirectionalTypes.PersonCount) {
            res = (p1.cache?.count || 0) - (p2.cache?.count || 0);
          } else {
            res = p1.name.localeCompare(p2.name);
          }
          return res * (sorting.ascending ? 1 : -1);
        });
      })
    );

    this.favourites = sortedPersons.pipe(
        map((value) => value.filter((p) => p.isFavourite))
    );
    this.nonFavourites = sortedPersons.pipe(
        map((value) => value.filter((p) => !p.isFavourite))
    );
  }

  loadFaces(): void {
    this.loadError = false;
    this.facesService.getPersons().catch(() => {
      this.loadError = true;
    });
  }

  ngOnInit(): void {
    this.piTitleService.setTitle($localize`Faces`);
    this.updateSize();
  }

  @HostListener('window:resize')
  onResize(): void {
    this.updateSize();
  }

  private updateSize(): void {
    const element = this.container.nativeElement as HTMLElement;
    const style = getComputedStyle(element);
    const width = Math.max(1, element.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0));
    const columns = Math.max(1, Math.round(width / 225));
    this.size = Math.max(1, Math.floor(width / columns) - 10);
  }
}

