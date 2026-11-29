import {Injectable} from '@angular/core';
import {type HttpEvent, HttpHandler, type HttpInterceptor, HttpRequest} from '@angular/common/http';
import {Observable} from 'rxjs';
import {AuthenticationService} from '../authentication.service';
import {Config} from '../../../../../common/config/public/Config';
import {CustomHeaders} from '../../../../../common/CustomHeaders';

/**
 * Names the signed-in account on the app's API requests. With optional login, the server then answers 401
 * when that account has no session any more, instead of serving the visitor (AuthenticationMWs.authenticate),
 * so every open tab leaves the account on its own next request (ErrorInterceptor).
 * Not on the requests that ask who the user is or sign in and out: they answer for the current cookie.
 */
@Injectable()
export class AccountInterceptor implements HttpInterceptor {
  private static readonly IDENTITY_PATHS = ['/user/me', '/user/login', '/user/logout'];

  constructor(private authenticationService: AuthenticationService) {
  }

  intercept(request: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    const id = this.authenticationService.user.value?.id;
    if (typeof id !== 'number' || !AccountInterceptor.isAccountRequest(request.url)) {
      return next.handle(request);
    }
    return next.handle(request.clone({setHeaders: {[CustomHeaders.account]: String(id)}}));
  }

  private static isAccountRequest(url: string): boolean {
    const apiUrl = Config.Server.getApiUrl();
    if (!url.startsWith(apiUrl + '/')) {
      return false;
    }
    const path = url.substring(apiUrl.length).split('?')[0];
    return !AccountInterceptor.IDENTITY_PATHS.includes(path);
  }
}
