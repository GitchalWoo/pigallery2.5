import {ViewportScroller} from '@angular/common';
import {Component, CUSTOM_ELEMENTS_SCHEMA, input, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {NgIconComponent} from '@ng-icons/core';
import {NotificationService} from '../../model/notification.service';
import {PiTitleService} from '../../model/pi-title.service';
import {FrameComponent} from '../frame/frame.component';
import {ScheduledJobsService} from '../settings/scheduled-jobs.service';
import {ConfigStyle, SettingsService} from '../settings/settings.service';
import {AdminComponent} from './admin.component';
import {TemplateComponent} from '../settings/template/template.component';
import {ConfigPriority} from '../../../../common/config/public/ClientConfig';
import {provideZonelessTesting, rendered} from '../../../testing/zoneless';

@Component({selector: 'app-frame', template: '<ng-content></ng-content>'})
class FrameStub {
  readonly shouldHideNavbar = true;
}

describe('AdminComponent build identity popover', () => {
  const hash = '0123456789abcdef0123456789abcdef01234567';
  const repository = 'https://github.com/GitchalWoo/pigallery2.5/';

  function render(commit?: string) {
    const settings = signal({
      Environment: {appVersion: 'pigallery2.5@01234567', buildCommitHash: commit, appVersionUrl: repository},
    });
    TestBed.configureTestingModule({
      providers: [
        {provide: ViewportScroller, useValue: {}},
        {provide: NotificationService, useValue: {countedNotifications: signal([])}},
        {provide: PiTitleService, useValue: {setTitle: vi.fn()}},
        {provide: SettingsService, useValue: {settings, configPriority: signal(1), configStyle: signal(ConfigStyle.compact)}},
      ],
    }).overrideComponent(AdminComponent, {
      remove: {imports: [FrameComponent, NgIconComponent], providers: [SettingsService, ScheduledJobsService]},
      add: {imports: [FrameStub], schemas: [CUSTOM_ELEMENTS_SCHEMA]},
    });
    const fixture = TestBed.createComponent(AdminComponent);
    fixture.componentInstance.configPaths.length = 0;
    fixture.detectChanges();
    return fixture;
  }

  it('keeps a full commit link accessible when focus moves from the version', async () => {
    const fixture = render(hash);
    const trigger = (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('.version');
    trigger!.focus();
    await fixture.whenStable();
    fixture.detectChanges();
    const link = (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('.version-popover a');
    expect(link!.href).toBe(repository + 'commit/' + hash);
    link!.focus();
    expect(document.activeElement).toBe(link);
    link!.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    fixture.detectChanges();
    expect(document.activeElement).toBe(trigger);
    expect((fixture.nativeElement as HTMLElement).querySelector('.version-popover')).toBeNull();
  });

  it('still shows the version when the build has no commit', async () => {
    const fixture = render();
    (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.version-area')!
      .dispatchEvent(new MouseEvent('mouseenter'));
    await fixture.whenStable();
    fixture.detectChanges();
    const panel = (fixture.nativeElement as HTMLElement).querySelector('.version-popover');
    expect(panel!.textContent).toContain('pigallery2.5@01234567');
    expect(panel!.querySelector('a')).toBeNull();
  });
});

// Phase 2 of ZONELESS_MIGRATION_PLAN.md: the admin page follows the settings service by itself
describe('AdminComponent without Zone.js', () => {
  it('shows the loaded version and the chosen mode', async () => {
    const settings = signal({Environment: {appVersion: '', appVersionUrl: ''}});
    const configPriority = signal(ConfigPriority.basic);
    TestBed.configureTestingModule({
      providers: [
        provideZonelessTesting(),
        {provide: ViewportScroller, useValue: {}},
        {provide: NotificationService, useValue: {countedNotifications: signal([])}},
        {provide: PiTitleService, useValue: {setTitle: vi.fn()}},
        {provide: SettingsService, useValue: {settings, configPriority, configStyle: signal(ConfigStyle.full)}},
      ],
    }).overrideComponent(AdminComponent, {
      remove: {imports: [FrameComponent, NgIconComponent], providers: [SettingsService, ScheduledJobsService]},
      add: {imports: [FrameStub], schemas: [CUSTOM_ELEMENTS_SCHEMA]},
    });
    const fixture = TestBed.createComponent(AdminComponent);
    fixture.componentInstance.configPaths.length = 0;
    let element = await rendered(fixture);
    expect(element.querySelector('.version')!.textContent).toContain('----');
    expect(element.querySelector('#config-priority')!.classList).toContain('btn-secondary');

    settings.set({Environment: {appVersion: 'pigallery2.5@01234567', appVersionUrl: ''}});
    configPriority.set(ConfigPriority.underTheHood);
    element = await rendered(fixture);
    expect(element.querySelector('.version')!.textContent).toContain('pigallery2.5@01234567');
    expect(element.querySelector('#config-priority')!.classList).not.toContain('btn-secondary');
    expect(element.querySelector('#config-priority')!.classList).toContain('btn-danger');
  });
});

@Component({selector: 'app-settings-template', template: '<ng-content></ng-content>'})
class SettingsCardStub {
  readonly ConfigPath = input('');
  readonly icon = signal('ionPersonOutline');
  readonly nestedConfigs = signal([{id: 'Users.oidc', name: 'OIDC', visible: () => true}]);
  readonly HasAvailableSettings = true;
  readonly Changed = false;
  get Name(): string {
    return 'Card ' + this.ConfigPath();
  }
}

describe('AdminComponent menu without Zone.js', () => {
  it('lists the settings cards once they are rendered', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideZonelessTesting(),
        {provide: ViewportScroller, useValue: {}},
        {provide: NotificationService, useValue: {countedNotifications: signal([])}},
        {provide: PiTitleService, useValue: {setTitle: vi.fn()}},
        {
          provide: SettingsService, useValue: {
            settings: signal({Environment: {appVersion: '', appVersionUrl: ''}}),
            configPriority: signal(ConfigPriority.basic), configStyle: signal(ConfigStyle.full)
          }
        },
      ],
    }).overrideComponent(AdminComponent, {
      remove: {imports: [FrameComponent, NgIconComponent, TemplateComponent], providers: [SettingsService, ScheduledJobsService]},
      add: {imports: [FrameStub, SettingsCardStub], schemas: [CUSTOM_ELEMENTS_SCHEMA]},
    });
    const fixture = TestBed.createComponent(AdminComponent);
    fixture.componentInstance.configPaths.splice(0, Infinity, 'Server', 'Database');
    const element = await rendered(fixture);
    const entries = [...element.querySelectorAll('.btn-settings-nav')].map(e => e.textContent!.trim());
    expect(entries).toEqual(['Card Server', 'OIDC', 'Card Database', 'OIDC']);
  });
});
