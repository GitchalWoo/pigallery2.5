import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {BsModalService} from 'ngx-bootstrap/modal';
import {provideIcons} from '@ng-icons/core';
import {ionPlayOutline, ionStopOutline} from '@ng-icons/ionicons';
import {JobButtonComponent} from './job-button.settings.component';
import {ScheduledJobsService} from '../../scheduled-jobs.service';
import {NotificationService} from '../../../../model/notification.service';
import {BackendtextService} from '../../../../model/backendtext.service';
import {JobDTOUtils} from '../../../../../../common/entities/job/JobDTO';
import {JobProgressStates, type OnTimerJobProgressDTO} from '../../../../../../common/entities/job/JobProgressDTO';
import {provideZonelessTesting, rendered} from '../../../../../testing/zoneless';

// Phase 2 of ZONELESS_MIGRATION_PLAN.md: the job button follows the polled progress by itself
describe('JobButtonComponent without Zone.js', () => {
  const defaultConfig = {indexChangesOnly: true};
  let jobsService: {
    progress: ReturnType<typeof signal<Record<string, OnTimerJobProgressDTO>>>,
    jobStartingStopping: ReturnType<typeof signal<Record<string, boolean>>>,
    getDefaultConfig: (name: string) => Record<string, unknown> | null,
  };

  const progress = (state: JobProgressStates, config: Record<string, unknown> = defaultConfig) => ({
    [JobDTOUtils.getHashName('Indexing', config)]: {state} as OnTimerJobProgressDTO,
  });

  beforeEach(() => {
    jobsService = {
      progress: signal({}),
      jobStartingStopping: signal({}),
      getDefaultConfig: () => defaultConfig,
    };
    TestBed.configureTestingModule({
      imports: [JobButtonComponent],
      providers: [
        provideZonelessTesting(),
        {provide: ScheduledJobsService, useValue: jobsService},
        {provide: NotificationService, useValue: {}},
        {provide: BsModalService, useValue: {}},
        {provide: BackendtextService, useValue: {getJobName: (n: string) => n}},
        provideIcons({ionPlayOutline, ionStopOutline}),
      ],
    });
  });

  const render = (config?: Record<string, unknown>) => {
    const fixture = TestBed.createComponent(JobButtonComponent);
    fixture.componentRef.setInput('jobName', 'Indexing');
    if (config) {
      fixture.componentRef.setInput('config', config);
    }
    return fixture;
  };

  it('switches between run and cancel as polls arrive', async () => {
    const fixture = render();
    let element = await rendered(fixture);
    expect(element.textContent).toContain('Run now');

    jobsService.progress.set(progress(JobProgressStates.running));
    element = await rendered(fixture);
    expect(element.textContent).toContain('Cancel');
    expect(element.querySelector('button')!.disabled).toBe(false);

    jobsService.progress.set(progress(JobProgressStates.finished));
    element = await rendered(fixture);
    expect(element.textContent).toContain('Run now');
  });

  it('is disabled while its start or stop request is on its way', async () => {
    const fixture = render();
    let element = await rendered(fixture);
    expect(element.querySelector('button')!.disabled).toBe(false);
    jobsService.jobStartingStopping.set({Indexing: true});
    element = await rendered(fixture);
    expect(element.querySelector('button')!.disabled).toBe(true);

    jobsService.jobStartingStopping.set({});
    element = await rendered(fixture);
    expect(element.querySelector('button')!.disabled).toBe(false);
  });

  it('looks the progress up by the current values of a config edited in place', () => {
    const config = {indexChangesOnly: true};
    const component = render(config).componentInstance;
    jobsService.progress.set(progress(JobProgressStates.running, {indexChangesOnly: false}));
    expect(component.Running).toBe(false);

    config.indexChangesOnly = false;
    expect(component.Running).toBe(true);
  });
});
