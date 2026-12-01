import {TestBed} from '@angular/core/testing';
import {ActivatedRoute, Router} from '@angular/router';
import {BehaviorSubject} from 'rxjs';

import {LightboxService} from './lightbox.service';
import {QueryParams} from '../../../../../common/QueryParams';
import {QueryService} from '../../../model/query.service';

describe('LightboxService', () => {
  let queryParams: BehaviorSubject<Record<string, string>>;
  let navigate: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    queryParams = new BehaviorSubject<Record<string, string>>({
      [QueryParams.gallery.lightbox.playback]: 'true',
      [QueryParams.gallery.lightbox.loopSlideshow]: 'true',
      [QueryParams.gallery.lightbox.slideshowSpeed]: '2',
    });
    navigate = vi.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({
      providers: [
        {provide: ActivatedRoute, useValue: {queryParams}},
        {provide: Router, useValue: {navigate}},
        {provide: QueryService, useValue: {keepLightboxState: () => ({lightbox: true})}},
      ]
    });
  });

  it('should follow the URL', () => {
    const service = TestBed.inject(LightboxService);

    expect(service.playback()).toBe(true);
    expect(service.loopSlideshow()).toBe(true);
    expect(service.slideshowSpeed()).toBe(2);

    queryParams.next({});
    expect(service.playback()).toBe(false);
    // the other settings are kept without their parameter
    expect(service.loopSlideshow()).toBe(true);
    expect(service.slideshowSpeed()).toBe(2);
  });

  it('should write a setting to the URL, keeping the lightbox open', () => {
    const service = TestBed.inject(LightboxService);

    service.setSlideshowSpeed('10');
    expect(service.slideshowSpeed()).toBe(10);
    expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({
      queryParams: {[QueryParams.gallery.lightbox.slideshowSpeed]: 10},
      queryParamsHandling: 'merge',
      replaceUrl: true,
      state: {lightbox: true},
    }));

    // the default value leaves the URL
    service.setPlayback(false);
    expect(service.playback()).toBe(false);
    expect(navigate).toHaveBeenLastCalledWith([], expect.objectContaining({
      queryParams: {[QueryParams.gallery.lightbox.playback]: null},
    }));
  });
});
