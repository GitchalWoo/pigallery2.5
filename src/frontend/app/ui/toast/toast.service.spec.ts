import type {UserDTO} from '../../../../common/entities/UserDTO';
import {Subject} from 'rxjs';
import {fakeUser} from '../../../testing/fake-user';
import {TestBed} from '@angular/core/testing';
import {ToastService} from './toast.service';
import {AuthenticationService} from '../../model/network/authentication.service';

class MockAuthenticationService {
  readonly state = fakeUser({id: 1} as UserDTO);
  readonly user = this.state.signal;
  readonly userChanges = this.state.changes;
  readonly externalLogoutFailed = new Subject<void>();

  hasSession(): boolean {
    return typeof this.user()?.id === 'number';
  }
}

describe('ToastService', () => {
  let service: ToastService;
  let auth: MockAuthenticationService;

  beforeEach(() => {
    auth = new MockAuthenticationService();
    TestBed.configureTestingModule({providers: [{provide: AuthenticationService, useValue: auth}]});
    service = TestBed.inject(ToastService);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should hide a toast after its timeout and keep the ones without', async () => {
    vi.useFakeTimers();
    service.open({type: 'info', text: 'Job started', timeout: ToastService.TIMEOUT});
    service.open({type: 'error', text: 'Failed'});
    await vi.advanceTimersByTimeAsync(ToastService.TIMEOUT - 1);
    expect(service.toasts().length).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(service.toasts().map((t) => t.text)).toEqual(['Failed']);
  });

  it('should pause the timeout and continue with the remaining time', async () => {
    vi.useFakeTimers();
    service.open({type: 'info', text: 'Job started', timeout: 1000});
    const id = service.toasts()[0].id;
    await vi.advanceTimersByTimeAsync(400);
    service.pause(id);
    await vi.advanceTimersByTimeAsync(5000);
    expect(service.toasts().length).toBe(1);
    service.resume(id);
    await vi.advanceTimersByTimeAsync(599);
    expect(service.toasts().length).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(service.toasts().length).toBe(0);
  });

  it('should be closable by a click by default', () => {
    service.open({type: 'info', text: 'Saved'});
    expect(service.toasts()[0]).toEqual(expect.objectContaining({closable: true, closeOnClick: true}));
  });

  it('should close every toast of a group', () => {
    service.open({type: 'error', text: 'a', group: 'notifications'});
    service.open({type: 'error', text: 'b', group: 'notifications'});
    service.open({type: 'info', text: 'c'});
    service.dismissGroup('notifications');
    expect(service.toasts().map((t) => t.text)).toEqual(['c']);
  });

  it('should find a shown text, e.g. to show a message once', () => {
    service.open({type: 'warning', text: 'Session ended'});
    expect(service.isShown('Session ended')).toBe(true);
    expect(service.isShown('Saved')).toBe(false);
  });

  // fork: unlike upstream, visitors (optional login) and share guests see toasts too, e.g. "Link copied"
  it('should show toasts without a session', () => {
    auth.state.next(null);
    service.open({type: 'success', text: 'Link copied'});
    expect(service.toasts().map((t) => t.text)).toEqual(['Link copied']);
  });

  // #1306: e.g. "Your session has ended", opened just before the logout, shown on the login page
  it('should close the toasts of the user when the session ends, but keep the ones for the login page', async () => {
    vi.useFakeTimers();
    service.open({type: 'error', text: 'Upload failed', timeout: ToastService.TIMEOUT});
    service.open({type: 'warning', text: 'Session ended', timeout: ToastService.TIMEOUT, keepOnLogout: true});
    auth.state.next(null);
    expect(service.toasts().map((t) => t.text)).toEqual(['Session ended']);
    // its timer still runs
    await vi.advanceTimersByTimeAsync(ToastService.TIMEOUT);
    expect(service.toasts().length).toBe(0);
  });

  it('should keep the toasts when the user changes without a session ending', () => {
    auth.state.next(null);
    service.open({type: 'warning', text: 'Wrong password'});
    // a visitor or a guest logs in
    auth.state.next({id: 2} as UserDTO);
    auth.state.next({id: 2} as UserDTO);
    expect(service.toasts().length).toBe(1);
  });

  it('should open a single persistent warning toast when explicit Cloudflare Access logout fails', () => {
    auth.externalLogoutFailed.next();
    auth.externalLogoutFailed.next();
    expect(service.toasts().length).toBe(1);
    expect(service.toasts()[0]).toEqual(expect.objectContaining({
      type: 'warning',
      keepOnLogout: true,
    }));
    expect(service.toasts()[0].timeout).toBeUndefined();
    expect(service.toasts()[0].text).toContain('Cloudflare Access');
  });
});
