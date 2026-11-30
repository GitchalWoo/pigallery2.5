import {type HttpHandlerFn, HttpRequest} from '@angular/common/http';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {of} from 'rxjs';
import {accountInterceptor} from './account.interceptor';
import {AuthenticationService} from '../authentication.service';
import {Config} from '../../../../../common/config/public/Config';
import {CustomHeaders} from '../../../../../common/CustomHeaders';
import {UserRoles, type UserDTO} from '../../../../../common/entities/UserDTO';

describe('accountInterceptor', () => {
  const send = (user: UserDTO | null, url: string): string => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({providers: [{provide: AuthenticationService, useValue: {user: signal(user)}}]});
    let sent!: HttpRequest<unknown>;
    const next: HttpHandlerFn = (req) => (sent = req, of());
    TestBed.runInInjectionContext(() => accountInterceptor(new HttpRequest('GET', url), next)).subscribe();
    return sent.headers.get(CustomHeaders.account)!;
  };
  const api = (path: string) => Config.Server.getApiUrl() + path;
  const account = {id: 7, name: 'admin', role: UserRoles.Admin} as UserDTO;

  it('names the signed-in account on API requests', () => {
    expect(send(account, api('/gallery/content/'))).toBe('7');
    expect(send(account, api('/admin/settings?x=1'))).toBe('7');
  });

  it('sends no account for the visitor, a sharing guest or other URLs', () => {
    expect(send({name: 'Guest', role: UserRoles.Guest} as UserDTO, api('/gallery/content/'))).toBeNull();
    expect(send({name: 'Guest', role: UserRoles.Guest, usedSharingKey: 'key'} as UserDTO, api('/gallery/content/'))).toBeNull();
    expect(send(null, api('/gallery/content/'))).toBeNull();
    expect(send(account, 'assets/README.md')).toBeNull();
  });

  it('lets the identity requests answer for the current cookie', () => {
    for (const path of ['/user/me', '/user/login', '/user/logout']) {
      expect(send(account, api(path))).toBeNull();
    }
  });
});
