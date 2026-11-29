import {Injectable} from '@angular/core';
import {GalleryCacheService} from '../cache.gallery.service';
import {BehaviorSubject} from 'rxjs';
import {Config} from '../../../../../common/config/public/Config';
import {ContentLoaderService} from '../contentLoader.service';
import {GridSizes} from '../../../../../common/entities/GridSizes';
import {Utils} from '../../../../../common/Utils';

@Injectable()
export class GalleryNavigatorService {
  public girdSize: BehaviorSubject<GridSizes>;
  // The Timeline shows the grid with its own saved size. The loaded folder or search stays in
  // ContentLoaderService meanwhile, so its updates and its saved size must not apply to the Timeline.
  private timelineShown = false;

  constructor(
    private galleryCacheService: GalleryCacheService,
    private galleryService: ContentLoaderService,
  ) {

    // TODO load def instead
    this.girdSize = new BehaviorSubject(this.getDefaultGridSize());
    this.galleryService.content.subscribe((c) => {
      if (c && !this.timelineShown) {
        const gs = this.galleryCacheService.getGridSize(c) ?? this.getDefaultGridSize();
        this.nextGridSize(gs);
      }
    });
  }

  /** The Timeline is shown: its saved size, and setGridSize() saves for the Timeline. */
  showTimeline(): void {
    this.timelineShown = true;
    this.nextGridSize(
      this.galleryCacheService.getGridSize(GalleryCacheService.TIMELINE_GRID_SIZE) ?? this.getDefaultGridSize()
    );
  }

  /** A folder or search is shown (the gallery page): the saved size of the loaded content again. */
  showContent(): void {
    this.timelineShown = false;
    const content = this.galleryService.content.value;
    this.nextGridSize(
      (content ? this.galleryCacheService.getGridSize(content) : null) ?? this.getDefaultGridSize()
    );
  }

  nextGridSize(value: GridSizes): void {
    if (!Utils.equalsFilter(this.girdSize.value, value)) {
      this.girdSize.next(value);
    }
  }

  setGridSize(gs: GridSizes) {
    this.nextGridSize(gs);
    const view = this.timelineShown ? GalleryCacheService.TIMELINE_GRID_SIZE : this.galleryService.content.value;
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
    return this.girdSize.value === this.getDefaultGridSize();
  }


  getDefaultGridSize(): GridSizes {
    return Config.Gallery.NavBar.defaultGidSize;
  }

}
