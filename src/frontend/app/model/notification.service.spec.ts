import {BehaviorSubject} from 'rxjs';
import {type ToastOptions, ToastService} from '../ui/toast/toast.service';
import {NotificationService} from './notification.service';
import {NetworkService} from './network/network.service';
import {AuthenticationService} from './network/authentication.service';
import {type UserDTO, UserRoles} from '../../../common/entities/UserDTO';
import {NotificationType} from '../../../common/entities/NotificationDTO';

describe('NotificationService', () => {
  // the toasts the service opened, as [text, title, options]
  const toastService = () => {
    const open = vi.fn<(options: ToastOptions) => void>();
    const shown = (type: ToastOptions['type']) => open.mock.calls
      .filter(([o]) => o.type === type)
      .map(([o]) => [o.text, o.title ?? null, o]);
    return {open, registerGroup: vi.fn(), shown};
  };
  const setUp = (getJson = vi.fn()) => {
    const user = new BehaviorSubject<UserDTO>(null!);
    const toasts = toastService();
    const service = new NotificationService(
      toasts as unknown as ToastService,
      {getJson} as unknown as NetworkService,
      {user, isAuthenticated: () => user.value !== null} as unknown as AuthenticationService
    );
    return {toasts, service, user};
  };

  it('accepts no user while the visitor counts as authenticated (optional login)', () => {
    const getJson = vi.fn().mockResolvedValue([]);
    const user = new BehaviorSubject<UserDTO>({name: 'Guest', role: UserRoles.Guest} as UserDTO);
    new NotificationService(
      toastService() as unknown as ToastService,
      {getJson} as unknown as NetworkService,
      {user, isAuthenticated: () => true} as unknown as AuthenticationService
    );
    expect(() => user.next(undefined!)).not.toThrow();
    expect(() => user.next(null!)).not.toThrow();
    user.next({id: 1, name: 'admin', role: UserRoles.Admin});
    expect(getJson).toHaveBeenCalledOnce();
  });

  it('can be closed using a button while the user scrolls or selects message text', () => {
    const {toasts, service} = setUp();
    service.info('Long message', 'Server info');
    expect(toasts.shown('info')).toEqual([['Long message', 'Server info', expect.objectContaining({
      closable: true,
      closeOnClick: false,
    })]]);
  });

  it('hides its toasts after 5 s and collapses more than 3 of them', () => {
    const {toasts, service} = setUp();
    service.success('Saved');
    expect(toasts.open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      type: 'success', text: 'Saved', title: undefined, timeout: ToastService.TIMEOUT, group: 'notifications'
    }));
    expect(toasts.registerGroup).toHaveBeenCalledExactlyOnceWith('notifications',
      expect.objectContaining({collapseAfter: 3, visibleWhenCollapsed: 3}));
  });

  it('publishes the total once server notifications arrive, including grouped repeats', async () => {
    let complete!: (notifications: unknown) => void;
    const pending = new Promise(resolve => { complete = resolve; });
    const {service, user, toasts} = setUp(vi.fn().mockReturnValue(pending));
    const counts: number[] = [];
    const subscription = service.numberOfNotifications.subscribe(count => counts.push(count));
    user.next({id: 1, name: 'admin', role: UserRoles.Admin});
    expect(counts).toEqual([0]);

    const notification = {type: NotificationType.info, message: 'Index ready'};
    complete([notification, notification]);
    await pending;
    expect(counts).toEqual([0, 2]);
    expect(service.countedNotifications).toEqual([{...notification, count: 2}]);
    expect(toasts.shown('info')).toHaveLength(1);
    subscription.unsubscribe();
  });

  it('titles a server notification with its message and shows its details one sentence per line', async () => {
    const getJson = vi.fn().mockResolvedValue([
      {type: NotificationType.warning, message: 'Images folder error', details: 'Error: Folder missing. Check the settings.'},
    ]);
    const {service, toasts} = setUp(getJson);
    await service.getServerNotifications();
    expect(toasts.shown('warning')).toEqual([['Folder missing.\nCheck the settings.', '(1) Images folder error',
      expect.anything()]]);
  });

  it('keeps a notification without details in the scrollable toast body', async () => {
    const getJson = vi.fn().mockResolvedValue([{type: NotificationType.info, message: 'Index ready'}]);
    const {service, toasts} = setUp(getJson);
    await service.getServerNotifications();
    expect(toasts.shown('info')).toEqual([['(1) Index ready', null, expect.anything()]]);
  });

  it('formats object details as indented JSON', () => {
    expect(NotificationService.formatDetails({code: 1})).toBe('{\n  "code": 1\n}');
  });
});
