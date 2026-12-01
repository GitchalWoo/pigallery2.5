import {computed, Injectable} from '@angular/core';
import {GallerySortingService, type GroupedDirectoryContent} from './navigator/sorting.service';
import {FilterService} from './filter/filter.service';

@Injectable()
export class ContentService {
  public readonly sortedFilteredContent = computed((): GroupedDirectoryContent | null =>
    this.sortingService.applySorting(
      this.filterService.filteredContent().content,
      this.sortingService.sorting(),
      this.sortingService.grouping()
    )
  );

  constructor(
      private sortingService: GallerySortingService,
      private filterService: FilterService
  ) {
  }

}
