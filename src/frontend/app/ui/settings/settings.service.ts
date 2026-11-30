import {Injectable} from '@angular/core';
import {BehaviorSubject, first} from 'rxjs';
import {NetworkService} from '../../model/network/network.service';

import {WebConfig} from '../../../../common/config/private/WebConfig';
import {WebConfigClassBuilder} from 'typeconfig/src/decorators/builders/WebConfigClassBuilder';
import {ConfigPriority, type TAGS} from '../../../../common/config/public/ClientConfig';
import {CookieNames} from '../../../../common/CookieNames';
import {CookieHelper} from '../../model/cookie.helper';
import {DefaultsJobs} from '../../../../common/entities/job/JobDTO';
import {type StatisticDTO} from '../../../../common/entities/settings/StatisticDTO';
import {ScheduledJobsService} from './scheduled-jobs.service';
import {type IWebConfigClassPrivate} from 'typeconfig/src/decorators/class/IWebConfigClass';


export enum ConfigStyle {
  full = 1, compact
}


@Injectable()
export class SettingsService {
  public configPriority = ConfigPriority.basic;
  public configStyle = ConfigStyle.full;
  public settings: BehaviorSubject<IWebConfigClassPrivate<TAGS> & WebConfig>;
  private fetchingSettings = false;
  public statistic: BehaviorSubject<StatisticDTO | null>;

  constructor(private networkService: NetworkService,
              private jobsService: ScheduledJobsService) {
    this.statistic = new BehaviorSubject<StatisticDTO | null>(null);
    this.settings = new BehaviorSubject<IWebConfigClassPrivate<TAGS> & WebConfig>(WebConfigClassBuilder.attachPrivateInterface(new WebConfig()));
    this.getSettings().catch(console.error);

    const configPriority = CookieHelper.get(CookieNames.configPriority);
    if (configPriority !== null) {
      this.configPriority = parseInt(configPriority);
    }
    const configStyle = CookieHelper.get(CookieNames.configStyle);
    if (configStyle !== null) {
      this.configStyle = parseInt(configStyle);
    }


    this.settings.pipe(first()).subscribe(() => {
      this.loadStatistic();
    });
    this.jobsService.onJobFinish.subscribe((jobName: string) => {
      if (
          jobName === DefaultsJobs[DefaultsJobs.Indexing] ||
          jobName === DefaultsJobs[DefaultsJobs['Gallery Reset']]
      ) {
        this.loadStatistic();
      }
    });

  }

  public async getSettings(): Promise<void> {
    if (this.fetchingSettings === true) {
      return;
    }
    this.fetchingSettings = true;
    try {
      const wcg = WebConfigClassBuilder.attachPrivateInterface<WebConfig, TAGS>(new WebConfig());
      wcg.load(
          await this.networkService.getJson<Promise<WebConfig>>('/settings')
      );
      this.settings.next(wcg);
    } catch (e) {
      console.error(e);
    }
    this.fetchingSettings = false;
  }


  public updateSettings(settings: Record<string, unknown>, settingsPath: string): Promise<void> {
    return this.networkService.putJson('/settings', {settings, settingsPath});
  }

  configSetupChanged(): void {
    // save it for some years
    CookieHelper.set(CookieNames.configPriority, this.configPriority.toString(), 365 * 50);
    // save it for some years
    CookieHelper.set(CookieNames.configStyle, this.configStyle.toString(), 365 * 50);
  }

  async loadStatistic(): Promise<void> {
    this.statistic.next(
        await this.networkService.getJson<StatisticDTO>('/admin/statistic')
    );
  }
}
