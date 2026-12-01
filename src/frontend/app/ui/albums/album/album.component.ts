import {Component, input, type OnDestroy, type OnInit, TemplateRef, ChangeDetectionStrategy} from '@angular/core';
import {BsModalRef, BsModalService} from 'ngx-bootstrap/modal';
import {RouterLink} from '@angular/router';
import {Thumbnail, ThumbnailManagerService,} from '../../gallery/thumbnailManager.service';
import {AuthenticationService} from '../../../model/network/authentication.service';
import {AlbumsService} from '../albums.service';
import {type AlbumBaseDTO} from '../../../../../common/entities/album/AlbumBaseDTO';
import {Media} from '../../gallery/Media';
import {type SavedSearchDTO} from '../../../../../common/entities/album/SavedSearchDTO';
import {UserRoles} from '../../../../../common/entities/UserDTO';
import {Config} from '../../../../../common/config/public/Config';
import {SearchQueryUtils} from '../../../../../common/SearchQueryUtils';
import { IconComponent } from '../../../icon.component';
import { NgIconComponent } from '@ng-icons/core';
import {CssUrlPipe} from '../../../pipes/CssUrlPipe';

@Component({
    selector: 'app-album',
    templateUrl: './album.component.html',
    styleUrls: ['./album.component.css'],
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [
    RouterLink,
    IconComponent,
    NgIconComponent,
    CssUrlPipe
]
})
export class AlbumComponent implements OnInit, OnDestroy {
  readonly album = input.required<AlbumBaseDTO>();
  readonly size = input.required<number>();
  public readonly svgIcon = Config.Server.svgIcon;

  public thumbnail: Thumbnail | null = null;
  private modalRef: BsModalRef | null = null;

  constructor(
      private thumbnailService: ThumbnailManagerService,
      private albumService: AlbumsService,
      private modalService: BsModalService,
      public authenticationService: AuthenticationService
  ) {
  }

  get IsSavedSearch(): boolean {
    return !!this.AsSavedSearch.searchQuery;
  }

  get AsSavedSearch(): SavedSearchDTO {
    return this.album() as SavedSearchDTO;
  }

  get CanUpdate(): boolean {
    return (this.authenticationService.user()?.role ?? 0) >= UserRoles.Admin;
  }

  get RouterLink(): string[] | null {
    if (this.IsSavedSearch) {
      return ['/search', SearchQueryUtils.urlify(this.AsSavedSearch.searchQuery)];
    }
    // TODO: add "normal" albums here once they are ready, see: https://github.com/bpatrik/pigallery2/issues/301
    return null;
  }

  ngOnInit(): void {
    const album = this.album();
    if (album.cache?.cover) {
      this.thumbnail = this.thumbnailService.getThumbnail(
          new Media(album.cache.cover, this.size(), this.size())
      );
    }
  }

  ngOnDestroy(): void {
    if (this.thumbnail != null) {
      this.thumbnail.destroy();
    }
    this.hideModal();
  }

  // the icon is inside the link of the album: it must not open the album (#1312)
  askDelete($event: MouseEvent, confirm: TemplateRef<unknown>): void {
    $event.preventDefault();
    $event.stopPropagation();
    this.modalRef = this.modalService.show(confirm);
  }

  hideModal(): void {
    this.modalRef?.hide();
    this.modalRef = null;
  }

  async deleteAlbum(): Promise<void> {
    this.hideModal();
    await this.albumService.deleteAlbum(this.album()).catch(console.error);
  }
}

