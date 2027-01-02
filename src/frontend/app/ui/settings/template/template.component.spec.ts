import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {WebConfigClassBuilder} from 'typeconfig/web';
import {type IWebConfigClassPrivate} from 'typeconfig/src/decorators/class/IWebConfigClass';
import {TemplateComponent} from './template.component';
import {ConfigStyle, SettingsService} from '../settings.service';
import {ScheduledJobsService} from '../scheduled-jobs.service';
import {AuthenticationService} from '../../../model/network/authentication.service';
import {NavigationService} from '../../../model/navigation.service';
import {NotificationService} from '../../../model/notification.service';
import {ExtensionInstallerService} from '../extension-installer/extension-installer.service';
import {WebConfig} from '../../../../../common/config/private/WebConfig';
import {ConfigPriority, type TAGS} from '../../../../../common/config/public/ClientConfig';

// Adapted from upstream 28994f9b (#1244)
describe('TemplateComponent', () => {
  type Settings = IWebConfigClassPrivate<TAGS> & WebConfig;

  const createSettings = (authenticationRequired: boolean): Settings => {
    const wc = WebConfigClassBuilder.attachPrivateInterface<WebConfig, TAGS>(new WebConfig());
    wc.load({Users: {authenticationRequired}} as unknown as WebConfig);
    return wc;
  };

  // the Users card's values, as the form edits them
  const users = (states: {value: unknown}) => states.value as {authenticationRequired: boolean};

  const setUp = (configPath: string) => {
    const settingsService = {
      settings: signal<Settings>(createSettings(true)),
      configPriority: signal(ConfigPriority.underTheHood),
      configStyle: signal(ConfigStyle.full),
      getSettings: vi.fn().mockResolvedValue(undefined),
    };
    TestBed.configureTestingModule({
      imports: [TemplateComponent],
      providers: [
        {provide: SettingsService, useValue: settingsService},
        {provide: ScheduledJobsService, useValue: {progress: signal({}), getDefaultConfig: vi.fn()}},
        {provide: AuthenticationService, useValue: {isAuthenticated: () => false}},
        {provide: NavigationService, useValue: {toLogin: vi.fn()}},
        {provide: NotificationService, useValue: {}},
        {provide: ExtensionInstallerService, useValue: {}},
      ]
    });
    // only the derived state is tested here, not the settings UI
    TestBed.overrideComponent(TemplateComponent, {set: {template: '<form #settingsForm="ngForm"></form>'}});
    const fixture = TestBed.createComponent(TemplateComponent);
    fixture.componentRef.setInput('ConfigPath', configPath);
    return {component: fixture.componentInstance, fixture, settingsService};
  };

  it('derives the states from a clone of the current settings', () => {
    const {component, settingsService} = setUp('Users');
    const states = component.states();

    expect(users(states).authenticationRequired).toBe(true);
    expect(states.value).not.toBe(settingsService.settings().Users);
    // cached while the settings do not change, so in-place edits of the form stay
    users(states).authenticationRequired = false;
    expect(component.states()).toBe(states);
    expect(settingsService.settings().Users.authenticationRequired).toBe(true);
  });

  it('derives the states again when the settings are loaded again', () => {
    const {component, settingsService} = setUp('Users');
    const oldStates = component.states();
    users(oldStates).authenticationRequired = true;

    settingsService.settings.set(createSettings(false));

    const newStates = component.states();
    expect(newStates).not.toBe(oldStates);
    expect(users(newStates).authenticationRequired).toBe(false);
    // the dropped states are not touched any more
    expect(users(oldStates).authenticationRequired).toBe(true);
  });

  it('derives the name, icon and nested configs from the config path', () => {
    const {component, fixture} = setUp('Users');
    expect(component.Name).toBe('Users');
    expect(component.icon()).toBe('ionPersonOutline');
    expect(component.nestedConfigs().map(n => n.id)).toEqual(['Users.cloudflareAccess', 'Users.oidc']);

    fixture.componentRef.setInput('ConfigPath', 'Database');
    expect(component.states().value.__state['dbFolder']).toBeDefined();
    expect(component.Name).toBe('Database');
    expect(component.icon()).toBe('ionServerOutline');
  });

  it('marks the name of a changed card and resets it on reload', async () => {
    vi.useFakeTimers();
    try {
      const {component} = setUp('Users');
      users(component.states()).authenticationRequired = false;
      component.onOptionChange();
      await vi.advanceTimersByTimeAsync(0);
      expect(component.Changed).toBe(true);
      expect(component.Name).toBe('Users*');

      component.reset();
      await vi.advanceTimersByTimeAsync(0);
      expect(component.Changed).toBe(false);
      expect(component.Name).toBe('Users');
    } finally {
      vi.useRealTimers();
    }
  });
});
