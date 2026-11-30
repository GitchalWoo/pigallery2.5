import {ChangeDetectionStrategy, Component, computed} from '@angular/core';
import {NgIconComponent} from '@ng-icons/core';
import {type Toast, ToastService, type ToastSummary, type ToastType} from './toast.service';
import {ToastCardComponent} from './toast-card.component';

// One card of the stack: a toast, or the summary of a collapsible group
export interface ToastEntry {
  key: string;
  toast?: Toast;
  group?: string;
  summary?: ToastSummary;
  expanded?: boolean;
  icon: string;
  color: string;
}

/**
 * The toasts at the top centre of the page, newest on top. Adapted from upstream (78ed0401),
 * without the upload stack at the bottom right: the fork's uploader has its own progress cards.
 */
@Component({
  selector: 'app-toast-container',
  templateUrl: './toast-container.component.html',
  styleUrls: ['./toast-container.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [ToastCardComponent, NgIconComponent]
})
export class ToastContainerComponent {
  readonly COLORS: Record<ToastType, string> = {
    success: 'success',
    error: 'danger',
    warning: 'warning',
    info: 'primary' // Bootstrap's info cyan is not used anywhere else in the app
  };

  readonly ICONS: Record<ToastType, string> = {
    success: 'ionCheckmarkCircle',
    error: 'ionAlertCircle',
    warning: 'ionWarningOutline',
    info: 'ionInformationCircleOutline'
  };

  readonly entries = computed((): ToastEntry[] => {
    const toasts = this.toastService.toasts();
    this.toastService.expandedGroups(); // the stack changes when a group is toggled
    return this.buildStack([...toasts].reverse());
  });

  constructor(readonly toastService: ToastService) {
  }

  onToastClick(toast: Toast): void {
    if (toast.closable && toast.closeOnClick) {
      this.toastService.dismiss(toast.id);
    }
  }

  // The close button sits on a clickable card, the click must not toggle it too
  onClose(event: Event, toast: Toast): void {
    event.stopPropagation();
    this.toastService.dismiss(toast.id);
  }

  onCloseGroup(event: Event, group: string | undefined): void {
    event.stopPropagation();
    if (group) {
      this.toastService.dismissGroup(group);
    }
  }

  private color(item: { type: ToastType, color?: string }): string {
    return item.color || this.COLORS[item.type];
  }

  private icon(item: { type: ToastType }): string {
    return this.ICONS[item.type];
  }

  private buildStack(toasts: Toast[]): ToastEntry[] {
    const entries: ToastEntry[] = [];
    const doneGroups = new Set<string>();
    for (const toast of toasts) {
      const groupName = toast.group;
      const group = groupName ? this.toastService.getGroup(groupName) : undefined;
      if (!groupName || !group) {
        entries.push(this.toastEntry(toast));
        continue;
      }
      if (doneGroups.has(groupName)) {
        continue;
      }
      doneGroups.add(groupName);
      // the whole group goes where its newest toast is
      const members = toasts.filter((t) => t.group === groupName);
      if (members.length <= group.collapseAfter) {
        entries.push(...members.map((t) => this.toastEntry(t)));
        continue;
      }
      const expanded = this.toastService.isExpanded(groupName);
      const visible = expanded ? members : members.slice(0, group.visibleWhenCollapsed);
      const hidden = expanded ? [] : members.slice(group.visibleWhenCollapsed);
      const summary = group.summary(members, hidden, expanded);
      entries.push(...visible.map((t) => this.toastEntry(t)), {
        key: 'g' + groupName,
        group: groupName,
        summary,
        expanded,
        icon: this.icon(summary),
        color: this.color(summary)
      });
    }
    return entries;
  }

  private toastEntry(toast: Toast): ToastEntry {
    return {key: 't' + toast.id, toast, icon: this.icon(toast), color: this.color(toast)};
  }
}
