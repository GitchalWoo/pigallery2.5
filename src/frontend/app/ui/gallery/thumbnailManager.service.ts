import {Injectable, signal} from '@angular/core';
import {ThumbnailLoaderService, type ThumbnailLoadingListener, ThumbnailLoadingPriority, type ThumbnailTaskEntity,} from './thumbnailLoader.service';
import {Media} from './Media';
import {MediaIcon} from './MediaIcon';
import {type PersonDTO} from '../../../../common/entities/PersonDTO';
import {Person} from '../faces/Person';

@Injectable()
export class ThumbnailManagerService {
  constructor(private thumbnailLoader: ThumbnailLoaderService) {
  }

  public getThumbnail(photo: Media): Thumbnail {
    return new Thumbnail(photo, this.thumbnailLoader);
  }

  public getLazyThumbnail(photo: Media): Thumbnail {
    return new Thumbnail(photo, this.thumbnailLoader, false);
  }

  public getIcon(photo: MediaIcon): IconThumbnail {
    return new IconThumbnail(photo, this.thumbnailLoader);
  }

  public getPersonThumbnail(person: PersonDTO): PersonThumbnail {
    return new PersonThumbnail(person, this.thumbnailLoader);
  }
}

export abstract class ThumbnailBase {
  // Signals, so a template that reads Available, Src, Error or Loading updates when the thumbnail is generated,
  // fails or replaces its preview, also without Zone.js.
  private readonly loadingState = signal(false);
  private readonly availableState = signal(false);
  private readonly srcState = signal<string | null>(null);
  private readonly errorState = signal(false);
  protected onLoad: (() => void) | null = null;
  protected thumbnailTask: ThumbnailTaskEntity | null = null;

  protected constructor(protected thumbnailService: ThumbnailLoaderService) {
  }

  abstract set Visible(visible: boolean);

  public get loading(): boolean {
    return this.loadingState();
  }

  public set loading(value: boolean) {
    this.loadingState.set(value);
  }

  protected get available(): boolean {
    return this.availableState();
  }

  protected set available(value: boolean) {
    this.availableState.set(value);
  }

  protected get src(): string | null {
    return this.srcState();
  }

  protected set src(value: string | null) {
    this.srcState.set(value);
  }

  protected get error(): boolean {
    return this.errorState();
  }

  protected set error(value: boolean) {
    this.errorState.set(value);
  }

  set OnLoad(onLoad: () => void) {
    this.onLoad = onLoad;
  }

  get Available(): boolean {
    return this.available;
  }

  get Src(): string | null {
    return this.src;
  }

  get Loading(): boolean {
    return this.loading;
  }

  get Error(): boolean {
    return this.error;
  }

  destroy(): void {
    if (this.thumbnailTask != null) {
      this.thumbnailService.removeTask(this.thumbnailTask);
      this.thumbnailTask = null;
    }
  }
}

export class PersonThumbnail extends ThumbnailBase {
  constructor(
      private person: PersonDTO,
      thumbnailService: ThumbnailLoaderService
  ) {
    super(thumbnailService);
    this.src = '';
    this.error = false;
    if (!this.person.missingThumbnail) {
      this.src = Person.getThumbnailUrl(person);
      this.available = true;
      if (this.onLoad) {
        this.onLoad();
      }
      return;
    }

    setTimeout((): void => {
      const listener: ThumbnailLoadingListener = {
        onStartedLoading: (): void => {
          // onLoadStarted
          this.loading = true;
        },
        onLoad: (): void => {
          // onLoaded
          this.src = Person.getThumbnailUrl(person);
          this.available = true;
          this.loading = false;
          this.thumbnailTask = null;
          // the state is complete before the consumer hears of it
          if (this.onLoad) {
            this.onLoad();
          }
        },
        onError: (): void => {
          // onError
          this.thumbnailTask = null;
          this.loading = false;
          this.error = true;
        },
      };
      this.thumbnailTask = this.thumbnailService.loadPersonThumbnail(
          person,
          ThumbnailLoadingPriority.high,
          listener
      );
    }, 0);
  }

  set Visible(visible: boolean) {
    if (!this.thumbnailTask) {
      return;
    }
    if (visible === true) {
      this.thumbnailTask.priority = ThumbnailLoadingPriority.high;
    } else {
      this.thumbnailTask.priority = ThumbnailLoadingPriority.medium;
    }
  }
}

export class IconThumbnail extends ThumbnailBase {
  constructor(
      private media: MediaIcon,
      thumbnailService: ThumbnailLoaderService
  ) {
    super(thumbnailService);
    this.src = '';
    this.error = false;
    if (this.media.isIconAvailable()) {
      this.src = this.media.getIconPath();
      this.available = true;
      if (this.onLoad) {
        this.onLoad();
      }
    }

    if (!this.media.isIconAvailable()) {
      setTimeout((): void => {
        const listener: ThumbnailLoadingListener = {
          onStartedLoading: (): void => {
            // onLoadStarted
            this.loading = true;
          },
          onLoad: (): void => {
            // onLoaded
            this.src = this.media.getIconPath();
            this.available = true;
            this.loading = false;
            this.thumbnailTask = null;
            // the state is complete before the consumer hears of it
            if (this.onLoad) {
              this.onLoad();
            }
          },
          onError: (): void => {
            // onError
            this.thumbnailTask = null;
            this.loading = false;
            this.error = true;
          },
        };
        this.thumbnailTask = this.thumbnailService.loadIcon(
            this.media,
            ThumbnailLoadingPriority.high,
            listener
        );
      }, 0);
    }
  }

  set Visible(visible: boolean) {
    if (!this.thumbnailTask) {
      return;
    }
    if (visible === true) {
      this.thumbnailTask.priority = ThumbnailLoadingPriority.high;
    } else {
      this.thumbnailTask.priority = ThumbnailLoadingPriority.medium;
    }
  }
}

export class Thumbnail extends ThumbnailBase {
  /**
   * A failed thumbnail is not requested again sooner than this: the grid renders lines just below the screen,
   * so a tile can fail there and scroll into view a moment later, long before its source could have changed.
   */
  public static readonly RETRY_AFTER_MS = 5000;
  private retried = false;
  private failedAt = 0;

  constructor(
      public readonly media: Media,
      thumbnailService: ThumbnailLoaderService,
      autoLoad = true
  ) {
    super(thumbnailService);
    if (this.media.isThumbnailAvailable()) {
      this.src = this.media.getThumbnailPath();
      this.available = true;
      if (this.onLoad) {
        this.onLoad();
      }
    } else if (this.media.isReplacementThumbnailAvailable()) {
      this.src = this.media.getReplacementThumbnailPath();
      this.available = true;
    }
    if (autoLoad) {
      this.load();
    }
  }

  set CurrentlyWaiting(value: boolean) {
    if (!this.thumbnailTask) {
      return;
    }
    if (value === true) {
      if (this.media.isReplacementThumbnailAvailable()) {
        this.thumbnailTask.priority = ThumbnailLoadingPriority.medium;
      } else {
        this.thumbnailTask.priority = ThumbnailLoadingPriority.extraHigh;
      }
    } else {
      if (this.media.isReplacementThumbnailAvailable()) {
        this.thumbnailTask.priority = ThumbnailLoadingPriority.low;
      } else {
        this.thumbnailTask.priority = ThumbnailLoadingPriority.medium;
      }
    }
  }

  set Visible(visible: boolean) {
    if (!this.thumbnailTask) {
      return;
    }
    if (visible === true) {
      if (this.media.isReplacementThumbnailAvailable()) {
        this.thumbnailTask.priority = ThumbnailLoadingPriority.medium;
      } else {
        this.thumbnailTask.priority = ThumbnailLoadingPriority.high;
      }
    } else {
      if (this.media.isReplacementThumbnailAvailable()) {
        this.thumbnailTask.priority = ThumbnailLoadingPriority.low;
      } else {
        this.thumbnailTask.priority = ThumbnailLoadingPriority.medium;
      }
    }
  }

  /**
   * Requests a failed thumbnail once more, e.g. when its source has become readable since (FI3).
   * Only once per Thumbnail and not within RETRY_AFTER_MS of the failure (a refused early call does not count):
   * a source that stays unreadable is not requested in a loop.
   * @returns whether a new request was queued
   */
  public retry(): boolean {
    if (!this.error || this.retried || this.thumbnailTask != null ||
      Date.now() - this.failedAt < Thumbnail.RETRY_AFTER_MS) {
      return false;
    }
    this.retried = true;
    this.error = false;
    this.load();
    return true;
  }

  public load(): void {
    if (!this.media.isThumbnailAvailable() && this.thumbnailTask == null) {
      //    setTimeout(() => {
      const listener: ThumbnailLoadingListener = {
        onStartedLoading: (): void => {
          // onLoadStarted
          this.loading = true;
        },
        onLoad: (): void => {
          // onLoaded
          this.src = this.media.getThumbnailPath();
          this.available = true;
          this.loading = false;
          this.thumbnailTask = null;
          // the state is complete before the consumer hears of it
          if (this.onLoad) {
            this.onLoad();
          }
        },
        onError: (): void => {
          // onError
          this.thumbnailTask = null;
          this.loading = false;
          this.error = true;
          this.failedAt = Date.now();
        },
      };
      if (this.media.isReplacementThumbnailAvailable()) {
        this.thumbnailTask = this.thumbnailService.loadImage(
            this.media,
            ThumbnailLoadingPriority.medium,
            listener
        );
      } else {
        this.thumbnailTask = this.thumbnailService.loadImage(
            this.media,
            ThumbnailLoadingPriority.high,
            listener
        );
      }
      // }, 0);
    }
  }
}

