import {Injectable, type Signal, signal, type WritableSignal} from '@angular/core';
import {type UserDTO, UserRoles} from '../../../../common/entities/UserDTO';
import {BehaviorSubject, type Observable, Subject} from 'rxjs';
import {UserService} from './user.service';
import {LoginCredential} from '../../../../common/entities/LoginCredential';
import {Config} from '../../../../common/config/public/Config';
import {NetworkService} from './network.service';
import {ErrorCodes, ErrorDTO, getErrorCode} from '../../../../common/entities/Error';
import {ShareService} from '../../ui/gallery/share.service';
import {SessionEpoch} from './session-epoch';

/* Injected config / user from server side */
// eslint-disable-next-line @typescript-eslint/no-namespace -- the server injects this global into index.html
declare namespace ServerInject {
  export let user: UserDTO;
}

@Injectable({providedIn: 'root'})
export class AuthenticationService {
  /** The signed-in user, the visitor of a gallery with optional login, or null (nobody signed in). */
  public readonly user: Signal<UserDTO | null>;
  /**
   * Every change of the user, synchronously and also when the same user is set again; replays the current one.
   * For the code that must react before the next request (the gallery cache owner, the Timeline's cached days)
   * or to each session transition (the login redirect, closing toasts): an effect would run only on the next
   * change detection and see just the last of several changes.
   */
  public readonly userChanges: Observable<UserDTO | null>;
  /** Emits when an explicit Cloudflare Access logout is rejected or fails so ToastService warns the user. */
  public readonly externalLogoutFailed = new Subject<void>();
  private readonly currentUser: WritableSignal<UserDTO | null>;
  private readonly userSubject: BehaviorSubject<UserDTO | null>;
  // the user logged out (not: the session ended), so the login page does not take them back to where they were
  public loggedOutByUser = false;
  private logoutRequest: Promise<void> | null = null;

  constructor(
    private userService: UserService,
    networkService: NetworkService,
    private shareService: ShareService,
    private sessionEpoch: SessionEpoch
  ) {
    // The server has already checked its HttpOnly session cookie when rendering the page.
    const pageUser = typeof ServerInject === 'undefined' ? null : ServerInject.user;
    this.currentUser = signal(pageUser ?? this.visitor());
    this.user = this.currentUser.asReadonly();
    this.userSubject = new BehaviorSubject(this.currentUser());
    this.userChanges = this.userSubject.asObservable();

    networkService.addGlobalErrorHandler((error: ErrorDTO, stale: boolean) => {
      if (error.code === ErrorCodes.NOT_AUTHENTICATED) {
        // a request of an earlier session (e.g. the login page's anonymous /user/me answering after the login)
        // says nothing about the current one
        if (!this.logoutRequest && !stale) {
          this.setUser(this.visitor());
        }
        return true;
      }
      if (error.code === ErrorCodes.NOT_AUTHORISED) {
        // the error interceptor logs out (it answers 403 and the interceptor keeps the logout loop guard)
        return true;
      }
      return false;
    });

    if (!pageUser) {
      void this.getSessionUser();
    }

    // TODO: refactor architecture remove shareService dependency
    window.setTimeout(() => {
      this.userChanges.subscribe((u) => {
        void this.shareService.onNewUser(u);
      });
    }, 0);
  }

  public async login(credential: LoginCredential): Promise<UserDTO> {
    const user = AuthenticationService.loggedIn(await this.userService.login(credential));
    this.sessionEpoch.next();
    this.loggedOutByUser = false;
    this.setUser(user);
    return user;
  }

  public async shareLogin(password: string): Promise<UserDTO> {
    const user = AuthenticationService.loggedIn(await this.userService.shareLogin(password));
    this.sessionEpoch.next();
    this.setUser(user);
    return user;
  }

  /**
   * NetworkService resolves a request with no result when a global error handler took its error
   * (e.g. NOT_AUTHORISED: a 403 of the origin check behind a misconfigured reverse proxy).
   * A login without a user did not start a session: keep the current user and let the page tell it.
   */
  private static loggedIn(user: UserDTO): UserDTO {
    if (!user) {
      throw new ErrorDTO(ErrorCodes.NOT_AUTHORISED, 'The login was refused');
    }
    return user;
  }

  /** Whether the current visitor can enter the ordinary gallery routes. */
  public isAuthenticated(): boolean {
    return !Config.Users.authenticationRequired || !!this.user();
  }

  public hasSession(): boolean {
    const user = this.user();
    return this.hasAccount() || !!user?.usedSharingKey;
  }

  public hasAccount(): boolean {
    return typeof this.user()?.id === 'number';
  }

  public isExternalAuth(): boolean {
    return this.user()?.externalAuth === true;
  }

  public isAuthorized(role: UserRoles): boolean {
    const user = this.user();
    return !!user && user.role >= role;
  }

  public canSearch(): boolean {
    return Config.Search.enabled && this.isAuthorized(UserRoles.Guest);
  }

  public get preventDownload(): boolean {
    return this.user()?.preventDownload === true;
  }

  /**
   * @param reason why the session ended; none when the user logs out
   * @param sessionEnded the session ended (e.g. a 401, also without an error code), so the login takes the user back
   * to the page; not when the user logs out or after an illegal move (NOT_AUTHORISED)
   */
  public logout(reason?: ErrorCodes, sessionEnded = reason !== undefined): Promise<void> {
    this.logoutRequest ??= this.endSession(reason, sessionEnded).finally(() => {
      this.logoutRequest = null;
    });
    return this.logoutRequest;
  }

  private async endSession(reason: ErrorCodes | undefined, sessionEnded: boolean): Promise<void> {
    const wasExternalAuth = this.isExternalAuth();
    const accountId = this.user()?.id;
    const explicitUserLogout = reason === undefined && !sessionEnded;
    this.loggedOutByUser = !sessionEnded;

    if (wasExternalAuth) {
      if (!explicitUserLogout) {
        // Never POST /user/logout from a stale external tab: another tab may already have
        // switched Cloudflare Access to a different user, so posting would log out the new account.
        this.sessionEpoch.next();
        this.setUser(null);
        if (sessionEnded) {
          this.reloadWindow();
        }
        return;
      }

      // Bind explicit external logout to the originating account and require confirmed backend success
      // ('ok') before clearing local state or triggering org-wide /cdn-cgi/access/logout. Globally
      // handled 401/403 errors resolve to undefined in NetworkService and must NOT appear as a
      // successful sign-out or trigger a Cloudflare redirect.
      let result: string | undefined;
      try {
        result = await this.userService.logout(typeof accountId === 'number' ? accountId : undefined);
      } catch {
        result = undefined;
      }
      if (result !== 'ok') {
        this.loggedOutByUser = false;
        this.externalLogoutFailed.next();
        return;
      }
      this.sessionEpoch.next();
      this.setUser(null);
      if (Config.Users.cloudflareAccess?.logoutRedirect) {
        this.navigateExternal('/cdn-cgi/access/logout');
      }
      return;
    }

    await this.userService.logout();
    this.sessionEpoch.next();
    await this.shareService.wait();
    const resumeSharing = this.shareService.isSharing() && reason !== ErrorCodes.NOT_AUTHENTICATED_SHARING;
    const publicSharing = resumeSharing ? await this.shareService.getPublicSharing() : null;
    if (publicSharing?.passwordProtected === false) {
      this.shareService.dropSharing();
    }
    if (resumeSharing && this.shareService.isSharing()) {
      this.setUser(null);
      await this.getSessionUser();
    } else if (!this.shareService.isSharing() && Config.Users.authenticationRequired === false) {
      const visitor = await this.getSessionUser();
      if (!visitor) {
        this.setUser(this.visitor());
      }
    } else {
      this.setUser(null);
    }
  }

  protected navigateExternal(url: string): void {
    window.location.assign(url);
  }

  protected reloadWindow(): void {
    window.location.reload();
  }

  public async getSessionUser(): Promise<UserDTO | null> {
    const sentIn = this.sessionEpoch.current;
    try {
      const user = await this.userService.getSessionUser();
      if (!this.sessionEpoch.isStale(sentIn)) {
        this.setUser(user ?? this.visitor());
      }
      return user;
    } catch (error) {
      if (getErrorCode(error) !== ErrorCodes.NOT_AUTHENTICATED_SHARING) {
        console.error(error);
      }
      return null;
    }
  }

  private setUser(user: UserDTO | null): void {
    this.currentUser.set(user);
    this.userSubject.next(user);
  }

  private visitor(): UserDTO | null {
    if (Config.Users.authenticationRequired || this.shareService.isSharing()) {
      return null;
    }
    return {name: UserRoles[Config.Users.unAuthenticatedUserRole], role: Config.Users.unAuthenticatedUserRole} as UserDTO;
  }
}
