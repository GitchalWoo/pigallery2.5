import {ChangeDetectionStrategy, Component} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {LeafletModule} from '@bluehalo/ngx-leaflet';
import {latLng, tileLayer} from 'leaflet';

@Component({
  template: `<div style="width: 200px; height: 200px" leaflet [leafletOptions]="options"></div>`,
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [LeafletModule],
})
class MapHostComponent {
  readonly options = {layers: [tileLayer('')], zoom: 2, center: latLng(0, 0)};
}

describe('ngx-leaflet resize teardown', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('cancels the delayed resize timer when the map component is destroyed', () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(MapHostComponent);
    fixture.detectChanges();
    // ngx-leaflet resizes the map 200 ms after a window resize
    window.dispatchEvent(new Event('resize'));
    fixture.destroy();
    expect(() => vi.advanceTimersByTime(300)).not.toThrow();
  });
});
