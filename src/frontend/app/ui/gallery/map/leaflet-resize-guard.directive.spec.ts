import {Component} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {LeafletModule} from '@bluehalo/ngx-leaflet';
import {latLng, tileLayer} from 'leaflet';
import {LeafletResizeGuardDirective} from './leaflet-resize-guard.directive';

@Component({
  template: `<div style="width: 200px; height: 200px" leaflet [leafletOptions]="options" appLeafletResizeGuard></div>`,
  imports: [LeafletModule, LeafletResizeGuardDirective],
})
class MapHostComponent {
  readonly options = {layers: [tileLayer('')], zoom: 2, center: latLng(0, 0)};
}

describe('LeafletResizeGuardDirective', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const resizeThenDestroy = (withGuard: boolean): void => {
    vi.useFakeTimers();
    if (!withGuard) {
      TestBed.overrideComponent(MapHostComponent, {
        remove: {imports: [LeafletResizeGuardDirective]},
        set: {template: `<div style="width: 200px; height: 200px" leaflet [leafletOptions]="options"></div>`},
      });
    }
    const fixture = TestBed.createComponent(MapHostComponent);
    fixture.detectChanges();
    // ngx-leaflet resizes the map 200 ms after a window resize
    window.dispatchEvent(new Event('resize'));
    fixture.destroy();
    vi.advanceTimersByTime(300);
  };

  it('stops the delayed resize of a map that is gone', () => {
    expect(() => resizeThenDestroy(true)).not.toThrow();
  });

  it('is needed: without it, the delayed resize throws on the removed map', () => {
    expect(() => resizeThenDestroy(false)).toThrow();
  });
});
