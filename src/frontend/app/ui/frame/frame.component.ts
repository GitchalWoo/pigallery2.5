import {Component, ElementRef, HostListener, input, viewChild, ViewEncapsulation, ChangeDetectionStrategy} from '@angular/core';
import {Router, RouterLink} from '@angular/router';
import {AuthenticationService} from '../../model/network/authentication.service';
import {UserRoles} from '../../../../common/entities/UserDTO';
import {Config} from '../../../../common/config/public/Config';
import {NotificationService} from '../../model/notification.service';
import {QueryService} from '../../model/query.service';
import {NavigationLinkTypes, ScrollUpModes, ThemeModes} from '../../../../common/config/public/ClientConfig';
import {type SearchQueryDTO} from '../../../../common/entities/SearchQueryDTO';
import {Utils} from '../../../../common/Utils';
import {PageHelper} from '../../model/page.helper';
import {BsDropdownDirective, BsDropdownMenuDirective, BsDropdownToggleDirective} from 'ngx-bootstrap/dropdown';
import {LanguageComponent} from '../language/language.component';
import {ThemeService} from '../../model/theme.service';
import {DeviceService} from '../../model/device.service';
import {LoadingBarService} from '../../model/loading-bar.service';
import {IconComponent} from '../../icon.component';

import {GallerySearchComponent} from '../gallery/search/search.gallery.component';
import {GalleryShareComponent} from '../gallery/share/share.gallery.component';
import {NgIconComponent} from '@ng-icons/core';
import {FormsModule} from '@angular/forms';
import {GalleryService} from '../gallery/gallery.service';
import {UploaderService} from '../gallery/uploader/uploader.service';
import {SearchQueryUtils} from '../../../../common/SearchQueryUtils';
import {TopLoadingBarComponent} from '../top-loading-bar/top-loading-bar.component';
import {NavigationService} from '../../model/navigation.service';

@Component({
  selector: 'app-frame',
  templateUrl: './frame.component.html',
  styleUrls: ['./frame.component.css'],
  encapsulation: ViewEncapsulation.Emulated,
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    RouterLink,
    IconComponent,
    GallerySearchComponent,
    GalleryShareComponent,
    NgIconComponent,
    LanguageComponent,
    BsDropdownDirective,
    BsDropdownToggleDirective,
    BsDropdownMenuDirective,
    FormsModule,
    TopLoadingBarComponent
],
})
export class FrameComponent {
  readonly showSearch = input(false);
  readonly showShare = input(false);
  public readonly user;
  public readonly authenticationRequired = Config.Users.authenticationRequired;
  public readonly title = Config.Server.applicationTitle;
  public readonly navbarLinks = Config.Gallery.NavBar.links;
  public readonly NavigationLinkTypes = NavigationLinkTypes;
  public readonly stringify = JSON.stringify;
  public readonly themesEnabled = Config.Gallery.Themes.enabled;
  public readonly svgIcon = Config.Server.svgIcon;
  toolsOpen = false;
  public shouldHideNavbar = false;
  public navbarKeepTop = true;
  public animateNavbar = false;
  public fixNavbarOnTop = false;
  readonly navContainer = viewChild.required<ElementRef<HTMLElement>>('navContainer');
  readonly dropdown = viewChild.required<BsDropdownDirective>('dropdown');
  private readonly menuToggle = viewChild.required<ElementRef<HTMLButtonElement>>('menuToggle');
  private readonly languageSelector = viewChild.required<LanguageComponent>('languageSelector');
  ThemeModes = ThemeModes;
  public readonly enableScrollUpButton: boolean;
  /* sticky top navbar */
  private lastScroll = {
    any: 0,
    up: 0,
    down: 0
  };

  constructor(
    private authService: AuthenticationService,
    public notificationService: NotificationService,
    public queryService: QueryService,
    private router: Router,
    private navigation: NavigationService,
    public themeService: ThemeService,
    private deviceService: DeviceService,
    public loadingBarService: LoadingBarService,
    public galleryService: GalleryService,
    public uploadService: UploaderService
  ) {
    this.enableScrollUpButton = Config.Gallery.NavBar.showScrollUpButton === ScrollUpModes.always || (Config.Gallery.NavBar.showScrollUpButton === ScrollUpModes.mobileOnly && !this.deviceService.isDesktop());
    this.user = this.authService.user;
  }

  private hasRole(role: UserRoles): boolean {
    return (this.user()?.role ?? -1) >= role;
  }

  isAdmin(): boolean {
    return this.hasRole(UserRoles.Admin);
  }

  isFacesAvailable(): boolean {
    return (
      Config.Faces.enabled &&
      this.hasRole(Config.Faces.readAccessMinRole)
    );
  }


  isGalleryAvailable(): boolean {
    return (
      this.hasRole(UserRoles.User)
    );
  }


  isCustomLinksAvailable(): boolean {
    return (
      this.hasRole(UserRoles.User)
    );
  }

  isLinkActive(url: string | undefined): boolean {
    return !!url && this.router.url.startsWith(url);
  }

  isSearchActive(searchQuery: SearchQueryDTO): boolean {
    if (!this.router.url.startsWith('/search')) {
      return false;
    }
    try {
      const rawUrl = this.router.url.substring('/search/'.length);
      const sq = JSON.parse(decodeURIComponent(rawUrl)) as SearchQueryDTO;
      return sq.type == searchQuery.type && Utils.equalsFilter(sq, searchQuery);
    } catch {
      // ignored
    }
    return false;
  }

  get hasSession(): boolean {
    return this.authService.hasSession();
  }

  get hasAccount(): boolean {
    return typeof this.user()?.id === 'number';
  }

  get isCloudflareLogout(): boolean {
    return this.user()?.externalAuth === true && Config.Users.cloudflareAccess?.logoutRedirect === true;
  }

  readonly cloudflareLogoutTitle = $localize`Signs you out of PiGallery and Cloudflare Access across all applications in this organization.`;

  login(): void {
    this.navigation.toLogin(this.router.url).catch(console.error);
  }

  logout(): void {
    this.authService.logout().catch(console.error);
  }

  isAlbumsAvailable(): boolean {
    return Config.Album.enabled &&
      this.hasRole(Config.Album.readAccessMinRole);
  }

  isTimelineAvailable(): boolean {
    return Config.Timeline.enabled &&
      !this.user()?.usedSharingKey &&
      this.hasRole(Config.Timeline.readAccessMinRole);
  }


  @HostListener('window:scroll')
  onScroll(): void {
    const scrollPosition = PageHelper.ScrollY;
    const up = this.lastScroll.any > scrollPosition;
    const down = this.lastScroll.any < scrollPosition;
    const upDelay = up && this.lastScroll.down > scrollPosition + window.innerHeight * Config.Gallery.NavBar.NavbarShowDelay;
    const downDelay = down && this.lastScroll.up < scrollPosition - window.innerHeight * Config.Gallery.NavBar.NavbarHideDelay;
    // We are the top where the navbar by default lives
    if (this.navContainer().nativeElement.offsetHeight > scrollPosition) {
      // do not force move navbar up when we are scrolling up from bottom
      if (this.shouldHideNavbar != false || scrollPosition <= 0) {
        this.navbarKeepTop = true;
      }
      if (down) { // scroll down
        this.shouldHideNavbar = true;
      }

    } else {
      // enable navigation once we left the top part to prevent hide extra animation
      this.animateNavbar = !(this.navbarKeepTop && down);
      this.navbarKeepTop = false;

      if (downDelay) { // scroll down
        this.dropdown().hide();
        this.languageSelector().dropdown().hide();
      }
    }

    if (upDelay) { //scroll up
      this.shouldHideNavbar = false;
    } else if (downDelay) { // scroll down
      this.shouldHideNavbar = true;
    }

    if (up) { //scroll up
      this.lastScroll.up = scrollPosition;
    } else if (down) { // scroll down
      this.lastScroll.down = scrollPosition;
    }

    this.lastScroll.any = scrollPosition;
  }

  scrollUp(): void {
    PageHelper.ScrollY = 0;
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (this.dropdown().isOpen && !this.isMenuEvent(event)) {
      this.dropdown().hide();
    }
  }

  @HostListener('document:keydown.escape', ['$event'])
  onMenuEscape(event: Event): void {
    if (this.dropdown().isOpen && this.isMenuEvent(event)) {
      this.dropdown().hide();
      this.menuToggle().nativeElement.focus();
    }
  }

  private isMenuEvent(event: Event): boolean {
    // The dropdown renders in the body, and a control may rerender during the click.
    return event.composedPath().some(element => element instanceof Element &&
      element.matches('#button-frame-menu, #dropdown-frame-menu'));
  }

  getSearchParams(q: SearchQueryDTO): string {
    return SearchQueryUtils.urlify(q);
  }

}

