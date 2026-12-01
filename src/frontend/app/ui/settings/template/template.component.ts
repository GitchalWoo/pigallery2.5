import {Component, computed, input, type OnDestroy, type OnInit, signal, untracked, viewChild, ChangeDetectionStrategy} from '@angular/core';
import {AuthenticationService} from '../../../model/network/authentication.service';
import {NavigationService} from '../../../model/navigation.service';
import {NotificationService} from '../../../model/notification.service';
import {ConfigStyle, SettingsService} from '../settings.service';
import {WebConfig} from '../../../../../common/config/private/WebConfig';
import {type JobProgressDTO} from '../../../../../common/entities/job/JobProgressDTO';
import {JobDTOUtils} from '../../../../../common/entities/job/JobDTO';
import {ScheduledJobsService} from '../scheduled-jobs.service';
import {FormsModule, NgForm} from '@angular/forms';
import {Subscription} from 'rxjs';
import {ConfigPriority, type TAGS} from '../../../../../common/config/public/ClientConfig';
import {type IWebConfigClassPrivate} from 'typeconfig/src/decorators/class/IWebConfigClass';
import {Utils} from '../../../../../common/Utils';
import {UserRoles} from '../../../../../common/entities/UserDTO';
import {WebConfigClassBuilder} from 'typeconfig/web';
import {type ISettingsComponent} from './ISettingsComponent';
import {CustomSettingsEntries} from './CustomSettingsEntries';
import {NgIconComponent} from '@ng-icons/core';
import {NgTemplateOutlet} from '@angular/common';
import {SettingsEntryComponent} from './settings-entry/settings-entry.component';
import {JobButtonComponent} from '../workflow/button/job-button.settings.component';
import {JobProgressComponent} from '../workflow/progress/job-progress.settings.component';
import {ExtensionInstallerService} from '../extension-installer/extension-installer.service';
import {errorMessage} from '../../../../../common/entities/Error';


import type {RecursiveState, StatefulConfig} from './RecursiveState';

type ConfigState = RecursiveState & {value: StatefulConfig};

@Component({
  selector: 'app-settings-template',
  templateUrl: './template.component.html',
  styleUrls: ['./template.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [FormsModule, NgIconComponent, NgTemplateOutlet, SettingsEntryComponent, JobButtonComponent, JobProgressComponent]
})
export class TemplateComponent implements OnInit, OnDestroy, ISettingsComponent {

  readonly ConfigPath = input<string>('');

  readonly form = viewChild.required<NgForm>('settingsForm');

  public readonly inProgress = signal(false);
  public readonly error = signal<string | null>(null);
  public readonly changed = signal(false);
  /**
   * An instrumented clone of this card's part of the loaded settings.
   * The form edits it in place; it is built again only when the settings are loaded again.
   */
  public readonly states = computed<ConfigState>(() => {
    const settings = this.settingsService.settings().clone() as IWebConfigClassPrivate<TAGS> & WebConfig;
    const configPath = this.ConfigPath();
    const states = configPath ?
      settings.__state[configPath] as ConfigState :
      {value: settings as unknown as StatefulConfig, isConfigType: true, type: WebConfig} as ConfigState;
    untracked(() => this.instrument(states, null));
    return states;
  });
  public readonly icon = computed(() => this.states().tags?.uiIcon);
  public readonly nestedConfigs = computed(() => {
    const states = this.states();
    const nested: { id: string, name?: string, visible: () => boolean, icon?: string }[] = [];
    for (const key of this.getKeys(states)) {
      const st = states.value.__state[key];
      if (st.isConfigType && st.tags?.uiIcon) {
        nested.push({
          id: this.ConfigPath() + '.' + key,
          name: st.tags?.name,
          icon: st.tags?.uiIcon,
          visible: () => !(st.shouldHide && st.shouldHide())
        });
      }
    }
    return nested;
  });
  public readonly ConfigStyle = ConfigStyle;
  protected readonly name = computed(() => this.states().tags?.name || this.ConfigPath());
  private subscription: Subscription | null = null;
  private changeCheck: number | undefined;

  constructor(
    protected authService: AuthenticationService,
    private navigation: NavigationService,
    protected notification: NotificationService,
    public settingsService: SettingsService,
    public jobsService: ScheduledJobsService,
    private extensionService: ExtensionInstallerService,
  ) {
  }

  get Name(): string {
    return this.changed() ? this.name() + '*' : this.name();
  }

  get Changed(): boolean {
    return this.changed();
  }

  get HasAvailableSettings(): boolean {
    const states = this.states();
    return !states.shouldHide || !states.shouldHide();
  }

  getSaveTitle(isFormInvalid: boolean): string {
    if (isFormInvalid) {
      return $localize`Can't save: invalid form.`;
    }
    if (!this.changed()) {
      return $localize`Can't save: not changed.`;
    }
    if (this.inProgress()) {
      return $localize`Can't save: saving in progress.`;
    }
    return $localize`Click to save.`;
  }

  ngOnInit(): void {

    if (
      !this.authService.isAuthenticated() ||
      (this.authService.user()?.role ?? 0) < UserRoles.Admin
    ) {
      this.navigation.toLogin();
      return;
    }
    this.getSettings();
    this.jobsService.subscribeToProgress();

    // TODO: fix after this issue is fixed: https://github.com/angular/angular/issues/24818
    this.subscription = this.form().valueChanges!.subscribe(() => {
      this.onOptionChange();
    });


  }

  ngOnDestroy(): void {
    window.clearTimeout(this.changeCheck);
    if (this.subscription != null) {
      this.jobsService.unsubscribeFromProgress();
      this.subscription.unsubscribe();
    }
  }

  /** Adds the UI helpers (shouldHide, onChange, the original value) to every state of the tree. */
  private instrument(st: RecursiveState, parent: RecursiveState | null): void {
    const shouldHide = (state: RecursiveState) => {
      return () => {
        if (state.volatile) {
          return true;
        }

        if (state.tags &&
          ((state.tags.relevant && !state.tags.relevant(parent?.value))
            || state.tags.secret)) {
          return true;
        }

        // if all sub elements are hidden, hide the parent too.
        if (state.isConfigType) {
          const children = (state.value as StatefulConfig)?.__state;
          if (children && Object.values(children).every(child => child.shouldHide?.())) {
            return true;
          }
        }

        const forcedVisibility = !((state.tags?.priority ?? ConfigPriority.basic) > this.settingsService.configPriority() ||
          //if this value should not change in Docker, lets hide it
          (this.settingsService.configPriority() === ConfigPriority.basic &&
            state.tags?.dockerSensitive && this.settingsService.settings().Environment.isDocker));

        if (state.isConfigArrayType) {
          const values = state.value as StatefulConfig[] | undefined;
          const defaults = state.default as Record<string, unknown>[] | undefined;
          const list = values ?? [];
          for (let i = 0; i < list.length; ++i) {
            for (const k of Object.keys(list[i].__state)) {
              if (!Utils.equalsFilter(
                list[i]?.__state[k]?.value,
                defaults?.[i]?.[k],
                ['default', '__propPath', '__created', '__prototype', '__rootConfig'])) {

                return false;
              }
            }
          }
          return !forcedVisibility;
        }


        return (!forcedVisibility &&
          Utils.equalsFilter(state.value, state.default,
            ['__propPath', '__created', '__prototype', '__rootConfig']) &&
          Utils.equalsFilter(state.original, state.default,
            ['__propPath', '__created', '__prototype', '__rootConfig']));
      };
    };

    st.shouldHide = shouldHide(st);
    st.onChange = this.onOptionChange;
    st.rootConfig = parent?.value as StatefulConfig | undefined;
    if (typeof st.value !== 'undefined') {
      st.original = Utils.clone(st.value);
    }

    if (st.isConfigType && st.value) {
      const children = (st.value as StatefulConfig).__state;
      for (const child of Object.values(children)) {
        this.instrument(child, st);
      }
    }
    if (st.isConfigArrayType && st.value) {
      for (const entry of st.value as StatefulConfig[]) {
        for (const child of Object.values(entry.__state)) {
          this.instrument(child, st);
        }
      }
    }
  }

  onOptionChange = () => {
    window.clearTimeout(this.changeCheck);
    this.changeCheck = window.setTimeout(() => {
      const settingsSame = (value: unknown): boolean => {
        if (!value || typeof value !== 'object') {
          return true;
        }
        const state = value as RecursiveState;
        if (typeof state.original === 'object') {
          return Utils.equalsFilter(state.value, state.original,
            ['__propPath', '__created', '__prototype', '__rootConfig', '__state']);
        }
        if (typeof state.original !== 'undefined') {
          return state.value === state.original;
        }

        return Object.values(state).every(settingsSame);
      };

      this.changed.set(!settingsSame(this.states()));
    }, 0);
  };

  public reset(): void {
    this.getSettings();
  }

  /**
   * main template should list it
   * @param c
   */
  isExpandableConfig(c: RecursiveState) {
    return c.isConfigType && !CustomSettingsEntries.iS(c);
  }

  isExpandableArrayConfig(c: RecursiveState) {
    return c.isConfigArrayType && !CustomSettingsEntries.iS(c);
  }

  public async save(): Promise<boolean> {
    this.inProgress.set(true);
    this.error.set('');
    try {
      const state = WebConfigClassBuilder.attachInterface(this.states().value).toJSON();
      await this.settingsService.updateSettings(state, this.ConfigPath());
      await this.getSettings();
      this.notification.success(
        this.Name + ' ' + $localize`settings saved`,
        $localize`Success`
      );
      this.inProgress.set(false);
      return true;
    } catch (err) {
      console.error(err);
      if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string' && err.message) {
        this.error.set(err.message);
      }
    }

    this.inProgress.set(false);
    return false;
  }

  getKeys(states: ConfigState): string[] {
    if (states.keys) {
      return states.keys;
    }
    if (!states.value) {
      return [];
    }
    const s = states.value.__state;
    const keys = Object.keys(s).sort((a, b) => {
      if ((this.isExpandableConfig(s[a]) || s[a].isConfigArrayType) !== (this.isExpandableConfig(s[b]) || s[b].isConfigArrayType)) {
        if (this.isExpandableConfig(s[a]) || s[a].isConfigArrayType) {
          return 1;
        } else {
          return -1;
        }
      }
      if (s[a].tags?.priority !== s[b].tags?.priority) {
        return (s[a].tags?.priority as number) - (s[b].tags?.priority as number); // NaN (equal) without a priority
      }

      if (a === 'enabled' && b !== 'enabled') {
        return -1;
      } else if (b === 'enabled') {
        return 1;
      }
      return (s[a].tags?.name as string || a).localeCompare(s[b].tags?.name || b);
    });
    states.keys = keys;
    return states.keys;
  }

  getProgress(uiJob: { job: string, config?: Record<string, unknown> }): JobProgressDTO {
    const config = uiJob.config ?? this.jobsService.getDefaultConfig(uiJob.job) ?? {};
    return this.jobsService.progress()[JobDTOUtils.getHashName(uiJob.job, config)];
  }

  protected isExtension(c: ConfigState): boolean {
    const path = c?.value?.__propPath;
    return !!path && path.substring(0, path.lastIndexOf('.')) === 'Extensions.extensions';
  }

  protected async removeExtension(c: ConfigState): Promise<void> {
    const extensionPath = c.value.__state['path'].value as string;
    try {
      this.inProgress.set(true);
      await this.extensionService.deleteExtension(extensionPath);
      await this.settingsService.getSettings();
      this.notification.success(
        $localize`Extension deleted successfully`,
        $localize`Success`
      );
    } catch (err) {
      console.error(err);
      this.notification.error($localize`Failed to delete extension`, errorMessage(err));
    } finally {
      this.inProgress.set(false);
    }
  }


  protected async reloadExtension(c: ConfigState): Promise<void> {
    const extensionPath = c.value.__state['path'].value as string;
    try {
      this.inProgress.set(true);
      await this.extensionService.reloadExtension(extensionPath);
      await this.settingsService.getSettings();
      this.notification.success(
        $localize`Extension reloaded successfully`,
        $localize`Success`
      );
    } catch (err) {
      console.error(err);
      this.notification.error($localize`Failed to reload extension`, errorMessage(err));
    } finally {
      this.inProgress.set(false);
    }
  }

  private async getSettings(): Promise<void> {
    await this.settingsService.getSettings();
    this.changed.set(false);
  }
}
