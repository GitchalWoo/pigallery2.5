import {Injectable, signal} from '@angular/core';
import {ToastService, type ToastSummary, type ToastType} from '../ui/toast/toast.service';
import {NetworkService} from './network/network.service';
import {AuthenticationService} from './network/authentication.service';
import {type NotificationDTO, NotificationType,} from '../../../common/entities/NotificationDTO';
import {type UserDTO, UserRoles} from '../../../common/entities/UserDTO';

export interface CountedNotificationDTO extends NotificationDTO {
  count: number;
}

@Injectable()
export class NotificationService {
  private static readonly TOAST_GROUP = 'notifications';
  private readonly counted = signal<CountedNotificationDTO[]>([]);
  readonly countedNotifications = this.counted.asReadonly();
  private readonly notificationCount = signal(0);
  readonly numberOfNotifications = this.notificationCount.asReadonly();
  lastUser: UserDTO | null = null;

  constructor(
      private toastService: ToastService,
      private networkService: NetworkService,
      private authService: AuthenticationService
  ) {
    // More than 3 notifications at once (e.g. server errors at login) would cover the page
    this.toastService.registerGroup(NotificationService.TOAST_GROUP, {
      collapseAfter: 3,
      visibleWhenCollapsed: 3,
      summary: (toasts, hidden, expanded): ToastSummary => ({
        type: 'info',
        color: 'secondary',
        title: expanded ? $localize`Show fewer notifications` : $localize`More notifications: ${hidden.length}:count:`,
        closable: true
      })
    });
    this.authService.userChanges.subscribe((user) => this.onUser(user));
  }

  private onUser(user: UserDTO | null): void {
    // no user: login required and nobody signed in
    if (
        user &&
        this.authService.isAuthenticated() &&
        (!this.lastUser || this.lastUser.id !== user.id) &&
        user.role >= UserRoles.User
    ) {
      void this.getServerNotifications();
    }
    this.lastUser = user ?? null;
  }

  groupNotifications(notifications: NotificationDTO[]): void {
    const groups = new Map<string, CountedNotificationDTO>();
    notifications.forEach((n) => {
      let key = n.message;
      if (n.details) {
        key += JSON.stringify(n.details);
      }
      groups.set(key, {...n, count: (groups.get(key)?.count ?? 0) + 1});
    });
    this.counted.set(Array.from(groups.values()));
    this.notificationCount.set(notifications.length);
  }

  /**
   * Makes notification details readable:
   * strings are shown without JSON quoting/escaping, one sentence per line,
   * objects are pretty-printed.
   */
  static formatDetails(details: unknown): string {
    if (typeof details !== 'string') {
      return JSON.stringify(details, null, 2);
    }
    return details
      .replace(/^Error: /, '')
      .replace(/([.!?])\s+(?=[A-Z])/g, '$1\n');
  }

  async getServerNotifications(): Promise<void> {
    try {
      this.groupNotifications(
          (await this.networkService.getJson<NotificationDTO[]>(
              '/notifications'
          )) || []
      );
      // With details, the message is the title and the details go below it, like on the admin page.
      // Without details, the message stays in the toast body, which scrolls when it is long.
      this.countedNotifications().forEach((noti) => {
        const message = '(' + noti.count + ') ' + noti.message;
        const title = noti.details ? message : null;
        const details = noti.details ? NotificationService.formatDetails(noti.details) : message;
        switch (noti.type) {
          case NotificationType.error:
            this.error(details, title);
            break;
          case NotificationType.warning:
            this.warning(details, title);
            break;
          case NotificationType.info:
            this.info(details, title);
            break;
        }
      });
    } catch (e) {
      console.error(e);
    }
  }

  success(text: string, title: string | null = null): void {
    this.show('success', text, title);
  }

  error(text: string, title?: string | null): void {
    this.show('error', text, title);
  }

  warning(text: string, title?: string | null): void {
    this.show('warning', text, title);
  }

  info(text: string, title: string | null = null): void {
    this.show('info', text, title);
  }

  // Only the close button closes it, so the user can scroll or select a long text
  private show(type: ToastType, text: string, title?: string | null): void {
    this.toastService.open({
      type,
      text,
      title: title ?? undefined,
      timeout: ToastService.TIMEOUT,
      closable: true,
      closeOnClick: false,
      group: NotificationService.TOAST_GROUP
    });
  }
}
