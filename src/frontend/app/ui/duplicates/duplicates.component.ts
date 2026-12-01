import {Component, computed, HostListener, type OnDestroy, type OnInit, signal, ChangeDetectionStrategy} from '@angular/core';
import {DuplicateService} from './duplicates.service';
import {Utils} from '../../../../common/Utils';
import {QueryService} from '../../model/query.service';
import {type DuplicatesDTO} from '../../../../common/entities/DuplicatesDTO';
import {type DirectoryPathDTO} from '../../../../common/entities/DirectoryDTO';
import {Config} from '../../../../common/config/public/Config';
import {PageHelper} from '../../model/page.helper';
import {type MediaDTO} from '../../../../common/entities/MediaDTO';
import {PiTitleService} from '../../model/pi-title.service';
import { FrameComponent } from '../frame/frame.component';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { DuplicatesPhotoComponent } from './photo/photo.duplicates.component';
import { FileSizePipe } from '../../pipes/FileSizePipe';
import {EmptyStateComponent} from '../utils/empty-state/empty-state.component';
import {SpinnerComponent} from '../utils/spinner/spinner.component';

interface GroupedDuplicate {
  name: string;
  duplicates: DuplicatesDTO[];
}

@Component({
    selector: 'app-duplicate',
    templateUrl: './duplicates.component.html',
    styleUrls: ['./duplicates.component.css'],
    changeDetection: ChangeDetectionStrategy.Eager,
    providers: [DuplicateService],
    imports: [
    FrameComponent,
    RouterLink,
    DuplicatesPhotoComponent,
    DatePipe,
    FileSizePipe,
    EmptyStateComponent,
    SpinnerComponent
]
})
export class DuplicateComponent implements OnDestroy, OnInit {
  /** The duplicates grouped by their most frequent folder. */
  readonly directoryGroups = computed((): GroupedDuplicate[] => {
    let duplicates = this.duplicateService.duplicates();
    const groups: GroupedDuplicate[] = [];
    if (duplicates === null) {
      return groups;
    }
    const getMostFrequentDir = (
        dupls: DuplicatesDTO[]
    ): DirectoryPathDTO | null => {
      if (dupls.length === 0) {
        return null;
      }
      const dirFrequency: Record<string, { count: number; dir: DirectoryPathDTO }> = {};
      dupls.forEach((d): void =>
          d.media.forEach((m): void => {
            const k = Utils.concatUrls(m.directory.path, m.directory.name);
            dirFrequency[k] = dirFrequency[k] || {
              dir: m.directory,
              count: 0,
            };
            dirFrequency[k].count++;
          })
      );
      let max: { count: number; dir: DirectoryPathDTO | null } = {
        count: -1,
        dir: null,
      };
      for (const freq of Object.values(dirFrequency)) {
        if (max.count <= freq.count) {
          max = freq;
        }
      }
      return max.dir;
    };

    while (duplicates.length > 0) {
      const dir = getMostFrequentDir(duplicates)!; // the loop checks that there are duplicates
      const group = duplicates.filter(
          (d): MediaDTO | undefined =>
              d.media.find(
                  (m): boolean =>
                      m.directory.name === dir.name && m.directory.path === dir.path
              )
      );
      duplicates = duplicates.filter(
          (d): boolean =>
              !d.media.find(
                  (m): boolean =>
                      m.directory.name === dir.name && m.directory.path === dir.path
              )
      );
      groups.push({
        name: this.getDirectoryPath(dir) + ' (' + group.length + ')',
        duplicates: group,
      });
    }
    return groups;
  });
  readonly duplicateCount = computed(() => {
    const duplicates = this.duplicateService.duplicates() ?? [];
    return {
      pairs: duplicates.length,
      photos: duplicates.reduce((prev: number, curr): number => prev + curr.media.length, 0),
    };
  });
  /**
   * The groups rendered so far (null until the duplicates arrive). Rendered a pair at a time from a timer,
   * so every step replaces the array to notify the view.
   */
  readonly renderedDirGroups = signal<GroupedDuplicate[] | null>(null);
  readonly loadError = signal(false);
  renderedIndex = {
    group: -1,
    pairs: 0,
  };
  renderTimer: number | null = null;
  private destroyed = false;

  constructor(
      public duplicateService: DuplicateService,
      public queryService: QueryService,
      private piTitleService: PiTitleService
  ) {
    this.loadDuplicates();
  }

  ngOnInit(): void {
    this.piTitleService.setTitle($localize`Duplicates`);
  }

  loadDuplicates(): void {
    this.loadError.set(false);
    this.duplicateService.getDuplicates()
        .then(() => this.startRendering())
        .catch(() => {
          this.loadError.set(true);
        });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    clearTimeout(this.renderTimer ?? undefined);
    this.renderTimer = null;
  }

  /**
   * Restarts the progressive rendering with the current duplicates.
   */
  private startRendering(): void {
    if (this.destroyed || this.duplicateService.duplicates() === null) {
      return;
    }
    this.renderedIndex = {group: -1, pairs: 0};
    this.renderedDirGroups.set([]);
    this.renderMore();
  }

  getDirectoryPath(directory: DirectoryPathDTO): string {
    return Utils.concatUrls(directory.path, directory.name);
  }

  renderMore = (): void => {
    if (this.renderTimer !== null) {
      clearTimeout(this.renderTimer);
      this.renderTimer = null;
    }

    const directoryGroups = this.directoryGroups();
    const renderedDirGroups = this.renderedDirGroups();
    if (!directoryGroups.length || !renderedDirGroups) {
      return;
    }

    if (
        this.renderedIndex.group === directoryGroups.length - 1 &&
        this.renderedIndex.pairs >=
        directoryGroups[this.renderedIndex.group].duplicates.length
    ) {
      return;
    }
    if (this.shouldRenderMore()) {
      if (
          renderedDirGroups.length === 0 ||
          this.renderedIndex.pairs >=
          directoryGroups[this.renderedIndex.group].duplicates.length
      ) {
        renderedDirGroups.push({
          name: directoryGroups[++this.renderedIndex.group].name,
          duplicates: [],
        });
        this.renderedIndex.pairs = 0;
      }
      renderedDirGroups[renderedDirGroups.length - 1].duplicates.push(
          directoryGroups[this.renderedIndex.group].duplicates[
              this.renderedIndex.pairs++
              ]
      );
      this.renderedDirGroups.set([...renderedDirGroups]);

      this.renderTimer = window.setTimeout(this.renderMore, 0);
    }
  };

  @HostListener('window:scroll')
  onScroll(): void {
    this.renderMore();
  }

  private shouldRenderMore(): boolean {
    return (
        Config.Gallery.enableOnScrollRendering === false ||
        PageHelper.ScrollY >= PageHelper.MaxScrollY * 0.7 ||
        document.body.clientHeight * 0.85 < window.innerHeight
    );
  }
}

