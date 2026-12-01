import {Injectable, linkedSignal, signal} from '@angular/core';
import {GalleryCacheService} from '../cache.gallery.service';
import {Config} from '../../../../../common/config/public/Config';
import {ContentLoaderService} from '../contentLoader.service';
import {GridSizes} from '../../../../../common/entities/GridSizes';
import {Utils} from '../../../../../common/Utils';

@Injectable()
export class GalleryNavigatorService {
  // The Timeline shows the grid with its own saved size. The loaded folder or search stays in
  // ContentLoaderService meanwhile, so its updates and its saved size must not apply to the Timeline.
  private readonly timelineShown = signal(false);
  // the grid size saved for the content (or the Timeline), until the user changes it
  public readonly girdSize = linkedSignal<GridSizes>(() => {
    if (this.timelineShown()) {
      return this.galleryCacheService.getGridSize(GalleryCacheService.TIMELINE_GRID_SIZE) ?? this.getDefaultGridSize();
    }
    const content = this.galleryService.content();
    return (content ? this.galleryCacheService.getGridSize(content) : null) ?? this.getDefaultGridSize();
  });

  constructor(
    private galleryCacheService: GalleryCacheService,
    private galleryService: ContentLoaderService,
  ) {
  }

  /** The Timeline is shown: its saved size, and setGridSize() saves for the Timeline. */
  showTimeline(): void {
    this.timelineShown.set(true);
    this.nextGridSize(
      this.galleryCacheService.getGridSize(GalleryCacheService.TIMELINE_GRID_SIZE) ?? this.getDefaultGridSize()
    );
  }

  /** A folder or search is shown (the gallery page): the saved size of the loaded content again. */
  showContent(): void {
    this.timelineShown.set(false);
    const content = this.galleryService.content();
    this.nextGridSize(
      (content ? this.galleryCacheService.getGridSize(content) : null) ?? this.getDefaultGridSize()
    );
  }

  nextGridSize(value: GridSizes): void {
    if (!Utils.equalsFilter(this.girdSize(), value)) {
      this.girdSize.set(value);
    }
  }

  setGridSize(gs: GridSizes) {
    this.nextGridSize(gs);
    const view = this.timelineShown() ? GalleryCacheService.TIMELINE_GRID_SIZE : this.galleryService.content();
    if (view) {
      if (
        !this.isDefaultGridSize()
      ) {
        this.galleryCacheService.setGridSize(view, gs);
      } else {
        this.galleryCacheService.removeGridSize(view);
      }
    }
  }

  isDefaultGridSize(): boolean {
    return this.girdSize() === this.getDefaultGridSize();
  }


  getDefaultGridSize(): GridSizes {
    return Config.Gallery.NavBar.defaultGidSize;
  }

}
