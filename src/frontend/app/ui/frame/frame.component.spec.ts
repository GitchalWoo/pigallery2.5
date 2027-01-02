import {CUSTOM_ELEMENTS_SCHEMA, type EnvironmentProviders, signal, type WritableSignal} from '@angular/core';
import {provideZonelessTesting, rendered} from '../../../testing/zoneless';
import {TestBed} from '@angular/core/testing';
import {provideRouter} from '@angular/router';
import {NgIconComponent} from '@ng-icons/core';
import {UserRoles} from '../../../../common/entities/UserDTO';
import {AuthenticationService} from '../../model/network/authentication.service';
import {NotificationService} from '../../model/notification.service';
import {QueryService} from '../../model/query.service';
import {ThemeService} from '../../model/theme.service';
import {GalleryService} from '../gallery/gallery.service';
import {GallerySearchComponent} from '../gallery/search/search.gallery.component';
import {GalleryShareComponent} from '../gallery/share/share.gallery.component';
import {UploaderService} from '../gallery/uploader/uploader.service';
import {LanguageComponent} from '../language/language.component';
import {FrameComponent} from './frame.component';
import {Config} from '../../../../common/config/public/Config';
import {ThemeModes} from '../../../../common/config/public/ClientConfig';
import {NavigationService} from '../../model/navigation.service';

describe('FrameComponent navbar', () => {
  function render(session = signal<{id: number | undefined; role: UserRoles; name?: string}>({id: 1, role: UserRoles.Admin}),
                  navigation = {toLogin: vi.fn().mockResolvedValue(true)},
                  {notifications = signal(0), extraProviders = []}: {notifications?: WritableSignal<number>, extraProviders?: EnvironmentProviders[]} = {}) {
    TestBed.configureTestingModule({
      providers: [
        ...extraProviders,
        provideRouter([]),
        {provide: AuthenticationService, useValue: {user: session, hasSession: () => !!session().id}},
        {provide: NavigationService, useValue: navigation},
        {provide: NotificationService, useValue: {numberOfNotifications: notifications}},
        {provide: QueryService, useValue: {getParams: () => ({})}},
        {provide: ThemeService, useValue: {toggleMode: vi.fn(), mode: signal(ThemeModes.light)}},
        {provide: GalleryService, useValue: {autoPollInterval: 0}},
        {provide: UploaderService, useValue: {canUpload: () => false}},
      ],
    }).overrideComponent(FrameComponent, {
      remove: {imports: [GallerySearchComponent, GalleryShareComponent, LanguageComponent, NgIconComponent]},
      add: {schemas: [CUSTOM_ELEMENTS_SCHEMA]},
    });
    const fixture = TestBed.createComponent(FrameComponent);
    fixture.componentRef.setInput('showSearch', true);
    fixture.detectChanges();
    return fixture;
  }

  it('shows a login action for a visitor and logout for an account with the same role', async () => {
    const original = Config.Users.authenticationRequired;
    try {
      Config.Users.authenticationRequired = false;
      const session = signal<{id: number | undefined; role: UserRoles}>({id: undefined, role: UserRoles.Admin});
      const navigation = {toLogin: vi.fn().mockResolvedValue(true)};
      const fixture = render(session, navigation);
      const toggle = fixture.nativeElement.querySelector('#button-frame-menu') as HTMLButtonElement;
      toggle.click();
      await fixture.whenStable();
      fixture.detectChanges();
      const menu = document.querySelector('#dropdown-frame-menu');
      const loginButton = Array.from(menu!.querySelectorAll('button')).find(button => button.textContent.trim() === 'Log in');
      expect(menu!.textContent).not.toContain('Logout');
      expect(loginButton).toBeTruthy();
      loginButton!.click();
      expect(navigation.toLogin).toHaveBeenCalledWith('/');

      session.set({id: 1, role: UserRoles.Admin});
      fixture.detectChanges();
      expect(menu!.textContent).not.toContain('Log in');
      expect(menu!.textContent).toContain('Logout');
    } finally {
      Config.Users.authenticationRequired = original;
    }
  });
  it('leaves navbar search visible to assistive technology', () => {
    const navbar = (render().nativeElement as HTMLElement).querySelector<HTMLElement>('#navbarCollapse');
    expect(navbar!.getAttribute('aria-hidden')).toBeNull();
    expect(navbar!.style.display).not.toBe('none');
    expect(navbar!.querySelector('app-gallery-search')).toBeTruthy();
  });

  it('keeps menu controls open and dismisses on outside click or Escape', async () => {
    const fixture = render();
    const toggle = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('#button-frame-menu');
    const open = async () => {
      toggle!.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
      await fixture.whenStable();
      return document.querySelector<HTMLElement>('#dropdown-frame-menu');
    };
    const menu = await open();
    expect(menu).toBeTruthy();
    const tools = menu!.querySelector<HTMLButtonElement>('button[aria-controls="dropdown-frame-tools"]');
    tools!.click();
    fixture.detectChanges();
    const toolsMenu = menu!.querySelector<HTMLElement>('#dropdown-frame-tools');
    expect(toolsMenu!.classList.contains('show')).toBe(true);
    toolsMenu!.click();
    expect(fixture.componentInstance.dropdown().isOpen).toBe(true);

    document.body.click();
    expect(fixture.componentInstance.dropdown().isOpen).toBe(false);

    const reopened = await open();
    expect(reopened!.querySelector('#dropdown-frame-tools')!.classList.contains('show')).toBe(false);
    reopened!.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    expect(fixture.componentInstance.dropdown().isOpen).toBe(false);
    expect(document.activeElement).toBe(toggle);
  });

  // S4a: the user and the notification count come from services, not from an event of this view
  it('follows the signed-in user and the notification count without Zone.js', async () => {
    const original = Config.Users.authenticationRequired;
    try {
      Config.Users.authenticationRequired = true;
      const session = signal<{id: number | undefined; role: UserRoles; name?: string}>({id: 1, role: UserRoles.Admin, name: 'first'});
      const notifications = signal(0);
      const fixture = render(session, undefined, {notifications, extraProviders: [provideZonelessTesting()]});
      let element = await rendered(fixture);
      expect(element.textContent).toContain('first');
      expect(element.querySelector('.navbar-badge')).toBeNull();

      session.set({id: 2, role: UserRoles.Admin, name: 'second'});
      notifications.set(3);
      element = await rendered(fixture);
      expect(element.textContent).toContain('second');
      expect(element.querySelector('.navbar-badge')!.textContent).toContain('3');
    } finally {
      Config.Users.authenticationRequired = original;
    }
  });

  it('labels the logout button for Cloudflare Access only when signed in externally with redirect enabled', async () => {
    const originalRedirect = Config.Users.cloudflareAccess.logoutRedirect;
    try {
      Config.Users.cloudflareAccess.logoutRedirect = true;
      const session = signal<{id: number | undefined; role: UserRoles; externalAuth?: boolean}>({
        id: 1,
        role: UserRoles.Admin,
        externalAuth: true,
      });
      const fixture = render(session);
      const toggle = fixture.nativeElement.querySelector('#button-frame-menu') as HTMLButtonElement;
      toggle.click();
      await fixture.whenStable();
      fixture.detectChanges();

      const menu = document.querySelector('#dropdown-frame-menu');
      const cfButton = Array.from(menu!.querySelectorAll('button')).find(
        b => b.textContent.includes('Sign out of Cloudflare Access')
      );
      expect(cfButton).toBeTruthy();
      expect(cfButton!.getAttribute('title')).toContain('Cloudflare Access');

      session.set({id: 1, role: UserRoles.Admin, externalAuth: false});
      fixture.detectChanges();
      expect(menu!.textContent).not.toContain('Sign out of Cloudflare Access');
      const lanButton = Array.from(menu!.querySelectorAll('button')).find(b => b.textContent.trim() === 'Logout');
      expect(lanButton).toBeTruthy();
      expect(lanButton!.getAttribute('title')).toBeNull();
    } finally {
      Config.Users.cloudflareAccess.logoutRedirect = originalRedirect;
    }
  });
});
