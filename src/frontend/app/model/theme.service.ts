import {Injectable} from '@angular/core';
import {BehaviorSubject} from 'rxjs';
import {ThemeModes} from '../../../common/config/public/ClientConfig';
import {Config} from '../../../common/config/public/Config';
import {GalleryCacheService} from '../ui/gallery/cache.gallery.service';


@Injectable({
  providedIn: 'root'
})
export class ThemeService {
  mode: ThemeModes = ThemeModes.light;
  public readonly darkMode = new BehaviorSubject<boolean>(false);
  public readonly matcher = window.matchMedia('(prefers-color-scheme: dark)');

  constructor(private cachingService: GalleryCacheService) {
    this.init();
  }

  public init() {
    const cachedMode = this.cachingService.getThemeMode();
    if (cachedMode) {
      this.setMode(cachedMode);
    } else {
      this.setMode(Config.Gallery.Themes.defaultMode);
    }
    this.darkMode.subscribe((darkMode: boolean) => {
          this.applyMode(darkMode);
        }
    );
    this.syncThemeColorOnStylesheetLoad();
  }

  private modeListener?: (event: MediaQueryListEvent) => void;
  private stylesheetSyncRegistered = false;

  listenToModePreference() {
    if (this.mode !== ThemeModes.auto) {
      return;
    }
    this.darkMode.next(window.matchMedia('(prefers-color-scheme: dark)').matches);

    this.stopListening();
    this.modeListener = (event: MediaQueryListEvent) => {
      this.darkMode.next(event.matches);
    };
    this.matcher.addEventListener('change', this.modeListener);
  }

  stopListening() {
    if (this.modeListener) {
      this.matcher.removeEventListener('change', this.modeListener);
      this.modeListener = undefined;
    }
  }

  applyMode(darkMode: boolean) {
    if (Config.Gallery.Themes.enabled) {
      if (darkMode) {
        document.documentElement.setAttribute('data-bs-theme', 'dark');
      } else {
        document.documentElement.removeAttribute('data-bs-theme');
      }
    }
    this.syncThemeColor();
  }

  syncThemeColor() {
    const background = getComputedStyle(document.body).backgroundColor;
    if (background && background !== 'transparent' && background !== 'rgba(0, 0, 0, 0)') {
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', background);
    }
  }

  private syncThemeColorOnStylesheetLoad() {
    if (this.stylesheetSyncRegistered) {
      return;
    }
    this.stylesheetSyncRegistered = true;
    document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]').forEach((link) => {
      if (!link.sheet) {
        link.addEventListener('load', () => this.syncThemeColor(), {once: true});
      }
    });
    if (document.readyState !== 'complete') {
      window.addEventListener('load', () => this.syncThemeColor(), {once: true});
    }
  }

  setMode(mode: ThemeModes) {
    if (this.mode === mode) {
      return;
    }
    this.mode = mode;
    if (this.mode === ThemeModes.light) {
      this.darkMode.next(false);
      this.stopListening();
    } else if (this.mode === ThemeModes.dark) {
      this.darkMode.next(true);
      this.stopListening();
    } else if (this.mode === ThemeModes.auto) {
      this.listenToModePreference();
    }
    this.cachingService.setThemeMode(this.mode);
  }


  toggleMode() {
    switch (this.mode) {
      case ThemeModes.light:
        this.setMode(ThemeModes.dark);
        break;
      case ThemeModes.dark:
        this.setMode(ThemeModes.auto);
        break;
      case ThemeModes.auto:
        this.setMode(ThemeModes.light);
        break;
    }
  }
}

