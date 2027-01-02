import {Injectable, type OnDestroy, signal} from '@angular/core';
import {Subscription} from 'rxjs';
import {AuthenticationService} from '../../model/network/authentication.service';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastOptions {
  type: ToastType;
  title?: string;
  // Shown as text, never as HTML
  text?: string;
  // ms until the toast hides, paused while the mouse is over it. Without it, the toast stays until it is closed.
  timeout?: number;
  // Toasts of a group collapse into a summary card, see registerGroup()
  group?: string;
  // Shows a close button. Default: true
  closable?: boolean;
  // A click anywhere on a closable toast closes it. Default: true.
  // false: only the close button does, e.g. so the user can scroll or select a long text.
  closeOnClick?: boolean;
  // Stays when the user's session ends, e.g. the toast that says so on the login page
  keepOnLogout?: boolean;
}

export interface Toast extends ToastOptions {
  id: number;
}

export interface ToastSummary {
  type: ToastType;
  title: string;
  // The close button closes every toast of the group
  closable?: boolean;
  // Overrides the Bootstrap color of the type
  color?: string;
}

export interface ToastGroup {
  // The group collapses when it has more toasts than this
  collapseAfter: number;
  // Toasts that stay visible while collapsed, the newest ones
  visibleWhenCollapsed: number;
  // The card that stands for the hidden toasts (collapsed) or for the whole group (expanded). Clicking it toggles.
  summary: (toasts: Toast[], hidden: Toast[], expanded: boolean) => ToastSummary;
}

interface Timer {
  handle: number | null;
  deadline: number;
  remaining: number;
}

/**
 * Toasts of the whole app, shown by ToastContainerComponent at the top of the page.
 * Everybody sees them: users, share guests and the visitors of a gallery with optional login.
 * Adapted from upstream's toast system (faf4d5c4, 78ed0401, 68ca3a26), without its upload cards.
 */
@Injectable({providedIn: 'root'})
export class ToastService implements OnDestroy {
  static readonly TIMEOUT = 5000; // ms

  readonly toasts = signal<Toast[]>([]);
  readonly expandedGroups = signal<string[]>([]);
  private groups = new Map<string, ToastGroup>();
  private timers = new Map<number, Timer>();
  private nextId = 0;
  private readonly subscription: Subscription;

  constructor(authService: AuthenticationService) {
    // e.g. no toasts of the user left on the login page after a logout
    let hadSession = authService.hasSession();
    this.subscription = authService.userChanges.subscribe(() => {
      const hasSession = authService.hasSession();
      if (hadSession && !hasSession) {
        this.clear(true);
      }
      hadSession = hasSession;
    });
    if (authService.externalLogoutFailed) {
      this.subscription.add(authService.externalLogoutFailed.subscribe(() => {
        const text = $localize`Sign out did not complete. Your PiGallery and Cloudflare Access sessions may still be active. Reload the page and try again.`;
        if (!this.isShown(text)) {
          this.open({type: 'warning', text, keepOnLogout: true});
        }
      }));
    }
  }

  ngOnDestroy(): void {
    this.subscription.unsubscribe();
    this.clear();
  }

  registerGroup(name: string, group: ToastGroup): void {
    this.groups.set(name, group);
  }

  getGroup(name: string): ToastGroup | undefined {
    return this.groups.get(name);
  }

  open(options: ToastOptions): void {
    const toast: Toast = {
      closable: true,
      closeOnClick: true,
      ...options,
      id: this.nextId++
    };
    this.toasts.update((toasts) => [...toasts, toast]);
    if (toast.timeout) {
      this.schedule(toast.id, toast.timeout);
    }
  }

  // e.g. so a message is shown once, also when several requests fail at the same time
  isShown(text: string): boolean {
    return this.toasts().some((t) => t.text === text);
  }

  dismiss(id: number): void {
    this.stopTimer(id);
    this.toasts.update((toasts) => toasts.filter((t) => t.id !== id));
  }

  dismissGroup(group: string): void {
    this.toasts().filter((t) => t.group === group).forEach((t) => this.dismiss(t.id));
  }

  /**
   * @param keepOnLogout keeps the toasts that stay when the session ends (keepOnLogout)
   */
  clear(keepOnLogout = false): void {
    const kept = keepOnLogout ? this.toasts().filter((t) => t.keepOnLogout) : [];
    this.timers.forEach((t, id) => {
      if (!kept.some((k) => k.id === id)) {
        this.stopTimer(id);
      }
    });
    this.toasts.set(kept);
    this.expandedGroups.set([]);
  }

  // Stops the timeout while the mouse is over the toast
  pause(id: number): void {
    const timer = this.timers.get(id);
    if (!timer || timer.handle === null) {
      return;
    }
    clearTimeout(timer.handle);
    timer.handle = null;
    timer.remaining = timer.deadline - Date.now();
  }

  resume(id: number): void {
    const timer = this.timers.get(id);
    if (!timer || timer.handle !== null) {
      return;
    }
    this.schedule(id, timer.remaining);
  }

  isExpanded(group: string): boolean {
    return this.expandedGroups().includes(group);
  }

  toggleGroup(group: string | undefined): void {
    if (!group) {
      return;
    }
    this.expandedGroups.update((groups) =>
      groups.includes(group) ? groups.filter((g) => g !== group) : [...groups, group]);
  }

  private schedule(id: number, ms: number): void {
    this.timers.set(id, {
      handle: window.setTimeout(() => this.dismiss(id), ms),
      deadline: Date.now() + ms,
      remaining: ms
    });
  }

  private stopTimer(id: number): void {
    const timer = this.timers.get(id);
    if (timer) {
      if (timer.handle !== null) {
        clearTimeout(timer.handle);
      }
      this.timers.delete(id);
    }
  }
}
