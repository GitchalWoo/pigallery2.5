import {Component, computed, input, output, TemplateRef, ChangeDetectionStrategy} from '@angular/core';
import {JobProgressStates, type OnTimerJobProgressDTO,} from '../../../../../../common/entities/job/JobProgressDTO';
import {ScheduledJobsService} from '../../scheduled-jobs.service';
import {NotificationService} from '../../../../model/notification.service';
import {JobDTOUtils} from '../../../../../../common/entities/job/JobDTO';
import {BackendtextService} from '../../../../model/backendtext.service';
import {BsModalRef,BsModalService} from 'ngx-bootstrap/modal';
import {ConfigStyle} from '../../settings.service';

import { NgIconComponent } from '@ng-icons/core';

@Component({
    selector: 'app-settings-job-button',
    templateUrl: './job-button.settings.component.html',
    styleUrls: ['./job-button.settings.component.css'],
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [NgIconComponent]
})
export class JobButtonComponent {
  readonly jobName = input.required<string>();
  readonly config = input<Record<string, unknown>>();
  readonly shortName = input(false);
  readonly disabled = input(false);
  readonly soloRun = input(false);
  readonly allowParallelRun = input(false);
  readonly danger = input(false);
  JobProgressStates = JobProgressStates;
  readonly jobError = output<string>();
  readonly startingStopping = computed(() => !!this.jobsService.jobStartingStopping()[this.jobName()]);
  private modalRef: BsModalRef | null = null;

  constructor(
    private notification: NotificationService,
    public jobsService: ScheduledJobsService,
    private modalService: BsModalService,
    public backendTextService: BackendtextService
  ) {
  }


  /**
   * The given config, else the job's default one once the available jobs are loaded.
   * Not a computed: the workflow form edits a schedule's config in place, and the
   * progress is looked up by a hash of its current values.
   */
  private get jobConfig(): Record<string, unknown> | undefined {
    return this.config() ?? this.jobsService.getDefaultConfig(this.jobName()) ?? undefined;
  }

  get Progress(): OnTimerJobProgressDTO | undefined {
    return this.jobsService.progress()[JobDTOUtils.getHashName(this.jobName(), this.jobConfig)];
  }

  get Running(): boolean {
    const state = this.Progress?.state;
    return state === JobProgressStates.running || state === JobProgressStates.cancelling;
  }

  public hideModal(): void {
    this.modalRef?.hide();
    this.modalRef = null;
  }

  public async openModal(template: TemplateRef<unknown>): Promise<void> {
    // if we show the button in short form (at the jobs settings),
    // we assume users know what they are doing,
    // so we do not show a confirm window.
    if (this.shortName()) {
      await this.start();
      return;
    }
    this.modalRef = this.modalService.show(template, {
      class: 'modal-lg',
    });
    document.body.style.paddingRight = '0px';
  }



  public async start(): Promise<boolean> {
    this.jobError.emit('');
    try {
      await this.jobsService.start(
        this.jobName(),
        this.jobConfig,
        this.soloRun(),
        this.allowParallelRun()
      );
      this.notification.success(
        $localize`Job started` +
        ': ' +
        this.backendTextService.getJobName(this.jobName())
      );
      return true;
    } catch (err) {
      console.log(err);
      if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string' && err.message) {
        this.jobError.emit(err.message);
      }
    }

    return false;
  }

  public async stop(): Promise<boolean> {
    this.jobError.emit('');
    try {
      await this.jobsService.stop(this.jobName());
      this.notification.info(
        $localize`Stopping job` +
        ': ' +
        this.backendTextService.getJobName(this.jobName())
      );
      return true;
    } catch (err) {
      console.error(err);
      if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string' && err.message) {
        this.jobError.emit(err.message);
      }
    }
    return false;
  }

  protected readonly ConfigStyle = ConfigStyle;
}



