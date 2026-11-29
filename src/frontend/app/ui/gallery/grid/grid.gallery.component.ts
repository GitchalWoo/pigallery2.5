import {
  AfterViewInit,
  ChangeDetectorRef,
  Component,
  ElementRef,
  Injector,
  OnChanges,
  OnDestroy,
  afterNextRender,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
  viewChild,
  viewChildren
} from '@angular/core';
import type {LightboxGrid, LightboxGridTile} from '../lightbox/lightbox.gallery.component';
import {GridMedia} from './GridMedia';
import {GridLayout, GridLayoutParams, GridPlaceholder, GridSegment} from './GridLayout';
import {GridScroller} from './GridScroller';
import {GalleryGridScrollLabelComponent} from './scroll-label/scroll-label.grid.gallery.component';
import {GalleryPhotoComponent} from './photo/photo.grid.gallery.component';
import {OverlayService} from '../overlay.service';
import {Config} from '../../../../../common/config/public/Config';
import {PageHelper} from '../../../model/page.helper';
import {QueryService} from '../../../model/query.service';
import {MediaDTO} from '../../../../../common/entities/MediaDTO';
import {GallerySortingService, MediaGroup} from '../navigator/sorting.service';
import {GroupByTypes, GroupingMethod} from '../../../../../common/entities/SortingMethods';
import {GalleryNavigatorService} from '../navigator/navigator.service';
import {GridSizes} from '../../../../../common/entities/GridSizes';
import {NgIconComponent} from '@ng-icons/core';
import {GalleryBlogComponent} from '../blog/blog.gallery.component';
import {BlogService} from '../blog/blog.service';
import {ParseIntPipe} from '../../../pipes/ParseIntPipe';
import {ScrollRestorationService} from '../../../model/scroll-restoration.service';
import {NavigationEnd, Params, Router, RouterLink} from '@angular/router';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {type Subscription} from 'rxjs';
import {type GroupedMarkdown} from '../blog/blog.service';

@Component({
  selector: 'app-gallery-grid',
  host: {
    '(window:resize)': 'onResize()',
    '(window:scroll)': 'onScroll()'
  },
  templateUrl: './grid.gallery.component.html',
  styleUrl: './grid.gallery.component.css',
  imports: [
    NgIconComponent,
    GalleryBlogComponent,
    GalleryPhotoComponent,
    GalleryGridScrollLabelComponent,
    ParseIntPipe,
    RouterLink
  ]
})
export class GalleryGridComponent
  implements OnChanges, AfterViewInit, OnDestroy, LightboxGrid {
  private overlayService = inject(OverlayService);
  private injector = inject(Injector);
  private changeDetector = inject(ChangeDetectorRef);
  queryService = inject(QueryService);
  sortingService = inject(GallerySortingService);
  navigatorService = inject(GalleryNavigatorService);
  private scrollRestoration = inject(ScrollRestorationService);
  private router = inject(Router);
  private blogService = inject(BlogService);

  readonly gridContainer = viewChild.required<ElementRef<HTMLElement>>('gridContainer');
  private readonly linesContainer = viewChild.required<ElementRef<HTMLElement>>('linesContainer');
  // only read imperatively (revealMedia, onScroll), never in a template, computed or effect
  private readonly photoComponents = viewChildren(GalleryPhotoComponent);
  readonly mediaGroups = input.required<MediaGroup[] | undefined>();
  readonly groupHeaderMethod = input<GroupingMethod['method'] | null>(null);
  readonly showInlineBlog = input(true);
  readonly showScrollLabel = input(true);
  readonly mediaIdFn = input<((media: MediaDTO) => string) | null>(null);
  // added to the link of each photo; a function gives each its own (e.g. the month of a Timeline photo)
  readonly extraQueryParams = input<Params | ((media: MediaDTO) => Params)>({});
  // the width / height of the grey tiles of the groups that are not loaded yet (see MediaGroup.placeholderCount)
  readonly placeholderAspect = input<number | null>(null);
  // new content (e.g. a loaded group above the screen) keeps what is on the screen where it is, see keepContent()
  readonly keepContentAnchor = input(false);
  private readonly groupingSignal = signal<GroupingMethod>(
    this.sortingService.grouping?.value ?? {method: GroupByTypes.NoGrouping, ascending: true}
  );
  private readonly navGridSizeSignal = signal<GridSizes>(
    this.navigatorService.girdSize?.value ?? GridSizes.medium
  );
  private readonly groupedMarkdownsSignal = signal<GroupedMarkdown[]>([]);
  private readonly rxSubscriptions: Subscription[] = [];

  readonly headerMethod = computed((): GroupingMethod['method'] => this.groupHeaderMethod() ?? this.groupingSignal().method);
  // all media in grid order, also the ones that are not rendered; null while the content loads
  readonly media = computed((): MediaDTO[] | null => this.mediaGroups()?.flatMap(g => g.media) ?? null);

  // the width of the rows and the height of the screen they are sized to
  readonly containerWidth = signal(0);
  readonly screenHeight = signal(0);
  readonly pinnedWidth = signal<number | null>(null); // keeps the grid width while a resize is waiting to rerender
  // follows the grid size of the navigator, see the constructor
  private readonly gridSize = signal(GridSizes.medium);
  private readonly gridParams = computed(() => GRID_PARAMS[this.gridSize()] ?? GRID_PARAMS[GridSizes.medium]);
  readonly IMAGE_MARGIN = computed(() => this.gridParams().imageMargin);

  // the days with an inline blog: their group gets a line of its own (see GridLayout). A new set only if the days changed
  private readonly blogDates = computed((): ReadonlySet<number> => {
    if (!this.showInlineBlog()) {
      return new Set<number>();
    }
    return new Set((this.groupedMarkdownsSignal() ?? []).map(m => m.date).filter(d => d !== null));
  }, {equal: (a, b) => a.size === b.size && [...a].every(d => b.has(d))});

  /**
   * Where all lines of the grid are. It is rebuilt when the media, the width or the grid size changes,
   * and changed in place when the rendered lines are measured: layoutVersion tells that.
   */
  readonly layout = computed((): GridLayout | null => {
    // no width before ngAfterViewInit, when the inputs are set
    const width = this.containerWidth();
    if (width <= 0) {
      return null;
    }
    const groups = this.mediaGroups();
    if (!groups) {
      return null;
    }
    return new GridLayout(groups, {
      ...this.gridParams(),
      blogDates: this.blogDates(),
      placeholderAspect: this.placeholderAspect() ?? undefined,
      width: width - this.overlayService.getPhantomScrollbarWidth(),
      screenHeight: this.screenHeight(),
      headerHeight: GalleryGridComponent.headerHeight
    }, GalleryGridComponent.heightCache);
  });
  private readonly layoutVersion = signal(0);
  // where the page is in the grid: all scrolling of the grid goes through it
  readonly scroller = new GridScroller({
    height: () => this.layout()?.totalHeight ?? 0,
    top: () => this.getGridTop(),
    afterRender: callback => {
      afterNextRender(() => {
        if (!this.destroyed) {
          callback();
        }
      }, {injector: this.injector});
      // a scroll to the same lines changes nothing that renders: the callback would wait for the next scroll and undo it
      this.changeDetector.markForCheck();
    }
  });
  // the lines on and near the screen, only these are rendered
  private readonly range = computed((): { first: number, last: number } => {
    const layout = this.layout();
    this.layoutVersion();
    if (!layout || layout.length === 0) {
      return {first: 0, last: -1};
    }
    const {top, height} = this.scroller.viewport();
    return {
      first: layout.lineAt(top - height * RENDER_BUFFER_SCREENS),
      last: layout.lineAt(top + height * (1 + RENDER_BUFFER_SCREENS))
    };
  }, {equal: (a, b) => a.first === b.first && a.last === b.last});
  // the space of the not rendered lines above and below the rendered ones
  readonly padding = computed((): { top: number, bottom: number } => {
    const layout = this.layout();
    this.layoutVersion();
    const {first, last} = this.range();
    if (!layout || last < first) {
      return {top: 0, bottom: 0};
    }
    // in the page: a huge grid is only as high there as a page can be, see GridScrollWindow
    const offset = this.scroller.offset();
    return {
      top: Math.max(0, layout.top(first) - offset),
      bottom: Math.max(0, this.scroller.pageHeight() - (layout.top(last) + layout.height(last) - offset))
    };
  });
  private readonly openBlogs = signal<ReadonlyMap<number, boolean>>(new Map());
  /**
   * The rendered lines. An unchanged media keeps its GridMedia (so its tile) of the previous lines:
   * a reload of the content (e.g. the server's answer after the cached one) does not render the tiles again.
   */
  readonly renderedLines = linkedSignal<{ layout: GridLayout | null, first: number, last: number, openBlogs: ReadonlyMap<number, boolean> }, RenderedLine[]>({
    source: () => ({layout: this.layout(), ...this.range(), openBlogs: this.openBlogs()}),
    computation: ({layout, first, last, openBlogs}, previous): RenderedLine[] => {
      const previousTiles = new Map<string, GridMedia>();
      previous?.value.forEach(l => l.segments.forEach(s => s.tiles.forEach(t => previousTiles.set(GalleryGridComponent.tileKey(t.gridMedia.media), t.gridMedia))));
      const tile = (gm: GridMedia): RenderedTile => {
        const key = GalleryGridComponent.tileKey(gm.media);
        const old = previousTiles.get(key);
        return {
          gridMedia: old && old.renderWidth === gm.renderWidth && old.renderHeight === gm.renderHeight && old.equals(gm.media) ? old : gm,
          shownBefore: this.shownTiles.has(key)
        };
      };
      if (!layout) {
        return [];
      }
      return layout.lines.slice(first, last + 1).map((line, i) => ({
        key: line.key,
        index: first + i,
        layout,
        segments: line.segments.map((s: GridSegment): RenderedSegment => ({
          key: s.key,
          group: s.group,
          header: s.header,
          blog: s.blog,
          blogOpen: (s.group.date && openBlogs.get(s.group.date.getTime())) ?? Config.Gallery.InlineBlogStartsOpen,
          tiles: s.media.map(tile),
          placeholder: s.placeholder,
          skeletons: s.placeholder ? GalleryGridComponent.skeletons(s.placeholder.count) : []
        }))
      }));
    }
  });

  isAfterViewInit = false;
  public readonly GroupByTypes = GroupByTypes;
  // the estimated height of a group header, until one is rendered and measured; kept for the next grid (e.g. after a browser back)
  private static headerHeight = 56;
  // the measured heights of the lines, also for the next grid
  private static readonly heightCache = new Map<string, number>();
  private renderDelayTimer: number | null = null; // delays render on resize
  private scrollFrame: number | null = null;
  private destroyed = false;
  // the waits for the next render: a removed grid never renders again, so they end on destroy
  private readonly pendingRenders = new Set<() => void>();
  private resizeObserver: ResizeObserver | null = null;
  // no hover on a phone to see the whole path of a directory group header: its first tap shows it (only this one at a time)
  readonly touchOnly = typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches;
  readonly expandedDirectory = signal<string | null>(null);
  // the scroll handle is dragged, see renderVisibleLines()
  private handleDragged = false;
  private lastDragRender = 0;
  // the lines in the DOM, set after each render: a resize can be observed before the render of new lines
  private linesInDom: RenderedLine[] = [];
  // the photos this grid rendered on this page: they show up at once when they are rendered again (e.g. scrolled back), only new ones fade in.
  // A new page fades in all of its photos, also the ones seen before.
  private readonly shownTiles = new Set<string>();
  private shownTilesPath: string | null = null;
  private dragRenderTimer: number | null = null;
  private readonly scrollOffset = (): number => this.scroller.offset();
  // the layout the content anchor was last kept in, see keepContent()
  private previousLayout: GridLayout | null = null;
  private static readonly skeletonArrays: number[][] = [];

  constructor() {
    const groupingSub = this.sortingService.grouping?.subscribe(g => {
      if (g) {
        this.groupingSignal.set(g);
      }
    });
    if (groupingSub) {
      this.rxSubscriptions.push(groupingSub);
    }
    const gridSizeSub = this.navigatorService.girdSize?.subscribe(s => {
      if (s !== undefined) {
        this.navGridSizeSignal.set(s);
      }
    });
    if (gridSizeSub) {
      this.rxSubscriptions.push(gridSizeSub);
    }
    const blogSub = this.blogService.groupedMarkdowns?.subscribe(m => {
      this.groupedMarkdownsSignal.set(m ?? []);
    });
    if (blogSub) {
      this.rxSubscriptions.push(blogSub);
    }
    // a browser back comes back to the same place of a huge grid
    this.scrollRestoration.setScrollOffset(this.scrollOffset);
    // a new grid size keeps the first photo of the screen on the screen
    effect(() => {
      const size = this.navGridSizeSignal();
      untracked(() => this.keepFirstVisibleMedia(() => this.gridSize.set(size)));
    });
    this.router.events.pipe(takeUntilDestroyed()).subscribe(e => {
      if (!(e instanceof NavigationEnd)) {
        return;
      }
      const path = e.urlAfterRedirects.split(/[?#]/)[0];
      if (path !== this.shownTilesPath) {
        this.shownTilesPath = path;
        this.shownTiles.clear();
      }
    });
    // before the template renders the new layout: the lines of the kept place are rendered right away
    effect(() => {
      const layout = this.layout();
      untracked(() => this.keepContent(layout));
    });
    // the lines are as high as they are rendered: a header, an inline blog or a cut directory path can differ from the estimate
    afterRenderEffect({
      read: () => {
        this.linesInDom = this.renderedLines();
        this.linesInDom.forEach(l => l.segments.forEach(s => s.tiles.forEach(t => this.shownTiles.add(GalleryGridComponent.tileKey(t.gridMedia.media)))));
        this.measureLines();
      }
    });
  }

  private static tileKey(m: MediaDTO): string {
    return m.directory?.path + '/' + m.directory?.name + '/' + m.name;
  }

  // the @for of the grey tiles of a row: the same array for the same count
  private static skeletons(count: number): number[] {
    return GalleryGridComponent.skeletonArrays[count] ??= Array.from({length: count}, (_, i) => i);
  }

  // the content can change the scrollbar and so the width
  ngOnChanges(): void {
    if (this.isAfterViewInit === false) {
      return;
    }
    this.updateContainerDimensions();
    this.restoreScroll();
  }

  /**
   * On a phone, the first tap on a directory group header shows its whole path if it was cut, the next one opens the directory.
   * Otherwise (or with a mouse) the header is a plain link.
   */
  /** The route of a directory group: the gallery root is '' (not '.'), like the breadcrumb's Home. */
  directoryRoute(directoryPath: string | undefined): string {
    return !directoryPath || directoryPath === '.' ? '' : directoryPath;
  }

  onDirectoryHeaderClick(event: MouseEvent, directoryPath: string | undefined): void {
    if (!this.touchOnly || !directoryPath || this.expandedDirectory() === directoryPath) {
      return; // the routerLink opens it
    }
    const link = event.currentTarget as HTMLElement;
    if (link.scrollWidth > link.clientWidth) {
      this.expandedDirectory.set(directoryPath);
      return;
    }
    this.router.navigate(['/gallery', this.directoryRoute(directoryPath)], {queryParams: this.queryService.params()}).catch(console.error);
  }

  // the line of a blog is rendered again when it is scrolled back: it keeps whether it was open
  onBlogOpenChange(date: Date | undefined, open: boolean): void {
    if (!date) {
      return;
    }
    this.openBlogs.update(m => new Map(m).set(date.getTime(), open));
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.rxSubscriptions.forEach(s => s?.unsubscribe?.());
    this.scrollRestoration.clearScrollOffset(this.scrollOffset);
    this.scroller.destroy();
    this.pendingRenders.forEach(resolve => resolve());
    this.pendingRenders.clear();
    this.resizeObserver?.disconnect();
    if (this.renderDelayTimer) {
      clearTimeout(this.renderDelayTimer);
      this.renderDelayTimer = null;
    }
    if (this.scrollFrame !== null) {
      cancelAnimationFrame(this.scrollFrame);
      this.scrollFrame = null;
    }
    if (this.dragRenderTimer != null) {
      clearTimeout(this.dragRenderTimer);
      this.dragRenderTimer = null;
    }
  }

  onResize(): void {
    if (this.isAfterViewInit === false) {
      return;
    }
    if (this.renderDelayTimer) {
      clearTimeout(this.renderDelayTimer);
      this.renderDelayTimer = null;
    }
    this.pinnedWidth.set(this.containerWidth());
    this.renderDelayTimer = window.setTimeout(() => {
      this.renderDelayTimer = null;
      this.pinnedWidth.set(null);
      this.keepFirstVisibleMedia(() => this.updateContainerDimensions());
      this.updateViewport();
    }, 100);
  }

  ngAfterViewInit(): void {
    this.updateContainerDimensions();
    this.updateViewport();
    this.isAfterViewInit = true;
    // An inline blog opens or closes, a directory path is shown whole: the rendered lines change their height.
    // The page changes its height when something above the grid does (e.g. the blog of the folder closes):
    // the grid moves without a scroll, other lines are on the screen.
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.measureLines();
        this.renderVisibleLines();
      });
      this.resizeObserver.observe(this.linesContainer().nativeElement);
      this.resizeObserver.observe(document.body);
    }
    this.restoreScroll();
  }

  getMediaId(media: MediaDTO): string {
    return this.mediaIdFn()?.(media) ?? this.queryService.getMediaStringId(media);
  }

  /** First media visible at or below the navbar, also when virtualized; null if empty. */
  firstVisibleMedia(): MediaDTO | null {
    return this.layout()?.firstMediaAt(this.scroller.screenTop() + PageHelper.NavbarBottom) ?? null;
  }

  /** The first group visible at or below the navbar, also when virtualized; null if empty. */
  firstVisibleGroup(): MediaGroup | null {
    return this.layout()?.groupAt(this.scroller.viewport().top + PageHelper.NavbarBottom) ?? null;
  }

  /**
   * The groups on the screen and the given number of screens above and below it, in grid order.
   * The screen is where the page goes, if it waits for a render to scroll there.
   */
  groupsNear(screensAbove: number, screensBelow: number): MediaGroup[] {
    const layout = this.layout();
    if (!layout) {
      return [];
    }
    const {top, height} = this.scroller.viewport();
    return layout.groupsBetween(top - height * screensAbove, top + height * (1 + screensBelow));
  }

  /** Scrolls the group with this key (see MediaGroup.key) to the top of the screen, below the navbar. */
  scrollToGroup(key: string): void {
    const navbarBottom = PageHelper.NavbarBottom;
    this.scroller.scrollToAfterRender(() => {
      const layout = this.layout();
      const group = layout?.groupByKey(key);
      if (!layout || !group) {
        return null;
      }
      return layout.groupTop(group)! - navbarBottom; // the group is in this layout
    });
  }

  /**
   * Renders the line of this media and scrolls its tile into view.
   * Resolves after that render with the tile's position and its GridMedia, or null if the media is not in the grid.
   */
  async revealMedia(media: MediaDTO): Promise<LightboxGridTile | null> {
    // the grid measures its width in ngAfterViewInit, it has no layout before that
    if (!this.isAfterViewInit) {
      await this.afterRender();
    }
    if (this.destroyed) {
      return null;
    }
    const layout = this.layout();
    const id = this.getMediaId(media);
    let line = layout?.lineOf(media) ?? -1;
    if (line === -1 && layout) {
      // the same media in a reloaded content is a new object
      line = layout.lines.findIndex(l => l.segments.some(s => s.media.some(m => this.getMediaId(m.media) === id)));
    }
    if (!layout || line === -1) {
      return null;
    }
    // only a line that is off the screen: a photo cut by the edge of the screen (e.g. a click on it) stays where it is,
    // the lightbox opens from there
    const screenTop = this.scroller.screenTop();
    if (screenTop >= layout.top(line) + layout.height(line) || screenTop + window.innerHeight <= layout.top(line)) {
      this.scrollToLineAfterRender(layout, line, 0);
    }
    await this.afterRender();
    if (this.destroyed) {
      return null;
    }
    const tile = this.photoComponents().find(p => this.getMediaId(p.gridMedia().media) === id);
    if (!tile) {
      return null;
    }
    const rect = tile.getDimension();
    // if the tile is (still) off the screen -> scroll to there.
    // Instantly (the page has smooth scrolling): the lightbox animates from the tile's place right away.
    if (PageHelper.ScrollY >= rect.top + rect.height || PageHelper.ScrollY + window.innerHeight <= rect.top) {
      this.scroller.scrollTo(rect.top);
    }
    return {rect, gridMedia: tile.gridMedia()};
  }

  /**
   * Resolves after the next render, or right away when the grid is (or gets) removed: it then never renders again.
   */
  private afterRender(): Promise<void> {
    if (this.destroyed) {
      return Promise.resolve();
    }
    return new Promise<void>(resolve => {
      const done = (): void => {
        this.pendingRenders.delete(done);
        resolve();
      };
      this.pendingRenders.add(done);
      afterNextRender(done, {injector: this.injector});
    });
  }

  onScroll(): void {
    if (this.scrollFrame !== null) {
      return;
    }
    this.scrollFrame = window.requestAnimationFrame((): void => {
      this.scrollFrame = null;
      this.renderVisibleLines();
      const prioritise = Config.Gallery.enableOnScrollThumbnailPrioritising === true;
      for (const pc of this.photoComponents()) {
        if (prioritise && pc.ScrollListener) {
          pc.onScroll();
        }
        pc.retryFailedThumbnail();
      }
    });
  }

  /**
   * Renders the lines of the shown part of the page.
   * While the scroll handle is dragged (e.g. across thousands of photos), only every few frames:
   * the photos it passes would not even show up, but would ask for their thumbnails.
   */
  private renderVisibleLines(): void {
    if (!this.handleDragged) {
      this.updateViewport();
      return;
    }
    const wait = this.lastDragRender + DRAG_RENDER_INTERVAL_MS - performance.now();
    if (wait <= 0) {
      this.lastDragRender = performance.now();
      this.updateViewport();
      return;
    }
    if (this.dragRenderTimer === null) {
      this.dragRenderTimer = window.setTimeout(() => {
        this.dragRenderTimer = null;
        this.renderVisibleLines();
      }, wait);
    }
  }

  /** The scroll handle of a touch screen got grabbed or released. */
  onScrollHandleDrag(dragged: boolean): void {
    this.handleDragged = dragged;
    if (dragged) {
      return;
    }
    if (this.dragRenderTimer != null) {
      clearTimeout(this.dragRenderTimer);
      this.dragRenderTimer = null;
    }
    this.updateViewport();
  }

  private updateViewport(): void {
    if (!this.isAfterViewInit && this.containerWidth() === 0) {
      return;
    }
    this.scroller.update();
  }

  /**
   * Renders the lines at a line, then scrolls there (offset px below its top), see GridScroller.scrollToAfterRender().
   * Not if the grid gets another layout until then.
   */
  private scrollToLineAfterRender(layout: GridLayout, line: number, offset: number): void {
    this.scroller.scrollToAfterRender(() => this.layout() === layout ? layout.top(line) + offset : null);
  }

  /** The top of the grid in the page. */
  private getGridTop(): number {
    return this.gridContainer().nativeElement.getBoundingClientRect().top + PageHelper.ScrollY;
  }

  /**
   * Corrects the estimated heights of the rendered lines with their real ones. The lines below move with it, so
   * the page scrolls by the change of the lines above the screen: what is on the screen stays where it is.
   */
  private measureLines(): void {
    const layout = this.layout();
    if (!layout || this.destroyed) {
      return;
    }
    // the first line on the screen stays where it is on the screen
    const screenTop = this.scroller.screenTop();
    const anchor = layout.lineAt(screenTop);
    const anchorTop = layout.top(anchor);
    if (!this.setMeasuredHeights(layout)) {
      return;
    }
    layout.updateTops();
    this.layoutVersion.update(v => v + 1);
    const moved = screenTop > 0 && screenTop >= anchorTop ? layout.top(anchor) - anchorTop : 0;
    this.scroller.restoreScreenTop(screenTop + moved);
    this.updateViewport();
  }

  /** Sets the heights of the rendered lines and of the group header in the layout. Returns true if any changed. */
  private setMeasuredHeights(layout: GridLayout): boolean {
    const container = this.linesContainer().nativeElement;
    const elements = container.children;
    const lines = this.linesInDom;
    if (elements.length !== lines.length) {
      return false;
    }
    let changed = false;
    const headerHeight = container.querySelector<HTMLElement>('.group-header')?.getBoundingClientRect().height ?? 0;
    if (headerHeight > 0) {
      GalleryGridComponent.headerHeight = headerHeight;
      changed = layout.setHeaderHeight(headerHeight);
    }
    for (let i = 0; i < elements.length; ++i) {
      const height = elements[i].getBoundingClientRect().height;
      // 0: not laid out (e.g. the gallery is hidden)
      if (height > 0 && lines[i].layout === layout) {
        changed = layout.setHeight(lines[i].index, height) || changed;
      }
    }
    return changed;
  }

  /**
   * New content with the same geometry (e.g. a loaded group of grey tiles above the screen, see keepContentAnchor):
   * what is on the top of the screen stays there. The page scrolls after the render, but the lines of that place
   * are rendered at once.
   */
  private keepContent(layout: GridLayout | null): void {
    const previous = this.previousLayout;
    this.previousLayout = layout;
    if (!this.keepContentAnchor() || !previous || !layout || previous === layout || this.destroyed ||
      !this.isAfterViewInit || !previous.sameGeometry(layout)) {
      return;
    }
    // the page still shows the previous layout
    const y = this.scroller.screenTopIn(previous.totalHeight);
    const resolve = GalleryGridComponent.anchorAt(previous, y);
    if (!resolve) {
      return;
    }
    const target = resolve(layout);
    if (target === null || Math.abs(target - y) < 0.5) {
      return;
    }
    this.scroller.scrollToAfterRender(() => this.layout() === layout ? resolve(layout) : null);
  }

  /**
   * The place at y (in the grid) of the layout, as a function that finds it in another layout; null if nothing to keep.
   * A line of media: the same media. A group of grey tiles: its nearer edge (it is loaded from its top);
   * once it is gone, the top of the group after it.
   */
  static anchorAt(layout: GridLayout, y: number): ((other: GridLayout) => number | null) | null {
    if (y <= 0 || layout.length === 0) {
      return null;
    }
    const media = layout.firstMediaAt(y);
    if (media) {
      const offset = y - layout.top(layout.lineOf(media));
      return other => {
        const line = other.lineOf(media);
        return line === -1 ? null : other.top(line) + offset;
      };
    }
    const group = layout.groupAt(y);
    const key = group?.key;
    if (!group || key === undefined) {
      return null;
    }
    // the groups below are found in the layout they are measured in
    const top = layout.groupTop(group)!;
    const bottom = layout.groupBottom(group)!;
    const fromTop = y - top <= bottom - y;
    const next = layout.groupAfter(group);
    const nextOffset = next ? y - layout.groupTop(next)! : 0;
    return other => {
      const same = other.groupByKey(key);
      if (same) {
        return fromTop ? other.groupTop(same)! + (y - top) : other.groupBottom(same)! - (bottom - y);
      }
      const after = next?.key !== undefined ? other.groupByKey(next.key) : null;
      return after ? other.groupTop(after)! + nextOffset : null;
    };
  }

  /**
   * Relayouts the grid (e.g. a new width) so that the first photo on the screen stays on the top of the screen.
   */
  private keepFirstVisibleMedia(relayout: () => void): void {
    // the first one that is not scrolled out at the top or hidden behind the navbar; also if it is not rendered
    const navbarBottom = PageHelper.NavbarBottom;
    const before = this.layout();
    const y = this.scroller.screenTop() + navbarBottom;
    const media = before?.firstMediaAt(y) ?? null;
    // grey tiles on the top (e.g. the Timeline right after a scrubber jump): the same part of their group stays there
    const group = !media && before ? GalleryGridComponent.groupPartAt(before, y) : null;
    relayout();
    const layout = this.layout();
    if (!layout || layout === before) {
      return;
    }
    if (group) {
      this.scroller.scrollToAfterRender(() => {
        const target = this.layout() === layout ? group(layout) : null;
        return target === null ? null : target - navbarBottom;
      });
      return;
    }
    const line = media ? layout.lineOf(media) : -1;
    if (line === -1) {
      return;
    }
    this.scrollToLineAfterRender(layout, line, -navbarBottom);
  }

  /**
   * The place at y (in the grid) as the same part of its group (e.g. a third into a day of grey tiles),
   * as a function that finds it in a layout of another size or width; null above the grid.
   * Unlike anchorAt(), the group keeps its content but not its height.
   */
  static groupPartAt(layout: GridLayout, y: number): ((other: GridLayout) => number | null) | null {
    if (y <= 0 || layout.length === 0) {
      return null;
    }
    const group = layout.groupAt(y);
    if (!group) {
      return null;
    }
    const top = layout.groupTop(group)!;
    const height = layout.groupBottom(group)! - top;
    const part = height > 0 ? Math.min(1, Math.max(0, (y - top) / height)) : 0;
    return other => {
      // the Timeline keys its groups by day; otherwise the relayout keeps the group objects
      const same = (group.key !== undefined ? other.groupByKey(group.key) : null) ?? group;
      const otherTop = other.groupTop(same);
      return otherTop === null ? null : otherTop + part * (other.groupBottom(same)! - otherTop);
    };
  }

  /**
   * Browser back or forward to this page: scrolls to its last scroll position.
   * The grid has the height of all its lines from the start, so it can scroll there right away.
   * Runs after every render until the user scrolls: the first one may still show the previous content (e.g. the search).
   */
  private restoreScroll(): void {
    if (!this.mediaGroups()?.length || this.scrollRestoration.restoreTarget() === null) {
      return;
    }
    afterNextRender(() => {
      const y = this.scrollRestoration.restoreTarget();
      if (y === null || this.destroyed) {
        return;
      }
      // y is in the whole grid (see ScrollRestorationService.setScrollOffset()): a huge grid shows that part first
      const layout = this.layout();
      const gridY = y - this.getGridTop();
      if (layout && gridY > 0 && this.scroller.isWindowed()) {
        const line = layout.lineAt(gridY);
        this.scrollToLineAfterRender(layout, line, gridY - layout.top(line));
        return;
      }
      this.scroller.scrollTo(y);
    }, {injector: this.injector});
  }

  private updateContainerDimensions(): void {
    const gridContainer = this.gridContainer();
    if (!gridContainer) {
      return;
    }

    const scrollY = PageHelper.OverflowY;
    PageHelper.showScrollY('grid');
    const width = gridContainer.nativeElement.parentElement?.clientWidth ?? 0;
    // if the width changed a bit or the height changed a lot
    if (
      this.containerWidth() !== width ||
      this.screenHeight() < window.innerHeight * 0.75 ||
      this.screenHeight() > window.innerHeight * 1.25
    ) {
      this.screenHeight.set(window.innerHeight);
      this.containerWidth.set(width);
    }
    PageHelper.OverflowY = scrollY;
  }
}

// rendered above and below the screen, so a scroll shows rendered photos
const RENDER_BUFFER_SCREENS = 1;
// the lines render this often while the scroll handle is dragged
const DRAG_RENDER_INTERVAL_MS = 150;

const GRID_PARAMS: Record<GridSizes, Omit<GridLayoutParams, 'width' | 'screenHeight' | 'headerHeight'>> = {
  [GridSizes.extraSmall]: {targetColCount: 12, minRowCount: 5, maxRowCount: 10, imageMargin: 1},
  [GridSizes.small]: {targetColCount: 8, minRowCount: 3, maxRowCount: 8, imageMargin: 1.5},
  [GridSizes.medium]: {targetColCount: 5, minRowCount: 2, maxRowCount: 5, imageMargin: 2},
  [GridSizes.large]: {targetColCount: 2, minRowCount: 1, maxRowCount: 3, imageMargin: 2},
  [GridSizes.extraLarge]: {targetColCount: 1, minRowCount: 1, maxRowCount: 2, imageMargin: 2},
};

interface RenderedTile {
  gridMedia: GridMedia;
  shownBefore: boolean; // this grid rendered it already
}

interface RenderedSegment extends Omit<GridSegment, 'media'> {
  blogOpen: boolean;
  tiles: RenderedTile[];
  placeholder?: GridPlaceholder;
  // the @for of the grey tiles
  skeletons: number[];
}

interface RenderedLine {
  key: string;
  index: number; // in the layout
  layout: GridLayout;
  segments: RenderedSegment[];
}
