import {HttpRequest} from '@angular/common/http';
import {BehaviorSubject, of} from 'rxjs';
import {AccountInterceptor} from './account.interceptor';
import {Config} from '../../../../../common/config/public/Config';
import {CustomHeaders} from '../../../../../common/CustomHeaders';
import {UserRoles, type UserDTO} from '../../../../../common/entities/UserDTO';

describe('AccountInterceptor', () => {
  const send = (user: UserDTO, url: string): string => {
    const interceptor = new AccountInterceptor({user: new BehaviorSubject(user)} as any);
    let sent!: HttpRequest<unknown>;
    const next = {handle: (req: HttpRequest<unknown>) => (sent = req, of(null))};
    interceptor.intercept(new HttpRequest('GET', url), next as any).subscribe();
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
    expect(send(null!, api('/gallery/content/'))).toBeNull();
    expect(send(account, 'assets/README.md')).toBeNull();
  });

  it('lets the identity requests answer for the current cookie', () => {
    for (const path of ['/user/me', '/user/login', '/user/logout']) {
      expect(send(account, api(path))).toBeNull();
    }
  });
});
