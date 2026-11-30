import {inject} from '@angular/core';
import {type HttpInterceptorFn} from '@angular/common/http';
import {AuthenticationService} from '../authentication.service';
import {Config} from '../../../../../common/config/public/Config';
import {CustomHeaders} from '../../../../../common/CustomHeaders';

const IDENTITY_PATHS = ['/user/me', '/user/login', '/user/logout'];

const isAccountRequest = (url: string): boolean => {
  const apiUrl = Config.Server.getApiUrl();
  if (!url.startsWith(apiUrl + '/')) {
    return false;
  }
  const path = url.substring(apiUrl.length).split('?')[0];
  return !IDENTITY_PATHS.includes(path);
};

/**
 * Names the signed-in account on the app's API requests. With optional login, the server then answers 401
 * when that account has no session any more, instead of serving the visitor (AuthenticationMWs.authenticate),
 * so every open tab leaves the account on its own next request (errorInterceptor).
 * Not on the requests that ask who the user is or sign in and out: they answer for the current cookie.
 */
export const accountInterceptor: HttpInterceptorFn = (request, next) => {
  const id = inject(AuthenticationService).user()?.id;
  if (typeof id !== 'number' || !isAccountRequest(request.url)) {
    return next(request);
  }
  return next(request.clone({setHeaders: {[CustomHeaders.account]: String(id)}}));
};
