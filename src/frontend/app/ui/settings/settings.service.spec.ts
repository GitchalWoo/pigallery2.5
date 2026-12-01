import {Subject} from 'rxjs';
import {TestBed} from '@angular/core/testing';
import {SettingsService, ConfigStyle} from './settings.service';
import {NetworkService} from '../../model/network/network.service';
import {ScheduledJobsService} from './scheduled-jobs.service';
import {type StatisticDTO} from '../../../../common/entities/settings/StatisticDTO';
import {DefaultsJobs} from '../../../../common/entities/job/JobDTO';
import {ConfigPriority} from '../../../../common/config/public/ClientConfig';
import {CookieNames} from '../../../../common/CookieNames';
import {CookieHelper} from '../../model/cookie.helper';

// Adapted from upstream 28994f9b (#1244)
describe('SettingsService', () => {

  const setUp = () => {
    const statistic = {directories: 1, photos: 2} as StatisticDTO;
    const networkService = {
      getJson: vi.fn().mockImplementation((url: string) => {
        if (url === '/settings') {
          return Promise.resolve({Users: {authenticationRequired: false}});
        }
        if (url === '/admin/statistic') {
          return Promise.resolve(statistic);
        }
        return Promise.resolve(null);
      }),
    };
    const jobsService = {onJobFinish: new Subject<string>()};
    TestBed.configureTestingModule({
      providers: [
        SettingsService,
        {provide: NetworkService, useValue: networkService},
        {provide: ScheduledJobsService, useValue: jobsService},
      ]
    });
    const service = TestBed.inject(SettingsService);
    return {service, networkService, jobsService, statistic};
  };

  afterEach(() => {
    CookieHelper.set(CookieNames.configPriority, '', -1);
    CookieHelper.set(CookieNames.configStyle, '', -1);
  });

  it('sets the settings and the statistic signals after loading', async () => {
    const {service, networkService, statistic} = setUp();
    const initial = service.settings();
    expect(initial.Users.authenticationRequired).toBe(true);

    await vi.waitFor(() => expect(service.settings()).not.toBe(initial));

    expect(networkService.getJson).toHaveBeenCalledWith('/settings');
    expect(service.settings().Users.authenticationRequired).toBe(false);
    expect(service.statistic()).toEqual(statistic);
  });

  it('reloads the statistic when indexing finished', async () => {
    const {service, networkService, jobsService} = setUp();
    await vi.waitFor(() => expect(service.statistic()).not.toBeNull());
    networkService.getJson.mockClear();

    jobsService.onJobFinish.next(DefaultsJobs[DefaultsJobs['Video Converting']]);
    expect(networkService.getJson).not.toHaveBeenCalled();

    jobsService.onJobFinish.next(DefaultsJobs[DefaultsJobs.Indexing]);
    expect(networkService.getJson).toHaveBeenCalledWith('/admin/statistic');
  });

  it('keeps the mode and the style in the same cookies', () => {
    CookieHelper.set(CookieNames.configPriority, String(ConfigPriority.advanced), 1);
    CookieHelper.set(CookieNames.configStyle, String(ConfigStyle.compact), 1);
    const {service} = setUp();
    expect(service.configPriority()).toBe(ConfigPriority.advanced);
    expect(service.configStyle()).toBe(ConfigStyle.compact);

    service.configPriority.set(ConfigPriority.underTheHood);
    service.configStyle.set(ConfigStyle.full);
    service.configSetupChanged();
    expect(CookieHelper.get(CookieNames.configPriority)).toBe(String(ConfigPriority.underTheHood));
    expect(CookieHelper.get(CookieNames.configStyle)).toBe(String(ConfigStyle.full));
  });
});
