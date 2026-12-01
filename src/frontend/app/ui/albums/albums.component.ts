import {Component, ElementRef, HostListener, type OnInit, signal, TemplateRef, viewChild, ChangeDetectionStrategy} from '@angular/core';
import {AlbumsService} from './albums.service';
import {BsModalRef, BsModalService} from 'ngx-bootstrap/modal';
import {SearchQueryTypes, type TextSearch,} from '../../../../common/entities/SearchQueryDTO';
import {UserRoles} from '../../../../common/entities/UserDTO';
import {AuthenticationService} from '../../model/network/authentication.service';
import {PiTitleService} from '../../model/pi-title.service';
import {FrameComponent} from '../frame/frame.component';
import {AlbumComponent} from './album/album.component';
import {NgIconComponent} from '@ng-icons/core';
import {FormsModule} from '@angular/forms';
import {GallerySearchQueryBuilderComponent} from '../gallery/search/query-builder/query-bulder.gallery.component';
import {SavedSearchPopupComponent} from './saved-search-popup/saved-search-popup.component';
import {ShareService} from '../gallery/share.service';
import {NavigationService} from '../../model/navigation.service';
import {SearchQueryParserService} from '../gallery/search/search-query-parser.service';
import {EmptyStateComponent} from '../utils/empty-state/empty-state.component';
import {SpinnerComponent} from '../utils/spinner/spinner.component';

@Component({
  selector: 'app-albums',
  templateUrl: './albums.component.html',
  styleUrls: ['./albums.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    FrameComponent,
    AlbumComponent,
    NgIconComponent,
    FormsModule,
    GallerySearchQueryBuilderComponent,
    SavedSearchPopupComponent,
    EmptyStateComponent,
    SpinnerComponent
]
})
export class AlbumsComponent implements OnInit {
  readonly container = viewChild.required<ElementRef>('container');
  public readonly size = signal(0); // set by updateSize(), which ngOnInit() calls after the share check
  readonly loadError = signal(false);
  public savedSearch = {
    name: '',
    searchQuery: {type: SearchQueryTypes.any_text, value: ''} as TextSearch,
  };
  private modalRef: BsModalRef | null = null;

  constructor(
    public albumsService: AlbumsService,
    private modalService: BsModalService,
    public authenticationService: AuthenticationService,
    private piTitleService: PiTitleService,
    private shareService: ShareService,
    private authService: AuthenticationService,
    private navigation: NavigationService,
    private searchQueryParserService: SearchQueryParserService,
  ) {
    this.loadAlbums();
  }

  loadAlbums(): void {
    this.loadError.set(false);
    this.albumsService.getAlbums().catch(() => {
      this.loadError.set(true);
    });
  }

  get CanCreateAlbum(): boolean {
    return (this.authenticationService.user()?.role ?? 0) >= UserRoles.Admin;
  }

  get IsSearchQueryEmpty(): boolean {
    // checking .value only works for text queries, so rely on the stringified form instead
    return !this.searchQueryParserService.stringify(this.savedSearch.searchQuery);
  }

  async ngOnInit() {
    await this.shareService.wait();
    if (!this.authService.isAuthenticated()) {
      return this.navigation.toLogin();
    }
    this.piTitleService.setTitle($localize`Albums`);
    this.updateSize();
    return undefined;
  }

  public async openModal(template: TemplateRef<unknown>): Promise<void> {
    this.modalRef = this.modalService.show(template, {class: 'modal-lg'});
    document.body.style.paddingRight = '0px';
  }

  public hideModal(): void {
    this.modalRef?.hide();
    this.modalRef = null;
  }

  async saveSearch(): Promise<void> {
    await this.albumsService.addSavedSearch(
      this.savedSearch.name,
      this.savedSearch.searchQuery
    );
    this.hideModal();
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
    this.size.set(Math.max(1, Math.floor(width / columns) - 4));
  }
}

