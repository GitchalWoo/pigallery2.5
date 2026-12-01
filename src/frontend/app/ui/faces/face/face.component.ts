import {Component, input, type OnDestroy, type OnInit, ChangeDetectionStrategy} from '@angular/core';
import {RouterLink} from '@angular/router';
import {type PersonDTO} from '../../../../../common/entities/PersonDTO';
import {PersonThumbnail, ThumbnailManagerService,} from '../../gallery/thumbnailManager.service';
import {FacesService} from '../faces.service';
import {AuthenticationService} from '../../../model/network/authentication.service';
import {Config} from '../../../../../common/config/public/Config';
import {SearchQueryTypes, type TextSearch, TextSearchQueryMatchTypes,} from '../../../../../common/entities/SearchQueryDTO';

import { NgIconComponent } from '@ng-icons/core';
import {SearchQueryUtils} from '../../../../../common/SearchQueryUtils';
import {CssUrlPipe} from '../../../pipes/CssUrlPipe';

@Component({
    selector: 'app-face',
    host: {'[style.width.px]': 'size() + 2'}, // reserve the card border without letting long names expand it
    templateUrl: './face.component.html',
    styleUrls: ['./face.component.css'],
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [
    RouterLink,
    NgIconComponent,
    CssUrlPipe
]
})
export class FaceComponent implements OnInit, OnDestroy {
  readonly person = input.required<PersonDTO>();
  readonly size = input.required<number>();

  public thumbnail: PersonThumbnail | null = null;
  public searchQueryDTOstr!: string; // set by ngOnInit()

  constructor(
      private thumbnailService: ThumbnailManagerService,
      private faceService: FacesService,
      public authenticationService: AuthenticationService
  ) {
  }

  get CanUpdate(): boolean {
    return (
        (this.authenticationService.user()?.role ?? 0) >=
        Config.Faces.writeAccessMinRole
    );
  }

  ngOnInit(): void {
    const person = this.person();
    this.thumbnail = this.thumbnailService.getPersonThumbnail(person);
    this.searchQueryDTOstr = SearchQueryUtils.urlify({
      type: SearchQueryTypes.person,
      value: person.name,
      matchType: TextSearchQueryMatchTypes.exact_match,
    } as TextSearch);
  }

  ngOnDestroy(): void {
    if (this.thumbnail != null) {
      this.thumbnail.destroy();
    }
  }

  async toggleFavourite($event: MouseEvent): Promise<void> {
    $event.preventDefault();
    $event.stopPropagation();
    await this.faceService
        .setFavourite(this.person(), !this.person().isFavourite)
        .catch(console.error);
  }
}

