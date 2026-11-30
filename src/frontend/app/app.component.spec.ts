import {fakeUser} from '../testing/fake-user';
import {AppComponent} from './app.component';
import {UserDTO, UserRoles} from '../../common/entities/UserDTO';
import {Config} from '../../common/config/public/Config';

// #1306: the login page knows where to go back to
describe('AppComponent', () => {
  const setUp = async (options: { navigated?: boolean, loginPage?: boolean, sessionEndedNotice?: boolean } = {}) => {
    const user = fakeUser({id: 1, name: 'u', role: UserRoles.Admin});
    const authenticationService = {
      user: user.signal,
      userChanges: user.changes,
      hasSession: () => !!user.value?.id,
      loggedOutByUser: false
    };
    const navigation = {
      isErrorPage: () => false,
      isLoginPage: vi.fn(() => options.loginPage ?? false),
      hasNavigated: () => options.navigated ?? true,
      url: () => '/gallery/deep/folder?p=1',
      toLogin: vi.fn().mockResolvedValue(true),
      toAfterLogin: vi.fn().mockResolvedValue(true),
      toVisitorView: vi.fn(),
      takeSessionEndedNotice: vi.fn(() => options.sessionEndedNotice ?? false),
    };
    const notification = {warning: vi.fn()};
    const shareService = {wait: () => Promise.resolve(), isSharing: () => false};
    const themeService = {init: vi.fn()};
    const component = new AppComponent(authenticationService as any, shareService as any, navigation as any,
      {setTitle: vi.fn()} as any, notification as any, themeService as any);
    await component.ngOnInit();
    return {component, user, authenticationService, navigation, themeService, notification};
  };

  it('leaves the theme setup to the theme service, so its mode listener is not added twice', async () => {
    const {themeService} = await setUp();
    expect(themeService.init).not.toHaveBeenCalled();
  });

  it('opens the page the login was opened for once logged in', async () => {
    const {navigation} = await setUp({loginPage: true});
    expect(navigation.toAfterLogin).toHaveBeenCalled();
  });

  it('takes the user back to the page where the session ended', async () => {
    const {user, navigation, component} = await setUp();
    user.next(null!);
    expect(navigation.toLogin).toHaveBeenCalledWith('/gallery/deep/folder?p=1');
    component.ngOnDestroy();
  });

  it('does not take the user back after they logged out', async () => {
    const {user, navigation, authenticationService, component} = await setUp();
    authenticationService.loggedOutByUser = true;
    user.next(null!);
    expect(navigation.toLogin).toHaveBeenCalledWith(undefined);
    component.ngOnDestroy();
  });

  it('leaves the first page to the guards (they keep the url that was opened)', async () => {
    const {user, navigation, component} = await setUp({navigated: false});
    user.next(null!);
    expect(navigation.toLogin).not.toHaveBeenCalled();
    component.ngOnDestroy();
  });

  it('opens a clean visitor view once when the optional account session ends', async () => {
    const original = Config.Users.authenticationRequired;
    try {
      Config.Users.authenticationRequired = false;
      const {user, navigation, component} = await setUp();
      const visitor = {name: 'Guest', role: UserRoles.Guest} as UserDTO;
      user.next(visitor);
      user.next(visitor);
      expect(navigation.toVisitorView).toHaveBeenCalledExactlyOnceWith(true);
      expect(navigation.toLogin).not.toHaveBeenCalled();
      component.ngOnDestroy();
    } finally {
      Config.Users.authenticationRequired = original;
    }
  });

  it('opens the visitor view without a notice after an explicit logout', async () => {
    const original = Config.Users.authenticationRequired;
    try {
      Config.Users.authenticationRequired = false;
      const {user, navigation, authenticationService, component} = await setUp();
      authenticationService.loggedOutByUser = true;
      user.next({name: 'Guest', role: UserRoles.Guest} as UserDTO);
      expect(navigation.toVisitorView).toHaveBeenCalledExactlyOnceWith(false);
      component.ngOnDestroy();
    } finally {
      Config.Users.authenticationRequired = original;
    }
  });

  it('tells the user after the reload that their session ended', async () => {
    const {notification, component} = await setUp({sessionEndedNotice: true});
    expect(notification.warning).toHaveBeenCalledOnce();
    component.ngOnDestroy();
    const quiet = await setUp();
    expect(quiet.notification.warning).not.toHaveBeenCalled();
    quiet.component.ngOnDestroy();
  });
});
