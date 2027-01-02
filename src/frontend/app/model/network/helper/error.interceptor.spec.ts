import {HttpClient, HttpErrorResponse, type HttpHandlerFn, HttpRequest, provideHttpClient, withInterceptors} from '@angular/common/http';
import {provideHttpClientTesting, HttpTestingController} from '@angular/common/http/testing';
import {Injector, runInInjectionContext, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {firstValueFrom, Subject, throwError} from 'rxjs';
import {errorInterceptor, SessionErrorHandler} from './error.interceptor';
import {accountInterceptor} from './account.interceptor';
import {AuthenticationService} from '../authentication.service';
import {NavigationService} from '../../navigation.service';
import {ShareService} from '../../../ui/gallery/share.service';
import {ToastService} from '../../../ui/toast/toast.service';
import {NetworkService} from '../network.service';
import {UserService} from '../user.service';
import {LoadingBarService} from '../../loading-bar.service';
import {VersionService} from '../../version.service';
import {Config} from '../../../../../common/config/public/Config';
import {CustomHeaders} from '../../../../../common/CustomHeaders';
import {UserRoles} from '../../../../../common/entities/UserDTO';
import {ErrorCodes} from '../../../../../common/entities/Error';
import {SessionEpoch} from '../session-epoch';

describe('errorInterceptor', () => {
  const setUp = (authenticated: boolean) => {
    const authenticationService = {hasSession: () => authenticated, logout: vi.fn().mockResolvedValue(undefined)};
    const navigationService = {toError: vi.fn(), toShareProblem: vi.fn().mockResolvedValue(true)};
    const shareService = {
      isSharing: vi.fn().mockReturnValue(false),
      getSharingKey: vi.fn().mockReturnValue('key'),
      reloadPublicSharing: vi.fn().mockResolvedValue(null),
      sharingIsValid: signal<boolean | null>(false)
    };
    // like ToastService: finds a shown toast by its text
    const shown: string[] = [];
    const toasts = {
      open: vi.fn((options: {text: string}) => shown.push(options.text)),
      isShown: vi.fn((text: string) => shown.includes(text))
    };
    const handler = new SessionErrorHandler(authenticationService as any, navigationService as any, shareService as any, toasts as any);
    const sessionEpoch = new SessionEpoch();
    const injector = Injector.create({providers: [
      {provide: SessionErrorHandler, useValue: handler},
      {provide: SessionEpoch, useValue: sessionEpoch},
    ]});
    const fail = async (url: string, error: HttpErrorResponse) => {
      const next: HttpHandlerFn = () => throwError(() => error);
      await firstValueFrom(runInInjectionContext(injector, () => errorInterceptor(new HttpRequest('GET', url), next)))
        .catch((): void => undefined);
    };
    // the error answers after the session changed (e.g. the request was sent before the login)
    const failAfterSessionChange = async (url: string, error: HttpErrorResponse) => {
      const response = new Subject<never>();
      const done = firstValueFrom(runInInjectionContext(injector, () =>
        errorInterceptor(new HttpRequest('GET', url), () => response))).catch((): void => undefined);
      sessionEpoch.next();
      response.error(error);
      await done;
    };
    return {authenticationService, navigationService, shareService, toasts, fail, failAfterSessionChange};
  };
  const unauthorized = (code?: ErrorCodes) =>
    new HttpErrorResponse({status: 401, error: code === undefined ? null : {error: {code, message: 'Not authenticated'}}});
  const forbidden = (code: ErrorCodes) =>
    new HttpErrorResponse({status: 403, error: {error: {code, message: 'Forbidden'}}});

  it('passes the error code of a 401 to the logout', async () => {
    const {authenticationService, fail} = setUp(true);
    await fail('/api/gallery/content/', unauthorized(ErrorCodes.NOT_AUTHENTICATED_SHARING));
    expect(authenticationService.logout).toHaveBeenCalledWith(ErrorCodes.NOT_AUTHENTICATED_SHARING, true);
  });

  it('logs out on a 401 without a body', async () => {
    const {authenticationService, fail} = setUp(true);
    await fail('/api/gallery/content/', unauthorized());
    expect(authenticationService.logout).toHaveBeenCalledWith(undefined, true);
  });

  it('keeps the logout loop guard', async () => {
    const {authenticationService, fail} = setUp(true);
    for (const url of ['/api/user/me', '/api/user/login', '/api/user/logout', '/api/share/key/publicInfo']) {
      await fail(url, unauthorized(ErrorCodes.NOT_AUTHENTICATED));
    }
    expect(authenticationService.logout).not.toHaveBeenCalled();
    const notLoggedIn = setUp(false);
    await notLoggedIn.fail('/api/gallery/content/', unauthorized(ErrorCodes.NOT_AUTHENTICATED));
    await notLoggedIn.fail('/api/admin/settings', forbidden(ErrorCodes.NOT_AUTHORISED));
    expect(notLoggedIn.authenticationService.logout).not.toHaveBeenCalled();
  });

  // S4b review: the anonymous login page's request answering 401 after the login must not end the new session
  it('does not log out on an error of a request sent before the session changed', async () => {
    const {authenticationService, toasts, failAfterSessionChange} = setUp(true);
    await failAfterSessionChange('/api/notifications', unauthorized(ErrorCodes.NOT_AUTHENTICATED));
    await failAfterSessionChange('/api/admin/settings', forbidden(ErrorCodes.NOT_AUTHORISED));
    expect(authenticationService.logout).not.toHaveBeenCalled();
    expect(toasts.open).not.toHaveBeenCalled();
  });

  it('checks an active share once when concurrent requests fail and shows the ended-link page', async () => {
    const {authenticationService, navigationService, shareService, fail} = setUp(true);
    shareService.isSharing.mockReturnValue(true);
    await Promise.all([fail('/api/gallery/content/?sk=key', unauthorized(ErrorCodes.NOT_AUTHENTICATED_SHARING)),
      fail('/api/search/query?sk=key', unauthorized(ErrorCodes.NOT_AUTHENTICATED_SHARING))]);
    expect(shareService.reloadPublicSharing).toHaveBeenCalledOnce();
    expect(navigationService.toShareProblem).toHaveBeenCalledWith(false);
    expect(authenticationService.logout).toHaveBeenCalledWith(ErrorCodes.NOT_AUTHENTICATED_SHARING);
  });

  it('keeps the valid share login flow and distinguishes a transient public-info failure', async () => {
    const valid = setUp(true);
    valid.shareService.isSharing.mockReturnValue(true);
    valid.shareService.reloadPublicSharing.mockResolvedValue({sharingKey: 'key'});
    await valid.fail('/api/gallery/content/?sk=key', unauthorized(ErrorCodes.NOT_AUTHENTICATED_SHARING));
    expect(valid.authenticationService.logout).toHaveBeenCalledOnce();
    expect(valid.navigationService.toShareProblem).not.toHaveBeenCalled();

    const retry = setUp(true);
    retry.shareService.isSharing.mockReturnValue(true);
    retry.shareService.sharingIsValid.set(null);
    await retry.fail('/api/gallery/content/?sk=key', unauthorized(ErrorCodes.NOT_AUTHENTICATED_SHARING));
    expect(retry.navigationService.toShareProblem).toHaveBeenCalledWith(true);
    expect(retry.authenticationService.logout).not.toHaveBeenCalled();
  });
  // #1305: NOT_AUTHORISED answers 403, so the 401 logout no longer covers it
  it('logs out on NOT_AUTHORISED (an illegal move or a failed CSRF check)', async () => {
    const {authenticationService, toasts, fail} = setUp(true);
    await fail('/api/admin/settings', forbidden(ErrorCodes.NOT_AUTHORISED));
    // not an ended session: the login must not take the user back to the page they may not open
    expect(authenticationService.logout).toHaveBeenCalledWith(ErrorCodes.NOT_AUTHORISED, false);
    // not an ended session
    expect(toasts.open).not.toHaveBeenCalled();
  });

  it('does not log out on other 403 errors', async () => {
    const {authenticationService, fail} = setUp(true);
    await fail('/api/upload/x', forbidden(ErrorCodes.PERMISSION_DENIED));
    expect(authenticationService.logout).not.toHaveBeenCalled();
  });

  it('keeps the logout loop guard on NOT_AUTHORISED too', async () => {
    const {authenticationService, fail} = setUp(true);
    for (const url of ['/api/user/me', '/api/user/login', '/api/share/login', '/api/user/logout', '/api/share/key/publicInfo']) {
      await fail(url, forbidden(ErrorCodes.NOT_AUTHORISED));
    }
    expect(authenticationService.logout).not.toHaveBeenCalled();
    const notLoggedIn = setUp(false);
    await notLoggedIn.fail('/api/admin/settings', forbidden(ErrorCodes.NOT_AUTHORISED));
    expect(notLoggedIn.authenticationService.logout).not.toHaveBeenCalled();
  });

  // a wrong password: the guest of a password protected sharing has to stay on its login page
  it('does not log out or tell about an ended session on a wrong password', async () => {
    const {authenticationService, toasts, fail} = setUp(true);
    await fail('/api/gallery/content/', unauthorized(ErrorCodes.CREDENTIAL_NOT_FOUND));
    expect(authenticationService.logout).not.toHaveBeenCalled();
    expect(toasts.open).not.toHaveBeenCalled();
  });

  // #1306: shown on the login page that the logout leads to
  it('tells once that the session has ended when several requests answer 401', async () => {
    const {authenticationService, toasts, fail} = setUp(true);
    await Promise.all([fail('/api/gallery/content/', unauthorized(ErrorCodes.NOT_AUTHENTICATED)),
      fail('/api/gallery/content/a.jpg/thumbnail', unauthorized(ErrorCodes.NOT_AUTHENTICATED))]);
    expect(toasts.open).toHaveBeenCalledOnce();
    // a warning that stays on the login page after the logout
    expect(toasts.open.mock.calls[0][0]).toEqual(expect.objectContaining({
      type: 'warning', text: 'Your session has ended. Please log in again.', keepOnLogout: true
    }));
    expect(authenticationService.logout).toHaveBeenCalledWith(ErrorCodes.NOT_AUTHENTICATED, true);
  });

  it('does not tell about an ended session when nobody is logged in or on the login requests', async () => {
    const notLoggedIn = setUp(false);
    await notLoggedIn.fail('/api/gallery/content/', unauthorized(ErrorCodes.NOT_AUTHENTICATED));
    expect(notLoggedIn.toasts.open).not.toHaveBeenCalled();
    const loggedIn = setUp(true);
    await loggedIn.fail('/api/user/me', unauthorized(ErrorCodes.NOT_AUTHENTICATED));
    expect(loggedIn.toasts.open).not.toHaveBeenCalled();
  });

  it('leaves an ended sharing to the share pages, without the session toast', async () => {
    const {toasts, shareService, fail} = setUp(true);
    shareService.isSharing.mockReturnValue(true);
    await fail('/api/gallery/content/?sk=key', unauthorized(ErrorCodes.NOT_AUTHENTICATED_SHARING));
    expect(toasts.open).not.toHaveBeenCalled();
  });

  it('runs after accountInterceptor, as main.ts orders them: the 401 of the named account logs it out', async () => {
    const logout = vi.fn().mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([accountInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        {provide: AuthenticationService, useValue: {user: signal({id: 7, name: 'admin', role: UserRoles.Admin}), hasSession: () => true, logout}},
        {provide: NavigationService, useValue: {toError: vi.fn()}},
        {provide: ShareService, useValue: {isSharing: () => false}},
        {provide: ToastService, useValue: {open: vi.fn(), isShown: () => false}},
      ]
    });
    const request = firstValueFrom(TestBed.inject(HttpClient).get(Config.Server.getApiUrl('/gallery/content/')))
      .catch((e: unknown) => e);
    const sent = TestBed.inject(HttpTestingController).expectOne(Config.Server.getApiUrl('/gallery/content/'));
    expect(sent.request.headers.get(CustomHeaders.account)).toBe('7');
    sent.flush({error: {code: ErrorCodes.NOT_AUTHENTICATED, message: 'ended'}}, {status: 401, statusText: 'Unauthorized'});
    expect(await request).toEqual({code: ErrorCodes.NOT_AUTHENTICATED, message: 'ended'});
    expect(logout).toHaveBeenCalledExactlyOnceWith(ErrorCodes.NOT_AUTHENTICATED, true);
  });

  describe('Cloudflare Access real-stack logout regressions', () => {
    let originalRedirect: boolean;

    beforeEach(() => {
      originalRedirect = Config.Users.cloudflareAccess.logoutRedirect;
      Config.Users.cloudflareAccess.logoutRedirect = true;
    });

    afterEach(() => {
      Config.Users.cloudflareAccess.logoutRedirect = originalRedirect;
      vi.unstubAllGlobals();
    });

    const configureRealStack = (userId: number) => {
      vi.stubGlobal('ServerInject', {
        user: {id: userId, name: 'alice', role: UserRoles.Admin, externalAuth: true},
      });
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(withInterceptors([accountInterceptor, errorInterceptor])),
          provideHttpClientTesting(),
          NetworkService,
          UserService,
          AuthenticationService,
          VersionService,
          ToastService,
          {provide: LoadingBarService, useValue: {start: vi.fn(), complete: vi.fn()}},
          {provide: NavigationService, useValue: {toError: vi.fn()}},
          {provide: ShareService, useValue: {isSharing: () => false, onNewUser: vi.fn(), wait: () => Promise.resolve()}},
        ],
      });
      const auth = TestBed.inject(AuthenticationService);
      const toastService = TestBed.inject(ToastService);
      const httpMock = TestBed.inject(HttpTestingController);
      const network = TestBed.inject(NetworkService);
      const navigate = vi.spyOn(auth as unknown as { navigateExternal: (url: string) => void }, 'navigateExternal').mockImplementation(() => undefined);
      const reload = vi.spyOn(auth as unknown as { reloadWindow: () => void }, 'reloadWindow').mockImplementation(() => undefined);
      return {auth, toastService, httpMock, network, navigate, reload};
    };

    it('stale external tab receiving 401 reloads without posting /user/logout (cannot log out another account)', async () => {
      const {auth, httpMock, network, navigate, reload} = configureRealStack(7);
      const reqPromise = network.getJson('/gallery/content');
      const req = httpMock.expectOne(Config.Server.getApiUrl('/gallery/content'));
      expect(req.request.headers.get(CustomHeaders.account)).toBe('7');
      req.flush(
        {error: {code: ErrorCodes.NOT_AUTHENTICATED, message: 'Session ended'}},
        {status: 401, statusText: 'Unauthorized'}
      );
      await reqPromise;
      // Flush microtasks from errorInterceptor -> auth.logout
      await Promise.resolve();
      await Promise.resolve();

      httpMock.expectNone(Config.Server.getApiUrl('/user/logout'));
      httpMock.verify();
      expect(navigate).not.toHaveBeenCalled();
      expect(reload).toHaveBeenCalledOnce();
      expect(auth.user()).toBe(null);
    });

    for (const [status, code] of [
      [401, ErrorCodes.NOT_AUTHENTICATED],
      [403, ErrorCodes.NOT_AUTHORISED],
    ] as const) {
      it(`explicit external logout rejected with ${status} keeps user state, shows persistent warning, and does NOT redirect to Cloudflare`, async () => {
        const {auth, toastService, httpMock, navigate} = configureRealStack(7);
        const logoutPromise = auth.logout();
        const req = httpMock.expectOne(Config.Server.getApiUrl('/user/logout'));
        expect(req.request.method).toBe('POST');
        expect(req.request.headers.get(CustomHeaders.account)).toBe('7');
        req.flush(
          {error: {code, message: 'rejected'}},
          {status, statusText: 'Rejected'}
        );
        await logoutPromise;
        httpMock.verify();
        expect(navigate).not.toHaveBeenCalled();
        expect(auth.user()?.id).toBe(7);
        expect(toastService.toasts().length).toBe(1);
        expect(toastService.toasts()[0]).toEqual(expect.objectContaining({
          type: 'warning',
          keepOnLogout: true,
        }));
        expect(toastService.toasts()[0].timeout).toBeUndefined();
        expect(toastService.toasts()[0].text).toContain('Cloudflare Access');
      });
    }

    it('explicit external logout sends PI-GALLERY2-ACCOUNT and redirects to /cdn-cgi/access/logout when backend returns ok', async () => {
      const {auth, httpMock, navigate} = configureRealStack(7);
      const logoutPromise = auth.logout();
      const req = httpMock.expectOne(Config.Server.getApiUrl('/user/logout'));
      expect(req.request.method).toBe('POST');
      expect(req.request.headers.get(CustomHeaders.account)).toBe('7');
      req.flush({error: null, result: 'ok'});
      await logoutPromise;
      httpMock.verify();
      expect(navigate).toHaveBeenCalledExactlyOnceWith('/cdn-cgi/access/logout');
    });
  });
});
