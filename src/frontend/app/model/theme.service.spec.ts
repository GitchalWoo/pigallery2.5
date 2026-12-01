import {Config} from '../../../common/config/public/Config';
import {ThemeModes} from '../../../common/config/public/ClientConfig';
import {type GalleryCacheService} from '../ui/gallery/cache.gallery.service';
import {ThemeService} from './theme.service';

describe('ThemeService phone metadata', () => {
  const meta = document.createElement('meta');
  const documentStyles = document.createElement('style');
  const oldEnabled = Config.Gallery.Themes.enabled;
  const oldDesign = document.documentElement.getAttribute('data-gallery-design');
  const oldMode = document.documentElement.getAttribute('data-bs-theme');
  let extraLinks: HTMLLinkElement[] = [];

  beforeEach(() => {
    meta.name = 'theme-color';
    meta.content = '#000000';
    documentStyles.textContent = `
      html[data-gallery-design="legacy"] body { background-color: rgb(255, 255, 255); }
      html[data-gallery-design="prism"] body { background-color: rgb(236, 241, 250); }
      html[data-bs-theme="dark"] body { background-color: rgb(25, 27, 31); }
    `;
    document.head.append(meta, documentStyles);
    Config.Gallery.Themes.enabled = true;
  });

  afterEach(() => {
    meta.remove();
    documentStyles.remove();
    extraLinks.forEach(link => link.remove());
    extraLinks = [];
    vi.restoreAllMocks();
    Config.Gallery.Themes.enabled = oldEnabled;
    for (const [attribute, value] of [['data-gallery-design', oldDesign], ['data-bs-theme', oldMode]]) {
      if (value === null) {
        document.documentElement.removeAttribute(attribute!);
      } else {
        document.documentElement.setAttribute(attribute!, value);
      }
    }
  });

  const createService = (mode = ThemeModes.light): ThemeService => new ThemeService({
    getThemeMode: () => mode,
    setThemeMode: vi.fn(),
  } as unknown as GalleryCacheService);

  it.each([['legacy', 'rgb(255, 255, 255)'], ['prism', 'rgb(236, 241, 250)']])(
    'uses the visible %s background as light and dark modes change', (design, light) => {
      document.documentElement.setAttribute('data-gallery-design', design);
      const service = createService();
      expect(meta.content).toBe(light);
      service.setMode(ThemeModes.dark);
      expect(meta.content).toBe('rgb(25, 27, 31)');
      service.setMode(ThemeModes.light);
      expect(meta.content).toBe(light);
    }
  );

  it('keeps the fallback when the page background is transparent', () => {
    documentStyles.textContent = 'body { background-color: transparent; }';
    createService();
    expect(meta.content).toBe('#000000');
  });

  it('re-syncs theme-color after a pending stylesheet link finishes loading', () => {
    documentStyles.textContent = 'body { background-color: rgb(255, 255, 255); }';
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    document.head.append(link);
    extraLinks.push(link);

    createService(ThemeModes.dark);
    expect(meta.content).toBe('rgb(255, 255, 255)');

    documentStyles.textContent += ' html[data-bs-theme="dark"] body { background-color: rgb(25, 27, 31); }';
    link.dispatchEvent(new Event('load'));
    expect(meta.content).toBe('rgb(25, 27, 31)');
  });

  it('re-syncs theme-color on window load when initial styling runs before load completes', () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
    documentStyles.textContent = 'body { background-color: rgb(255, 255, 255); }';

    createService(ThemeModes.dark);
    expect(meta.content).toBe('rgb(255, 255, 255)');

    documentStyles.textContent += ' html[data-bs-theme="dark"] body { background-color: rgb(25, 27, 31); }';
    window.dispatchEvent(new Event('load'));
    expect(meta.content).toBe('rgb(25, 27, 31)');
  });
});

describe('ThemeService state', () => {
  const oldEnabled = Config.Gallery.Themes.enabled;
  const oldMode = document.documentElement.getAttribute('data-bs-theme');
  let listeners: ((event: MediaQueryListEvent) => void)[];
  let systemDark: boolean;

  beforeEach(() => {
    Config.Gallery.Themes.enabled = true;
    listeners = [];
    systemDark = false;
    vi.spyOn(window, 'matchMedia').mockImplementation(() => ({
      get matches() {
        return systemDark;
      },
      addEventListener: (_: string, l: (event: MediaQueryListEvent) => void) => listeners.push(l),
      removeEventListener: (_: string, l: (event: MediaQueryListEvent) => void) => {
        listeners = listeners.filter(x => x !== l);
      },
    }) as unknown as MediaQueryList);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Config.Gallery.Themes.enabled = oldEnabled;
    if (oldMode === null) {
      document.documentElement.removeAttribute('data-bs-theme');
    } else {
      document.documentElement.setAttribute('data-bs-theme', oldMode);
    }
  });

  const createService = (mode: ThemeModes | null) => {
    const setThemeMode = vi.fn();
    const service = new ThemeService({getThemeMode: () => mode, setThemeMode} as unknown as GalleryCacheService);
    return {service, setThemeMode};
  };

  it('applies the cached dark mode while it is constructed, before the app renders', () => {
    const {service} = createService(ThemeModes.dark);
    expect(service.mode()).toBe(ThemeModes.dark);
    expect(service.darkMode()).toBe(true);
    expect(document.documentElement.getAttribute('data-bs-theme')).toBe('dark');
  });

  it('applies the default light mode too, though setMode has nothing to change', () => {
    document.documentElement.setAttribute('data-bs-theme', 'dark');
    const {service} = createService(ThemeModes.light);
    expect(service.darkMode()).toBe(false);
    expect(document.documentElement.hasAttribute('data-bs-theme')).toBe(false);
  });

  it('cycles light, dark and auto, and stores each mode', () => {
    const {service, setThemeMode} = createService(ThemeModes.light);
    service.toggleMode();
    expect(service.mode()).toBe(ThemeModes.dark);
    expect(service.darkMode()).toBe(true);
    service.toggleMode();
    expect(service.mode()).toBe(ThemeModes.auto);
    expect(service.darkMode()).toBe(false); // the system is light
    service.toggleMode();
    expect(service.mode()).toBe(ThemeModes.light);
    expect(setThemeMode.mock.calls.map(c => c[0])).toEqual([ThemeModes.dark, ThemeModes.auto, ThemeModes.light]);
  });

  it('follows the system preference in auto mode only', () => {
    const {service} = createService(ThemeModes.auto);
    expect(service.darkMode()).toBe(false);
    expect(listeners.length).toBe(1);

    listeners[0]({matches: true} as MediaQueryListEvent);
    expect(service.darkMode()).toBe(true);
    expect(document.documentElement.getAttribute('data-bs-theme')).toBe('dark');

    service.setMode(ThemeModes.light);
    expect(listeners.length).toBe(0);
    expect(service.darkMode()).toBe(false);
  });
});
