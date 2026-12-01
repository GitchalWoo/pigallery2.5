import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideIcons} from '@ng-icons/core';
import {ionCameraOutline, ionFolderOutline, ionPersonOutline, ionPieChartOutline, ionVideocamOutline} from '@ng-icons/ionicons';
import {GalleryStatisticComponent} from './gallery-statistic.component';
import {SettingsService} from '../settings.service';
import {type StatisticDTO} from '../../../../../common/entities/settings/StatisticDTO';
import {provideZonelessTesting, rendered} from '../../../../testing/zoneless';

// Phase 2 of ZONELESS_MIGRATION_PLAN.md: the statistic shows up once it is loaded
describe('GalleryStatisticComponent without Zone.js', () => {
  it('shows the statistic once it is loaded', async () => {
    const statistic = signal<StatisticDTO | null>(null);
    TestBed.configureTestingModule({
      imports: [GalleryStatisticComponent],
      providers: [
        provideZonelessTesting(),
        {provide: SettingsService, useValue: {statistic}},
        provideIcons({ionCameraOutline, ionFolderOutline, ionPersonOutline, ionPieChartOutline, ionVideocamOutline}),
      ],
    });
    const fixture = TestBed.createComponent(GalleryStatisticComponent);
    let element = await rendered(fixture);
    expect(element.querySelector('[title="Photos"]')!.parentElement!.textContent!.trim()).toBe('...');

    statistic.set({directories: 3, photos: 42, videos: 5, persons: 7, diskUsage: 2048} as StatisticDTO);
    element = await rendered(fixture);
    expect(element.querySelector('[title="Photos"]')!.parentElement!.textContent!.trim()).toBe('42');
    expect(element.querySelector('[title="Folders"]')!.parentElement!.textContent!.trim()).toBe('3');
  });
});
