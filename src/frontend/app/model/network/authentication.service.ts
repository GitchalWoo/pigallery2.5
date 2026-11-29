import {Injectable} from '@angular/core';
import {type UserDTO, UserRoles} from '../../../../common/entities/UserDTO';
import {BehaviorSubject} from 'rxjs';
import {UserService} from './user.service';
import {LoginCredential} from '../../../../common/entities/LoginCredential';
import {Config} from '../../../../common/config/public/Config';
import {NetworkService} from './network.service';
import {ErrorCodes, ErrorDTO, getErrorCode} from '../../../../common/entities/Error';
import {ShareService} from '../../ui/gallery/share.service';

/* Injected config / user from server side */
// eslint-disable-next-line @typescript-eslint/no-namespace -- the server injects this global into index.html
declare namespace ServerInject {
  export let user: UserDTO;
}

@Injectable({providedIn: 'root'})
export class AuthenticationService {
  public readonly user: BehaviorSubject<UserDTO | null>;
  // the user logged out (not: the session ended), so the login page does not take them back to where they were
  public loggedOutByUser = false;
  private sessionVersion = 0;
  private logoutRequest: Promise<void> | null = null;

  constructor(
    private userService: UserService,
    networkService: NetworkService,
    private shareService: ShareService
  ) {
    // The server has already checked its HttpOnly session cookie when rendering the page.
    const pageUser = typeof ServerInject === 'undefined' ? null : ServerInject.user;
    this.user = new BehaviorSubject(pageUser ?? this.visitor());

    networkService.addGlobalErrorHandler((error: ErrorDTO) => {
      if (error.code === ErrorCodes.NOT_AUTHENTICATED) {
        if (!this.logoutRequest) {
          this.user.next(this.visitor());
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
      this.user.subscribe((u) => {
        this.shareService.onNewUser(u);
      });
    }, 0);
  }

  public async login(credential: LoginCredential): Promise<UserDTO> {
    const user = AuthenticationService.loggedIn(await this.userService.login(credential));
    this.sessionVersion++;
    this.loggedOutByUser = false;
    this.user.next(user);
    return user;
  }

  public async shareLogin(password: string): Promise<UserDTO> {
    const user = AuthenticationService.loggedIn(await this.userService.shareLogin(password));
    this.sessionVersion++;
    this.user.next(user);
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
    return !Config.Users.authenticationRequired || !!this.user.value;
  }

  public hasSession(): boolean {
    const user = this.user.value;
    return this.hasAccount() || !!user?.usedSharingKey;
  }

  public hasAccount(): boolean {
    return typeof this.user.value?.id === 'number';
  }

  public isAuthorized(role: UserRoles): boolean {
    return !!this.user.value && this.user.value.role >= role;
  }

  public canSearch(): boolean {
    return Config.Search.enabled && this.isAuthorized(UserRoles.Guest);
  }

  public get preventDownload(): boolean {
    return this.user.value?.preventDownload === true;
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
    this.loggedOutByUser = !sessionEnded;
    await this.userService.logout();
    this.sessionVersion++;
    await this.shareService.wait();
    const resumeSharing = this.shareService.isSharing() && reason !== ErrorCodes.NOT_AUTHENTICATED_SHARING;
    const publicSharing = resumeSharing ? await this.shareService.getPublicSharing() : null;
    if (publicSharing?.passwordProtected === false) {
      this.shareService.dropSharing();
    }
    if (resumeSharing && this.shareService.isSharing()) {
      this.user.next(null);
      await this.getSessionUser();
    } else if (!this.shareService.isSharing() && Config.Users.authenticationRequired === false) {
      const visitor = await this.getSessionUser();
      if (!visitor) {
        this.user.next(this.visitor());
      }
    } else {
      this.user.next(null);
    }
  }

  public async getSessionUser(): Promise<UserDTO | null> {
    const version = this.sessionVersion;
    try {
      const user = await this.userService.getSessionUser();
      if (version === this.sessionVersion) {
        this.user.next(user ?? this.visitor());
      }
      return user;
    } catch (error) {
      if (getErrorCode(error) !== ErrorCodes.NOT_AUTHENTICATED_SHARING) {
        console.error(error);
      }
      return null;
    }
  }

  private visitor(): UserDTO | null {
    if (Config.Users.authenticationRequired || this.shareService.isSharing()) {
      return null;
    }
    return {name: UserRoles[Config.Users.unAuthenticatedUserRole], role: Config.Users.unAuthenticatedUserRole} as UserDTO;
  }
}
