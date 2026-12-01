import {TestBed} from '@angular/core/testing';
import {BsModalService} from 'ngx-bootstrap/modal';
import {provideIcons} from '@ng-icons/core';
import {ionCheckmarkOutline, ionPulseOutline, ionResizeOutline, ionTimeOutline} from '@ng-icons/ionicons';
import {JobProgressComponent} from './job-progress.settings.component';
import {BackendtextService} from '../../../../model/backendtext.service';
import {type JobProgressDTO, JobProgressStates} from '../../../../../../common/entities/job/JobProgressDTO';
import {provideZonelessTesting, rendered} from '../../../../../testing/zoneless';

// Adapted from upstream 2cacf685 (#1246)
describe('JobProgressComponent', () => {
  const createProgress = (state: JobProgressStates): JobProgressDTO => ({
    jobName: 'Indexing',
    HashName: 'Indexing',
    state,
    logs: [],
    steps: {all: 10, processed: 2, skipped: 2},
    time: {start: 1000, end: 3000}
  });

  const setUp = (progress: JobProgressDTO, template?: string) => {
    TestBed.configureTestingModule({
      imports: [JobProgressComponent],
      providers: [
        provideZonelessTesting(),
        {provide: BsModalService, useValue: null},
        {provide: BackendtextService, useValue: {getJobName: (n: string) => 'name of ' + n}},
        provideIcons({ionCheckmarkOutline, ionPulseOutline, ionResizeOutline, ionTimeOutline}),
      ]
    });
    if (template !== undefined) {
      TestBed.overrideComponent(JobProgressComponent, {set: {template, imports: []}});
    }
    const fixture = TestBed.createComponent(JobProgressComponent);
    fixture.componentRef.setInput('progress', progress);
    return {component: fixture.componentInstance, fixture};
  };

  it('derives the state of a running job', async () => {
    const {component, fixture} = setUp(createProgress(JobProgressStates.running), '');
    await rendered(fixture);
    expect(component.Running).toBe(true);
    expect(component.Stopped).toBe(false);
    expect(component.State).toBe('running');
    expect(component.Name).toBe('name of Indexing');
    expect(component.ProgressTitle).toBe('processed:2 + skipped:2 / all:10');
    // (end - start) / processed * (all - skipped)
    expect(component.TimeAll).toBe(8000);
    // from the end of the last poll (2 s in), counted up every second
    expect([2000, 3000]).toContain(component.TimeElapsed);
    fixture.destroy();
  });

  it('shows a new progress without being told to', async () => {
    const {fixture} = setUp(createProgress(JobProgressStates.running));
    let element = await rendered(fixture);
    expect(element.querySelector('[title="Status"]')).toBeNull();

    fixture.componentRef.setInput('progress', createProgress(JobProgressStates.finished));
    element = await rendered(fixture);
    expect(element.querySelector('[title="Status"]')!.textContent).toContain('finished');
    fixture.destroy();
  });
});
