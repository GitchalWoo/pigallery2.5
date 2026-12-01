import {Injectable, signal} from '@angular/core';
import {ThemeModes} from '../../../common/config/public/ClientConfig';
import {Config} from '../../../common/config/public/Config';
import {GalleryCacheService} from '../ui/gallery/cache.gallery.service';


@Injectable({
  providedIn: 'root'
})
export class ThemeService {
  private readonly _mode = signal<ThemeModes>(ThemeModes.light);
  public readonly mode = this._mode.asReadonly();
  private readonly _darkMode = signal(false);
  public readonly darkMode = this._darkMode.asReadonly();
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
    // applied right away (not in an effect), so the page has its theme before the app renders;
    // setMode returns early for the default light mode, so apply it here once
    this.applyMode(this.darkMode());
    this.syncThemeColorOnStylesheetLoad();
  }

  private modeListener?: (event: MediaQueryListEvent) => void;
  private stylesheetSyncRegistered = false;

  listenToModePreference() {
    if (this.mode() !== ThemeModes.auto) {
      return;
    }
    this.setDarkMode(window.matchMedia('(prefers-color-scheme: dark)').matches);

    this.stopListening();
    this.modeListener = (event: MediaQueryListEvent) => {
      this.setDarkMode(event.matches);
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
    if (this.mode() === mode) {
      return;
    }
    this._mode.set(mode);
    if (mode === ThemeModes.light) {
      this.setDarkMode(false);
      this.stopListening();
    } else if (mode === ThemeModes.dark) {
      this.setDarkMode(true);
      this.stopListening();
    } else if (mode === ThemeModes.auto) {
      this.listenToModePreference();
    }
    this.cachingService.setThemeMode(mode);
  }


  toggleMode() {
    switch (this.mode()) {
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

  private setDarkMode(dark: boolean): void {
    this._darkMode.set(dark);
    this.applyMode(dark);
  }
}
