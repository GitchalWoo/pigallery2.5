import {Directive, type OnDestroy} from '@angular/core';
import {LeafletDirective} from '@bluehalo/ngx-leaflet';

/**
 * ngx-leaflet 22.0.0 resizes its map 200 ms after a window resize, but its ngOnDestroy() removes the map without
 * clearing that timer: a resize just before the map goes away (leaving a page, closing the lightbox) calls
 * invalidateSize() on the removed map, which throws. Zone.js used to catch and log that error; without it, it is
 * an uncaught error of the page. Put this next to every `leaflet` attribute.
 */
@Directive({
  selector: '[appLeafletResizeGuard]',
})
export class LeafletResizeGuardDirective implements OnDestroy {
  constructor(private readonly leaflet: LeafletDirective) {
  }

  ngOnDestroy(): void {
    if (this.leaflet.resizeTimer !== null) {
      clearTimeout(this.leaflet.resizeTimer);
      this.leaflet.resizeTimer = null;
    }
  }
}
