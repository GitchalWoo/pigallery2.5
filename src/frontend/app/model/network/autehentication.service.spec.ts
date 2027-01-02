import {inject, TestBed} from '@angular/core/testing';
import {UserService} from './user.service';
import {UserDTO, UserRoles} from '../../../../common/entities/UserDTO';
import {Config} from '../../../../common/config/public/Config';
import {LoginCredential} from '../../../../common/entities/LoginCredential';
import {AuthenticationService} from './authentication.service';
import {NetworkService} from './network.service';
import {ErrorCodes, ErrorDTO} from '../../../../common/entities/Error';
import {VersionService} from '../version.service';
import {ShareService} from '../../ui/gallery/share.service';
import {NavigationService} from '../navigation.service';

class MockUserService {
  public logout(_accountId?: number): Promise<string> {
    return Promise.resolve('ok');
  }

  public login(_credential: LoginCredential): Promise<UserDTO> {
    return Promise.resolve({id: 1, name: 'testUserName', role: UserRoles.Admin});
  }

  public async getSessionUser(): Promise<UserDTO> {
    return null!;
  }
}

class MockNetworkService {
  handlers: ((error: ErrorDTO, stale: boolean) => boolean)[] = [];

  addGlobalErrorHandler(fn: (error: ErrorDTO, stale: boolean) => boolean): void {
    this.handlers.push(fn);
  }
}

class MockShareService {
  onNewUser(_user: any): void {
    // mock fn
  }

  isSharing(): boolean {
    return false;
  }

  wait(): Promise<void> {
    return Promise.resolve();
  }
}

class MockNavigationService {
  toError(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

describe('AuthenticationService', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        VersionService,
        {provide: NetworkService, useClass: MockNetworkService},
        {provide: UserService, useClass: MockUserService},
        {provide: ShareService, useClass: MockShareService},
        {provide: NavigationService, useClass: MockNavigationService},
        AuthenticationService,
      ],
    });
  });

  it('should call UserDTO service login', inject(
      [AuthenticationService, UserService],
      async (authService: AuthenticationService, userService: UserService) => {
        vi.spyOn(userService, 'login');

        expect(userService.login).not.toHaveBeenCalled();
        await authService.login(null!);
        expect(userService.login).toHaveBeenCalled();
      }
  ));

  it('should have NO Authenticated use', inject(
      [AuthenticationService],
      (authService: AuthenticationService) => {
        expect(authService.user()).toBe(null);
        expect(authService.isAuthenticated()).toBe(false);
      }
  ));

  it('should have Authenticated use', async () => {
    const authService = TestBed.inject(AuthenticationService);
    const changes: (UserDTO | null)[] = [];
    authService.userChanges.subscribe((user) => changes.push(user));
    await authService.login({} as any);
    expect(authService.user()).not.toBe(null);
    expect(changes.at(-1)).toBe(authService.user());
    expect(authService.isAuthenticated()).toBe(true);
  });
  // #1305: NOT_AUTHORISED answers 403 and the error interceptor logs out (keeping its loop guard), not this handler
  it('should leave the logout on NOT_AUTHORISED to the error interceptor', () => {
    const authService = TestBed.inject(AuthenticationService);
    const network = TestBed.inject(NetworkService) as unknown as MockNetworkService;
    const logout = vi.spyOn(authService, 'logout');
    expect(network.handlers.some(h => h({code: ErrorCodes.NOT_AUTHORISED} as ErrorDTO, false))).toBe(true);
    expect(logout).not.toHaveBeenCalled();
  });
  // S4b review: the login page's anonymous /user/me answers 401 after the user signed in
  it('keeps the signed-in user when a request of the earlier session answers NOT_AUTHENTICATED late', async () => {
    let answerSessionCheck!: (user: UserDTO) => void;
    const userService = TestBed.inject(UserService);
    vi.spyOn(userService, 'getSessionUser').mockReturnValue(new Promise(resolve => { answerSessionCheck = resolve; }));
    const authService = TestBed.inject(AuthenticationService);
    const network = TestBed.inject(NetworkService) as unknown as MockNetworkService;
    const sessionCheck = authService.getSessionUser();
    await authService.login({} as any);
    const signedIn = authService.user();
    expect(signedIn).not.toBe(null);

    // NetworkService hands the late 401 to the global handlers as stale, then resolves the request with nothing
    expect(network.handlers.some(h => h({code: ErrorCodes.NOT_AUTHENTICATED} as ErrorDTO, true))).toBe(true);
    answerSessionCheck(undefined as unknown as UserDTO);
    await sessionCheck;
    expect(authService.user()).toBe(signedIn);

    // a NOT_AUTHENTICATED of the current session still ends it
    network.handlers.some(h => h({code: ErrorCodes.NOT_AUTHENTICATED} as ErrorDTO, false));
    expect(authService.user()).toBe(null);
  });

  // #1306: the login page takes the user back to where the session ended, not to where they logged out
  it('should tell a logout of the user from an ended session', async () => {
    const authService = TestBed.inject(AuthenticationService);
    await authService.logout();
    expect(authService.loggedOutByUser).toBe(true);
    await authService.logout(ErrorCodes.NOT_AUTHENTICATED);
    expect(authService.loggedOutByUser).toBe(false);
    await authService.logout();
    // e.g. a 401 without an error code
    await authService.logout(undefined, true);
    expect(authService.loggedOutByUser).toBe(false);
    // an illegal move
    await authService.logout(ErrorCodes.NOT_AUTHORISED, false);
    expect(authService.loggedOutByUser).toBe(true);
    await authService.logout();
    await authService.login({} as any);
    expect(authService.loggedOutByUser).toBe(false);
  });

  it('restores the configured visitor after an optional account logs out', async () => {
    const original = Config.Users.authenticationRequired;
    const originalRole = Config.Users.unAuthenticatedUserRole;
    try {
      Config.Users.authenticationRequired = false;
      Config.Users.unAuthenticatedUserRole = UserRoles.Admin;
      const auth = TestBed.inject(AuthenticationService);
      const userService = TestBed.inject(UserService);
      expect(auth.isAuthenticated()).toBe(true);
      expect(auth.hasSession()).toBe(false);

      const account = await auth.login({} as LoginCredential);
      expect(auth.user()).toEqual(account);
      expect(auth.hasSession()).toBe(true);
      const visitor = {name: 'Admin', role: UserRoles.Admin, projectionKey: 'public'} as UserDTO;
      vi.spyOn(userService, 'getSessionUser').mockResolvedValue(visitor);
      const logout = vi.spyOn(userService, 'logout');
      await Promise.all([auth.logout(), auth.logout()]);

      expect(logout).toHaveBeenCalledOnce();
      expect(auth.user()).toEqual(visitor);
      expect(auth.hasSession()).toBe(false);
      expect(auth.isAuthenticated()).toBe(true);
    } finally {
      Config.Users.authenticationRequired = original;
      Config.Users.unAuthenticatedUserRole = originalRole;
    }
  });

  // a 403 (e.g. the origin check behind a misconfigured reverse proxy) is taken by a global error handler,
  // so the request resolves without a user: no session started
  it('rejects a login that returned no user and keeps the current user', async () => {
    const original = Config.Users.authenticationRequired;
    try {
      Config.Users.authenticationRequired = false;
      const auth = TestBed.inject(AuthenticationService);
      const userService = TestBed.inject(UserService) as unknown as MockUserService & {shareLogin: (p: string) => Promise<UserDTO>};
      // the startup session check (no page user here) sets the visitor again
      await auth.getSessionUser();
      const visitor = auth.user();
      vi.spyOn(userService, 'login').mockResolvedValue(undefined!);
      userService.shareLogin = vi.fn().mockResolvedValue(undefined);

      await expect(auth.login({} as LoginCredential)).rejects.toMatchObject({code: ErrorCodes.NOT_AUTHORISED});
      await expect(auth.shareLogin('secret')).rejects.toMatchObject({code: ErrorCodes.NOT_AUTHORISED});
      expect(auth.user()).toBe(visitor);
      expect(auth.hasSession()).toBe(false);
    } finally {
      Config.Users.authenticationRequired = original;
    }
  });

  it('uses the verified page identity without requesting it again', () => {
    const pageUser = {id: 1, name: 'server-user', role: UserRoles.Admin};
    vi.stubGlobal('ServerInject', {user: pageUser});
    try {
      const request = vi.spyOn(TestBed.inject(UserService), 'getSessionUser');
      const auth = TestBed.inject(AuthenticationService);
      expect(auth.user()).toBe(pageUser);
      expect(request).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  describe('Cloudflare Access external logout behavior', () => {
    let originalRedirect: boolean;

    beforeEach(() => {
      originalRedirect = Config.Users.cloudflareAccess.logoutRedirect;
      Config.Users.cloudflareAccess.logoutRedirect = true;
    });

    afterEach(() => {
      Config.Users.cloudflareAccess.logoutRedirect = originalRedirect;
      vi.unstubAllGlobals();
    });

    it('redirects to /cdn-cgi/access/logout only on confirmed explicit user logout with originating accountId', async () => {
      vi.stubGlobal('ServerInject', {user: {id: 42, name: 'cf-user', role: UserRoles.Admin, externalAuth: true}});
      const auth = TestBed.inject(AuthenticationService);
      const userService = TestBed.inject(UserService);
      const apiLogout = vi.spyOn(userService, 'logout');
      const navigate = vi.spyOn(auth as unknown as { navigateExternal: (url: string) => void }, 'navigateExternal').mockImplementation(() => undefined);
      const reload = vi.spyOn(auth as unknown as { reloadWindow: () => void }, 'reloadWindow').mockImplementation(() => undefined);

      expect(auth.isExternalAuth()).toBe(true);
      await auth.logout();

      expect(apiLogout).toHaveBeenCalledWith(42);
      expect(navigate).toHaveBeenCalledWith('/cdn-cgi/access/logout');
      expect(reload).not.toHaveBeenCalled();
      expect(auth.user()).toBe(null);
    });

    it('keeps user state, emits externalLogoutFailed, and does not redirect when backend logout is rejected or fails', async () => {
      vi.stubGlobal('ServerInject', {user: {id: 42, name: 'cf-user', role: UserRoles.Admin, externalAuth: true}});
      const auth = TestBed.inject(AuthenticationService);
      const userService = TestBed.inject(UserService);
      let failedCount = 0;
      auth.externalLogoutFailed.subscribe(() => { failedCount++; });
      // NetworkService resolves globally handled 401/403 responses to undefined.
      const apiLogout = vi.spyOn(userService, 'logout').mockResolvedValue(undefined as unknown as string);
      const navigate = vi.spyOn(auth as unknown as { navigateExternal: (url: string) => void }, 'navigateExternal').mockImplementation(() => undefined);

      await auth.logout();

      expect(apiLogout).toHaveBeenCalledWith(42);
      expect(navigate).not.toHaveBeenCalled();
      expect(auth.user()).toEqual({id: 42, name: 'cf-user', role: UserRoles.Admin, externalAuth: true});
      expect(auth.loggedOutByUser).toBe(false);
      expect(failedCount).toBe(1);

      // Network/500 rejection also triggers failure warning without clearing state or redirecting
      apiLogout.mockRejectedValueOnce(new Error('Network error'));
      await auth.logout();
      expect(navigate).not.toHaveBeenCalled();
      expect(auth.user()).toEqual({id: 42, name: 'cf-user', role: UserRoles.Admin, externalAuth: true});
      expect(failedCount).toBe(2);
    });

    it('does not redirect to /cdn-cgi/access/logout when logoutRedirect is disabled or on LAN sessions', async () => {
      Config.Users.cloudflareAccess.logoutRedirect = false;
      vi.stubGlobal('ServerInject', {user: {id: 1, name: 'cf-user', role: UserRoles.Admin, externalAuth: true}});
      const auth = TestBed.inject(AuthenticationService);
      const navigate = vi.spyOn(auth as unknown as { navigateExternal: (url: string) => void }, 'navigateExternal').mockImplementation(() => undefined);

      await auth.logout();
      expect(navigate).not.toHaveBeenCalled();

      // Normal LAN login session never triggers external redirect even if logoutRedirect is true
      Config.Users.cloudflareAccess.logoutRedirect = true;
      await auth.login({} as LoginCredential);
      expect(auth.isExternalAuth()).toBe(false);
      await auth.logout();
      expect(navigate).not.toHaveBeenCalled();
    });

    it('never calls POST /user/logout or redirects to Cloudflare on automatic 401 external session end, and reloads cleanly', async () => {
      vi.stubGlobal('ServerInject', {user: {id: 1, name: 'cf-user', role: UserRoles.Admin, externalAuth: true}});
      const auth = TestBed.inject(AuthenticationService);
      const userService = TestBed.inject(UserService);
      const apiLogout = vi.spyOn(userService, 'logout');
      const navigate = vi.spyOn(auth as unknown as { navigateExternal: (url: string) => void }, 'navigateExternal').mockImplementation(() => undefined);
      const reload = vi.spyOn(auth as unknown as { reloadWindow: () => void }, 'reloadWindow').mockImplementation(() => undefined);

      await auth.logout(ErrorCodes.NOT_AUTHENTICATED, true);
      expect(apiLogout).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
      expect(reload).toHaveBeenCalledOnce();
      expect(auth.user()).toBe(null);
    });

    it('never calls POST /user/logout, redirects, or reloads on automatic 403 NOT_AUTHORISED logout', async () => {
      vi.stubGlobal('ServerInject', {user: {id: 1, name: 'cf-user', role: UserRoles.Admin, externalAuth: true}});
      const auth = TestBed.inject(AuthenticationService);
      const userService = TestBed.inject(UserService);
      const apiLogout = vi.spyOn(userService, 'logout');
      const navigate = vi.spyOn(auth as unknown as { navigateExternal: (url: string) => void }, 'navigateExternal').mockImplementation(() => undefined);
      const reload = vi.spyOn(auth as unknown as { reloadWindow: () => void }, 'reloadWindow').mockImplementation(() => undefined);

      await auth.logout(ErrorCodes.NOT_AUTHORISED, false);
      expect(apiLogout).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
      expect(auth.user()).toBe(null);
    });
  });
});
