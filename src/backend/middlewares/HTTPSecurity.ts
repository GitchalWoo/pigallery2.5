import {NextFunction, Request, Response} from 'express';
import {Config} from '../../common/config/private/Config';
import {CSPMode} from '../../common/config/private/PrivateConfig';
import {MAPBOX_TILE_ORIGIN, MapProviders, OPEN_STREET_MAP_TILES} from '../../common/config/public/ClientConfig';
import {ErrorCodes, ErrorDTO} from '../../common/entities/Error';

const BASELINE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), fullscreen=(self), clipboard-write=(self)',
};

const ORIGIN = /^https?:\/\/(?:[a-z\d.-]+|\[[a-f\d:.]+\])(?::\d+)?$/i;

function normalizeOrigin(value: string): string | undefined {
  if (!ORIGIN.test(value)) {
    return undefined;
  }
  return URL.canParse(value) ? new URL(value).origin : undefined;
}

function tileOrigins(): string[] {
  if (!Config.Map.enabled) {
    return [];
  }
  if (Config.Map.mapProvider === MapProviders.Mapbox) {
    return [MAPBOX_TILE_ORIGIN];
  }
  const templates = Config.Map.mapProvider === MapProviders.OpenStreetMap
    ? [OPEN_STREET_MAP_TILES]
    : Config.Map.customLayers.map(layer => layer.url);
  const origins = new Set<string>();
  for (const template of templates) {
    // Leaflet uses a, b and c by default. Relative tile paths are covered by 'self'.
    const urls = template.includes('{s}') ? ['a', 'b', 'c'].map(s => template.replaceAll('{s}', s)) : [template];
    for (const url of urls) {
      const candidates = url.startsWith('//') ? ['https:' + url, 'http:' + url] : [url];
      for (const candidate of candidates) {
        const parsed = URL.parse(candidate);
        if (parsed && (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
          !parsed.username && !parsed.password && ORIGIN.test(parsed.origin)) {
          origins.add(parsed.origin);
        }
      }
    }
  }
  return [...origins];
}

export class HTTPSecurity {
  static setHeaders(this: void, req: Request, res: Response, next: NextFunction): void {
    if (Config.Server.securityHeaders) {
      res.set(BASELINE_HEADERS);
    }
    if (Config.Server.hsts && req.secure) {
      res.set('Strict-Transport-Security', 'max-age=31536000');
    }
    next();
  }

  // Mounted at the API path. The reverse proxy strips the configured URL base.
  static checkOrigin(this: void, req: Request, _res: Response, next: NextFunction): void {
    if (!['POST', 'PUT', 'DELETE'].includes(req.method) || /^\/auth\/oidc\/callback\/?$/i.test(req.path)) {
      return next();
    }

    const origin = req.get('Origin');
    // Express consults its trust proxy function for both protocol and host. Host preserves the port.
    const expected = normalizeOrigin(`${req.protocol}://${req.host ?? ''}`);
    if (req.get('Sec-Fetch-Site') === 'cross-site' ||
      (origin !== undefined && (!expected || normalizeOrigin(origin) !== expected))) {
      return next(new ErrorDTO(ErrorCodes.NOT_AUTHORISED, 'Request origin is not allowed'));
    }
    next();
  }

  static setContentSecurityPolicy(res: Response, nonce: string): void {
    const mode = Config.Server.cspMode;
    if (mode === CSPMode.off) {
      return;
    }

    const extra = Config.Server.CSP;
    const sources = (directive: string, builtIn: string[], configured: string[] = []): string => {
      const origins = configured.map(normalizeOrigin).filter(Boolean);
      return [directive, ...new Set([...builtIn, ...origins])].join(' ');
    };
    const self = "'self'";
    const nonceSource = `'nonce-${nonce}'`;
    const policy = [
      "default-src 'none'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'self'",
      "frame-src 'none'",
      "form-action 'self'",
      sources('script-src', [self, nonceSource], extra.scriptOrigins),
      "script-src-attr 'none'",
      sources('style-src', [self, nonceSource], extra.styleOrigins),
      "style-src-attr 'unsafe-inline'",
      sources('img-src', [self, 'data:', 'blob:', ...tileOrigins()], extra.imageOrigins),
      sources('font-src', [self], extra.fontOrigins),
      sources('connect-src', [self], extra.connectOrigins),
      sources('media-src', [self], extra.mediaOrigins),
      "manifest-src 'self'",
    ].join('; ');
    res.set(mode === CSPMode['report-only'] ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy', policy);
  }
}
