import {inject, Injectable} from '@angular/core';
import {type HttpErrorResponse, type HttpInterceptorFn, HttpRequest} from '@angular/common/http';
import {type Observable, throwError} from 'rxjs';
import {catchError} from 'rxjs/operators';
import {AuthenticationService} from '../authentication.service';
import {NavigationService} from '../../navigation.service';
import {ErrorCodes} from '../../../../../common/entities/Error';
import {ShareService} from '../../../ui/gallery/share.service';
import {ToastService} from '../../../ui/toast/toast.service';
import {SessionEpoch} from '../session-epoch';


/**
 * Ends the session on the errors that mean it is over, and passes every error on.
 * A service rather than the interceptor function, as it keeps the share recovery that is running.
 */
@Injectable({providedIn: 'root'})
export class SessionErrorHandler {
  private shareRecovery: Promise<void> | null = null;

  constructor(private authenticationService: AuthenticationService,
              private navigationService: NavigationService,
              private shareService: ShareService,
              private toastService: ToastService) {
  }

  /**
   * Only a logged-in user is logged out, and never by the requests of the login itself:
   * logout() asks /user/me for the sharing session, so logging out on their error would loop.
   */
  private canLogOut(request: HttpRequest<unknown>, stale: boolean): boolean {
    // a request of an earlier session (e.g. sent anonymously before the login) cannot end the current one
    return !stale &&
      this.authenticationService.hasSession() &&
      !request.url.includes('/user/me') &&
      !request.url.includes('/login') &&
      !request.url.includes('/logout') &&
      !request.url.includes('/publicInfo');
  }

  /** @param stale the request was sent in an earlier session (SessionEpoch) */
  handle(request: HttpRequest<unknown>, err: HttpErrorResponse, stale = false): Observable<never> {
    // err.error is not an object when the response body is not JSON (e.g. a proxy error page)
    const code = err.error?.error?.code;
    // Not on a wrong password: the guest of a password protected sharing has to stay on its login page.
    if (err.status === 401 && code !== ErrorCodes.CREDENTIAL_NOT_FOUND && this.canLogOut(request, stale)) {
      if (code === ErrorCodes.NOT_AUTHENTICATED_SHARING && this.shareService.isSharing()) {
        this.shareRecovery ??= this.recoverShare().catch(console.error).finally(() => {
          this.shareRecovery = null;
        });
      } else {
        // the session ended (e.g. it expired or the user was deleted)
        this.tellSessionEnded();
        this.authenticationService.logout(code, true).catch(console.error);
      }
    }
    // an illegal move (e.g. a normal user calls the admin API or fails the CSRF check): log out.
    // Not an ended session: the login does not take the user back to the page they may not use (no login loop).
    if (err.status === 403 && code === ErrorCodes.NOT_AUTHORISED && this.canLogOut(request, stale)) {
      this.authenticationService.logout(code, false).catch(console.error);
    }
    if (err.status === 500 && code === ErrorCodes.INTERNAL) {
      // Unknown server error
      this.navigationService.toError();
    }

    const error = err.error?.error || err.error?.message || err.statusText;
    return throwError(() => error);
  }

  /**
   * Shown on the login page that the logout leads to (keepOnLogout). Once, also when several requests answer 401
   * (e.g. the thumbnails of a folder).
   */
  private tellSessionEnded(): void {
    const text = $localize`Your session has ended. Please log in again.`;
    if (this.toastService.isShown(text)) {
      return;
    }
    this.toastService.open({type: 'warning', text, timeout: ToastService.TIMEOUT, keepOnLogout: true});
  }

  private async recoverShare(): Promise<void> {
    const key = this.shareService.getSharingKey();
    const info = await this.shareService.reloadPublicSharing();
    if (this.shareService.getSharingKey() !== key) {
      return;
    }
    if (info) {
      await this.authenticationService.logout(ErrorCodes.NOT_AUTHENTICATED_SHARING);
    } else {
      const retry = this.shareService.sharingIsValid() !== false;
      await this.navigationService.toShareProblem(retry);
      if (!retry) {
        await this.authenticationService.logout(ErrorCodes.NOT_AUTHENTICATED_SHARING);
      }
    }
  }
}

/**
 * Runs after accountInterceptor (main.ts): it sees the response of the request that carried the account header.
 */
export const errorInterceptor: HttpInterceptorFn = (request, next) => {
  const handler = inject(SessionErrorHandler);
  const sessionEpoch = inject(SessionEpoch);
  const sentIn = sessionEpoch.current;
  return next(request).pipe(
    catchError((err: HttpErrorResponse) => handler.handle(request, err, sessionEpoch.isStale(sentIn)))
  );
};
