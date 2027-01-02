import {PRISM_THEME} from '../../common/config/public/PrismTheme';
import {Express, NextFunction, Request, Response} from 'express';
import * as path from 'node:path';
import * as ejs from 'ejs';
import {promises as fs, type Stats} from 'node:fs';
import {randomBytes} from 'node:crypto';
import {Config} from '../../common/config/private/Config';
import {ProjectPath} from '../ProjectPath';
import {AuthenticationMWs} from '../middlewares/user/AuthenticationMWs';
import {CookieNames} from '../../common/CookieNames';
import {ErrorCodes, ErrorDTO, getErrorCode, errorMessage} from '../../common/entities/Error';
import {UserDTO} from '../../common/entities/UserDTO';
import {ServerTimeEntry} from '../middlewares/ServerTimingMWs';
import {QueryParams} from '../../common/QueryParams';
import {PhotoProcessing} from '../model/fileaccess/fileprocessing/PhotoProcessing';
import {ObjectManagers} from '../model/ObjectManagers';
import {CSRFProtection} from '../middlewares/CSRFProtection';
import {SafePath} from '../model/fileaccess/SafePath';
import {HTTPSecurity} from '../middlewares/HTTPSecurity';
import {isDefaultGeocoderEndpoint} from '../model/database/LocationManager';

const localizedBundleName = /^([a-z0-9-]+)\.(?:main|chunk|polyfills)-[a-f0-9]{32}\.js$/;
const hashedStylesheetName = /^styles-[A-Z0-9]{8}\.css$/;
const hashedStylesheetAssetName = /^[\w.-]+-[A-Z0-9]{8}\.(?:avif|gif|ico|jpe?g|png|svg|webp|eot|otf|ttf|woff2?)$/;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- augmenting the global Express.Request needs the namespace
  namespace Express {
    interface Request {
      locale?: string;
      localePath?: string;
      tpl?: Record<string, unknown>;
      timing?: Record<string, ServerTimeEntry>;
    }

    interface Response {
      tpl?: Record<string, unknown>;
    }
    interface Locals {
      pageUser?: UserDTO;
    }
  }
}

export class PublicRouter {
  /** A weak ETag of a frontend file, like Express's (size and modification time), with the language. */
  public static localeETag(locale: string, stat: Pick<Stats, 'size' | 'mtime'>): string {
    return 'W/"' + locale + '-' + stat.size.toString(16) + '-' + stat.mtime.getTime().toString(16) + '"';
  }

  public static route(app: Express): void {
    const getLocale = (req: Request): string => {
      let selectedLocale = req.locale;
      const language: unknown = req.cookies?.[CookieNames.lang];
      if (typeof language === 'string' && (Config.Server.languages ?? []).includes(language)) {
        selectedLocale = language;
      }
      if (!selectedLocale) {
        const match = typeof req.acceptsLanguages === 'function' ? req.acceptsLanguages(Config.Server.languages ?? []) : 'en';
        selectedLocale = (typeof match === 'string' && match) ? match : 'en';
      }
      return selectedLocale;
    };

    const setLocale = (req: Request, res: Response, next: NextFunction) => {
      req.localePath = getLocale(req);
      res.cookie(CookieNames.lang, req.localePath);
      next();
    };

    // index.html should not be cached as it contains template that can change
    const renderIndex = async (req: Request, res: Response, next: NextFunction) => {
      try {
        const filename = path.join(ProjectPath.FrontendFolder, req.localePath ?? 'en', 'index.html');
        const template = await fs.readFile(filename, 'utf8');
        const nonce = randomBytes(24).toString('base64');
        // Angular copies the marker to the scripts and styles it emits. Replace it before interpolating data.
        const html = ejs.render(template.replaceAll('__PIGALLERY_CSP_NONCE__', nonce), {
          ...res.tpl,
          inlineJson: (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c'),
        }, {filename});
        HTTPSecurity.setContentSecurityPolicy(res, nonce);
        res.set('Cache-Control', 'private, no-store');
        res.send(html);
      } catch (err) {
        next(new ErrorDTO(ErrorCodes.GENERAL_ERROR, errorMessage(err)));
      }
    };

    // /<locale>/<page> links (e.g. from the language menu) set the language, then open the same page
    const redirectToLocalePage = (req: Request, res: Response, next: NextFunction) => {
      const locale = req.params['locale'] as string;
      if ((Config.Server.languages ?? []).indexOf(locale) === -1) {
        return next();
      }
      res.cookie(CookieNames.lang, locale);
      // req.path is still url encoded, so the page is passed on as it is
      const page = req.path.substring(locale.length + 1);
      // keep the query, but drop the ln of an earlier language switch
      const queryStart = req.originalUrl.indexOf('?');
      const query = queryStart === -1 ? [] : req.originalUrl.substring(queryStart + 1)
        .split('&').filter((p) => p !== '' && !p.startsWith('ln='));
      query.push('ln=' + encodeURIComponent(locale));
      let target = Config.Server.getAppUrl(page);
      // stay within the app: never a protocol-relative (//host or /\host) location
      if (/^[/\\]{2}/.test(target) || target.includes('\\')) {
        target = Config.Server.getAppUrl();
      }
      res.redirect(target + '?' + query.join('&'));
    };

    const addTPl = (req: Request, res: Response, next: NextFunction) => {
      res.tpl = {};
      const user = res.locals.pageUser;
      const isExternalAuth = req.session.externalAuth?.provider === 'cloudflare';
      res.tpl['user'] = user ? {
        id: user.id,
        name: user.name,
        role: user.role,
        usedSharingKey: user.usedSharingKey,
        ...(user.usedSharingKey ? {preventDownload: user.preventDownload === true} : {}),
        ...(isExternalAuth ? {externalAuth: true} : {}),
        projectionKey: user.projectionKey,
      } satisfies UserDTO : null;
      const confCopy = Config.getClientConfig();
      // Escaping html tags, like <script></script>
      confCopy.Server.customHTMLHead =
        confCopy.Server.customHTMLHead
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#039;');
      res.tpl['Config'] = confCopy;
      res.tpl['baseHref'] = Config.Server.getAppUrl();
      res.tpl['customHTMLHead'] = Config.Server.customHTMLHead;
      const selectedTheme = Config.Gallery.Themes.availableThemes.find(th => th.name === Config.Gallery.Themes.selectedTheme)?.theme ?? (Config.Gallery.Themes.selectedTheme === 'prism' ? PRISM_THEME : '');
      res.tpl['usedTheme'] = Config.Gallery.Themes.enabled ? selectedTheme : '';

      res.tpl['UIExtensionConfigs'] = ObjectManagers.getInstance().ExtensionManager.getUIExtensionConfigs();
      res.tpl['GeocoderDefaultOSM'] = isDefaultGeocoderEndpoint();

      return CSRFProtection.issueToken(req, res, next);
    };

    app.get('/heartbeat', (req: Request, res: Response) => {
      res.sendStatus(200);
    });

    const manifestIconSizes = [192, 512];
    app.get('/manifest.json', (req: Request, res: Response) => {
      const appUrl = Config.Server.getAppUrl();
      res.type('application/manifest+json').send({
        name: Config.Server.applicationTitle,
        icons: [
          {
            src: 'icon_auto.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any'
          },
          {
            src: 'icon_padding_auto.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'maskable'
          },
          ...manifestIconSizes.map(size => ({
            src: `icon_${size}.png`,
            sizes: `${size}x${size}`,
            type: 'image/png',
            purpose: 'any',
          })),
        ],
        display: 'standalone',
        categories: [
          'photo'
        ],
        id: appUrl,
        scope: appUrl,
        start_url: appUrl,
        background_color: '#000000',
        theme_color: '#000000',
      });
    });

    const getIcon = (theme: string | null = null, paddingPercent = 0, size?: number): string => {
      const vBs = (Config.Server.svgIcon.viewBox || '').split(' ').slice(0, 4).map(s => parseFloat(s));
      vBs[0] = vBs[0] || 0;
      vBs[1] = vBs[1] || 0;
      vBs[2] = vBs[2] || 512;
      vBs[3] = vBs[3] || 512;

      // make icon rectangle
      //add padding to all sides equally. ie: center icon
      const icon_size = Math.max(vBs[2], vBs[3]);
      const pw = icon_size - vBs[2];
      const ph = icon_size - vBs[3];
      vBs[0] -= pw / 2;
      vBs[1] -= ph / 2;
      vBs[2] = icon_size;
      vBs[3] = icon_size;

      const getCanvasSize = () => Math.max(vBs[2], vBs[3]);

      const addPadding = (p: number) => {
        if (p <= 0) {
          return;
        }
        const size = getCanvasSize();
        vBs[0] -= size * (p / 2);
        vBs[1] -= size * (p / 2);
        vBs[2] += size * (p);
        vBs[3] += size * (p);
      };

      addPadding(paddingPercent);


      const canvasSize = getCanvasSize();
      const canvasStart = {
        x: vBs[0],
        y: vBs[1]
      };
      return '<svg ' +
        ' xmlns="http://www.w3.org/2000/svg"' +
        (size ? ` width="${size}" height="${size}"` : '') +
        ' viewBox="' + vBs.join(' ') + '">' +
        (theme === 'auto' ? ('<style>' +
            '    path, circle {' +
            '      fill: black;' +
            '    }' +
            '   circle.bg,rect.bg {' +
            '    fill: white;' +
            '   }' +
            '    @media (prefers-color-scheme: dark) {' +
            '      path, circle {' +
            '        fill: white;' +
            '      }' +
            '   circle.bg,rect.bg {' +
            '    fill: black;' +
            '   }' +
            '    }' +
            '  </style>') :
          (theme != null ?
            ('<style>' +
              '    path, circle {' +
              '      fill: ' + theme + ';' +
              '    }' +
              '   circle.bg {' +
              '    fill: black;' +
              '   }' +
              '  </style>')
            : '<style>' +
            '   circle.bg,rect.bg {' +
            '    fill: white;' +
            '   }' +
            '  </style>')) +
        `<rect class="bg" x="${canvasStart.x}" y="${canvasStart.y}" width="${canvasSize}" height="${canvasSize}" rx="${size ? 0 : 15}" />` +
        Config.Server.svgIcon.items + '</svg>';
    };

    app.get('/icon.svg', (req: Request, res: Response) => {
      res.set('Cache-Control', 'no-cache');
      res.header('Content-Type', 'image/svg+xml');
      res.send(getIcon());
    });


    app.get('/icon_padding_auto.svg', (req: Request, res: Response) => {
      res.set('Cache-Control', 'no-cache');
      res.header('Content-Type', 'image/svg+xml');
      // Use 40% padding: https://w3c.github.io/manifest/#icon-masks
      res.send(getIcon('auto', 0.7));
    });


    app.get('/icon_auto.svg', (req: Request, res: Response) => {
      res.set('Cache-Control', 'no-cache');
      res.header('Content-Type', 'image/svg+xml');
      res.send(getIcon('auto'));
    });

    app.get('/icon_white.svg', (req: Request, res: Response) => {
      res.set('Cache-Control', 'no-cache');
      res.header('Content-Type', 'image/svg+xml');
      res.send(getIcon('white'));
    });


    app.get('/icon.png', async (req: Request, res: Response, next: NextFunction) => {
      try {
        const p = path.join(ProjectPath.TempFolder, '/icon.png');
        const outP = await PhotoProcessing.renderSVG(Config.Server.svgIcon, p);
        res.set('Cache-Control', 'no-cache');
        res.sendFile(outP, {cacheControl: false, dotfiles: 'allow'});
      } catch (e) {
        return next(e);
      }
    });

    app.get('/icon_white.png', async (req: Request, res: Response, next: NextFunction) => {
      try {
        const p = path.join(ProjectPath.TempFolder, '/icon_inv.png');
        const outP = await PhotoProcessing.renderSVG(Config.Server.svgIcon, p, 'white');
        res.set('Cache-Control', 'no-cache');
        res.sendFile(outP, {cacheControl: false, dotfiles: 'allow'});
      } catch (e) {
        return next(e);
      }
    });

    for (const size of [180, ...manifestIconSizes]) {
      const filename = `icon_${size}.png`;
      app.get('/' + filename, async (req: Request, res: Response, next: NextFunction) => {
        try {
          const outPath = await PhotoProcessing.renderSVGString(
            getIcon(null, 0, size), size, path.join(ProjectPath.TempFolder, filename)
          );
          res.set('Cache-Control', 'no-cache');
          res.sendFile(outPath, {cacheControl: false, dotfiles: 'allow'});
        } catch (error) {
          next(error);
        }
      });
    }

    app.get(
      [
        '/',
        '/login',
        '/error',
        /^\/gallery(?:\/.*)?$/,
        '/share/:' + QueryParams.gallery.sharingKey_params,
        '/shareLogin',
        '/admin',
        '/profile',
        '/duplicates',
        '/faces',
        '/albums',
        '/timeline',
        '/invalidSharing',
        /^\/search(?:\/.*)?$/,
      ],
      AuthenticationMWs.tryAuthenticate,
      addTPl, // add template after authentication was successful
      setLocale,
      renderIndex
    );
    app.get(/^\/(?<locale>[^/]+)(?:\/.*)?$/, redirectToLocalePage);

    const isApiPath = (requestPath: string): boolean => {
      const apiPath = Config.Server.apiPath.toLowerCase();
      const lowerPath = requestPath.toLowerCase();
      return lowerPath === apiPath || lowerPath.startsWith(apiPath + '/');
    };

    const renderFile = (subDir = '') => {
      return async (req: Request, res: Response, next: NextFunction) => {
        if (!subDir && isApiPath(req.path)) {
          return next();
        }
        const name = req.params['file'] as string;
        const bundleLocale = subDir ? undefined : localizedBundleName.exec(name)?.[1];
        if (bundleLocale && !Config.Server.languages?.includes(bundleLocale)) return next();
        // Another tab may have changed the language cookie since this bundle was loaded.
        const locale = bundleLocale ?? getLocale(req);
        const immutable = subDir ? hashedStylesheetAssetName.test(name) :
          !!bundleLocale || hashedStylesheetName.test(name);
        let file: string;
        let stat: Stats;
        try {
          const base = path.join(ProjectPath.FrontendFolder, locale, subDir);
          file = await SafePath.resolveExisting(base, name);
          stat = await fs.stat(file);
        } catch (err) {
          const code = getErrorCode(err);
          if (code === 'ENOENT' || code === 'ENOTDIR') {
            return subDir ? res.sendStatus(404) : next();
          }
          return res.sendStatus(403);
        }
        // Unhashed files can share a URL between locales and can have identical size and mtime.
        res.sendFile(file, {
          cacheControl: false,
          lastModified: false,
          headers: {
            'Cache-Control': immutable ? 'max-age=31536000, immutable' : 'no-cache',
            'ETag': PublicRouter.localeETag(locale, stat),
          },
          dotfiles: 'allow',
        });
      };
    };

    app.get('/assets', (_req, res) => res.sendStatus(404));
    app.get(
      new RegExp('^/assets/(?<file>.+)$'),
      AuthenticationMWs.normalizePathParam('file'),
      renderFile('assets')
    );
    app.get(
      '/:file',
      AuthenticationMWs.normalizePathParam('file'),
      renderFile()
    );
    app.get(
      '/{*rest}',
      (req: Request, res: Response, next: NextFunction) => {
        if (isApiPath(req.path)) {
          return next('route');
        }
        const rest = req.params['rest'];
        const page = Array.isArray(rest) ? rest.join('/') : rest || '';
        if (/^assets(?:\/|$)/i.test(page) || path.posix.extname(page)) {
          return res.sendStatus(404);
        }
        res.status(404);
        next();
      },
      AuthenticationMWs.tryAuthenticate,
      addTPl,
      setLocale,
      renderIndex
    );
  }
}
