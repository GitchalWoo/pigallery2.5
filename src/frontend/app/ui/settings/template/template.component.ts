import {Component, Input, type OnChanges, type OnDestroy, type OnInit, ViewChild, ChangeDetectionStrategy} from '@angular/core';
import {AuthenticationService} from '../../../model/network/authentication.service';
import {NavigationService} from '../../../model/navigation.service';
import {NotificationService} from '../../../model/notification.service';
import {ConfigStyle, SettingsService} from '../settings.service';
import {WebConfig} from '../../../../../common/config/private/WebConfig';
import {type JobProgressDTO} from '../../../../../common/entities/job/JobProgressDTO';
import {JobDTOUtils} from '../../../../../common/entities/job/JobDTO';
import {ScheduledJobsService} from '../scheduled-jobs.service';
import {FormsModule, UntypedFormControl} from '@angular/forms';
import {Subscription} from 'rxjs';
import {type IWebConfigClassPrivate} from 'typeconfig/src/decorators/class/IWebConfigClass';
import {ConfigPriority, type TAGS} from '../../../../../common/config/public/ClientConfig';
import {Utils} from '../../../../../common/Utils';
import {UserRoles} from '../../../../../common/entities/UserDTO';
import {WebConfigClassBuilder} from 'typeconfig/web';
import {type ISettingsComponent} from './ISettingsComponent';
import {CustomSettingsEntries} from './CustomSettingsEntries';
import {NgIconComponent} from '@ng-icons/core';
import { AsyncPipe, NgTemplateOutlet } from '@angular/common';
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
  imports: [FormsModule, NgIconComponent, NgTemplateOutlet, SettingsEntryComponent, JobButtonComponent, JobProgressComponent, AsyncPipe]
})
export class TemplateComponent implements OnInit, OnChanges, OnDestroy, ISettingsComponent {

  public icon?: string;
  @Input() ConfigPath!: string;
  nestedConfigs: { id: string, name?: string, visible: () => boolean, icon?: string }[] = [];

  @ViewChild('settingsForm', {static: true})
  form!: UntypedFormControl;


  public inProgress = false;
  public error: string | null = null;
  public changed = false;
  public states: ConfigState = {} as ConfigState;
  public readonly ConfigStyle = ConfigStyle;
  protected name!: string; // set by ngOnChanges()
  protected sliceFN?: (s: IWebConfigClassPrivate<TAGS> & WebConfig) => ConfigState;
  private subscription: Subscription | null = null;
  private settingsSubscription: Subscription | null = null;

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
    return this.changed ? this.name + '*' : this.name;
  }

  get Changed(): boolean {
    return this.changed;
  }

  get HasAvailableSettings(): boolean {
    return !this.states?.shouldHide || !this.states?.shouldHide();
  }

  getSaveTitle(isFormValid: boolean): string {
    if (isFormValid) {
      return $localize`Can't save: invalid form.`;
    }
    if (!this.changed) {
      return $localize`Can't save: not changed.`;
    }
    if (this.inProgress) {
      return $localize`Can't save: saving in progress.`;
    }
    return $localize`Click to save.`;
  }

  ngOnChanges(): void {
    if (!this.ConfigPath) {
      this.setSliceFN(c => ({value: c as unknown as StatefulConfig, isConfigType: true, type: WebConfig}));
    } else {
      this.setSliceFN(c => c.__state[this.ConfigPath] as ConfigState);
    }
    this.name = this.states.tags?.name || this.ConfigPath;
    this.nestedConfigs = [];
    for (const key of this.getKeys(this.states)) {
      if (this.states.value.__state[key].isConfigType &&
        this.states?.value.__state[key].tags?.uiIcon) {
        this.nestedConfigs.push({
          id: this.ConfigPath + '.' + key,
          name: this.states?.value.__state[key].tags?.name,
          icon: this.states?.value.__state[key].tags?.uiIcon,
          visible: () => !(this.states.value.__state[key].shouldHide && this.states.value.__state[key].shouldHide())
        });
      }
    }

  }

  ngOnInit(): void {

    if (
      !this.authService.isAuthenticated() ||
      (this.authService.user.value?.role ?? 0) < UserRoles.Admin
    ) {
      this.navigation.toLogin();
      return;
    }
    this.getSettings();
    this.jobsService.subscribeToProgress();

    // TODO: fix after this issue is fixed: https://github.com/angular/angular/issues/24818
    this.subscription = this.form.valueChanges.subscribe(() => {
      this.onOptionChange();
    });


  }

  ngOnDestroy(): void {
    if (this.subscription != null) {
      this.jobsService.unsubscribeFromProgress();
      this.subscription.unsubscribe();
    }
    if (this.settingsSubscription != null) {
      this.settingsSubscription.unsubscribe();
    }
  }

  setSliceFN(sliceFN?: (s: IWebConfigClassPrivate<TAGS> & WebConfig) => ConfigState) {
    if (sliceFN) {
      this.sliceFN = sliceFN;
      this.settingsSubscription = this.settingsService.settings.subscribe(
        this.onNewSettings
      );
    }
  }

  onNewSettings = (s: IWebConfigClassPrivate<TAGS> & WebConfig) => {
    this.states = this.sliceFN!(s.clone()); // set by setSliceFN() before it subscribes

    const instrument = (st: RecursiveState, parent: RecursiveState | null) => {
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

          const forcedVisibility = !((state.tags?.priority ?? ConfigPriority.basic) > this.settingsService.configPriority ||
            //if this value should not change in Docker, lets hide it
            (this.settingsService.configPriority === ConfigPriority.basic &&
              state.tags?.dockerSensitive && this.settingsService.settings.value.Environment.isDocker));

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
          instrument(child, st);
        }
      }
      if (st.isConfigArrayType && st.value) {
        for (const entry of st.value as StatefulConfig[]) {
          for (const child of Object.values(entry.__state)) {
            instrument(child, st);
          }
        }
      }
    };

    instrument(this.states, null);
    this.icon = this.states.tags?.uiIcon;
  };

  onOptionChange = () => {
    setTimeout(() => {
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

      this.changed = !settingsSame(this.states);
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
    this.inProgress = true;
    this.error = '';
    try {
      const state = WebConfigClassBuilder.attachInterface(this.states.value).toJSON();
      await this.settingsService.updateSettings(state, this.ConfigPath);
      await this.getSettings();
      this.notification.success(
        this.Name + ' ' + $localize`settings saved`,
        $localize`Success`
      );
      this.inProgress = false;
      return true;
    } catch (err) {
      console.error(err);
      if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string' && err.message) {
        this.error = err.message;
      }
    }

    this.inProgress = false;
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
    return this.jobsService.progress.value[JobDTOUtils.getHashName(uiJob.job, config)];
  }

  protected isExtension(c: ConfigState): boolean {
    const path = c?.value?.__propPath;
    return !!path && path.substring(0, path.lastIndexOf('.')) === 'Extensions.extensions';
  }

  protected async removeExtension(c: ConfigState): Promise<void> {
    const extensionPath = c.value.__state['path'].value as string;
    try {
      this.inProgress = true;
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
      this.inProgress = false;
    }
  }


  protected async reloadExtension(c: ConfigState): Promise<void> {
    const extensionPath = c.value.__state['path'].value as string;
    try {
      this.inProgress = true;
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
      this.inProgress = false;
    }
  }

  private async getSettings(): Promise<void> {
    await this.settingsService.getSettings();
    this.changed = false;
  }
}
