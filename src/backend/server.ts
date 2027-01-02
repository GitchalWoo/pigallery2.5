import {Config} from '../common/config/private/Config';
import express from 'express';
import cookieParser from 'cookie-parser';
import * as _http from 'node:http';
import {Server as HttpServer} from 'node:http';

import {ObjectManagers} from './model/ObjectManagers';
import {Logger} from './Logger';
import {LoggerRouter} from './routes/LoggerRouter';
import {ConfigDiagnostics} from './model/diagnostics/ConfigDiagnostics';
import {Localizations} from './model/Localizations';
import {CookieNames} from '../common/CookieNames';
import {Router} from './routes/Router';
import {PhotoProcessing} from './model/fileaccess/fileprocessing/PhotoProcessing';
import {UploadManager} from './model/UploadManager';
import {ExtensionManager} from './model/extension/ExtensionManager';
import {Event} from '../common/event/Event';
import {ConfigClassBuilder} from 'typeconfig/node';
import {ConfigClassOptions} from 'typeconfig/src/decorators/class/IConfigClass';
import {ServerConfig} from '../common/config/private/PrivateConfig';
import {HTTPSecurity} from './middlewares/HTTPSecurity';
import {CSRFProtection} from './middlewares/CSRFProtection';
import {RateLimiter} from './middlewares/RateLimiter';
import {CloudflareAccessMWs} from './middlewares/user/CloudflareAccessMWs';

import {SignedCookieSession} from './middlewares/SignedCookieSession';

declare const process: NodeJS.Process;

const LOG_TAG = '[server]';

export class Server {
  public onStarted = new Event<void>();
  // set by init()
  public app!: express.Express;
  private server!: HttpServer;

  public static instance: Server | null = null;

  public static getInstance(): Server {
    if (!this.instance) {
      this.instance = new Server();
    }
    return this.instance;
  }

  constructor(listen = true) {
    if (!(process.env['NODE_ENV'] === 'production')) {
      Logger.info(
        LOG_TAG,
        'Running in DEBUG mode, set env variable NODE_ENV=production to disable '
      );
    }
    this.init(listen).catch(console.error);
  }

  get Server(): HttpServer {
    return this.server;
  }

  async init(listen = true): Promise<void> {
    this.app = express();
    LoggerRouter.route(this.app);
    this.app.set('view engine', 'ejs');

    Logger.info(LOG_TAG, 'running diagnostics...');
    await ConfigDiagnostics.runDiagnostics({waitForDatabase: true});
    Logger.verbose(
      LOG_TAG,
      () => 'using config from ' +
        (
          ConfigClassBuilder.attachPrivateInterface(Config)
            .__options as ConfigClassOptions<ServerConfig>
        ).configPath +
        ':'
    );
    const SENSITIVE_CONFIG_KEY = /(password|secret|token|credential|cookieSecret)/i;
    Logger.verbose(LOG_TAG, () => JSON.stringify(Config.toJSON({attachDescription: false}), (k: string, v: unknown) => {
      if (typeof k === 'string' && SENSITIVE_CONFIG_KEY.test(k) && typeof v === 'string' && v.length > 0) {
        return '***REDACTED***';
      }
      const MAX_LENGTH = 80;
      if (typeof v === 'string' && v.length > MAX_LENGTH) {
        v = v.slice(0, MAX_LENGTH - 3) + '...';
      }
      return v;
    }, 2));

    // Resolve the external protocol and host before running any request middleware.
    this.app.set('trust proxy', Server.getAppTrustProxyConfig());
    if (Config.Server.trustProxy === 'true') {
      Logger.warn(LOG_TAG, 'Server.trustProxy is "true": forwarded IP, host and protocol are trusted from every client. ' +
        'Restrict trust to the reverse proxy and have it overwrite forwarded headers.');
    }
    this.app.use(HTTPSecurity.setHeaders);
    this.app.use(Config.Server.apiPath, HTTPSecurity.checkOrigin);

    /**
     * Session above all
     */

    this.app.use(
      SignedCookieSession.middleware({
        name: CookieNames.session,
        keys: Config.Server.sessionSecret,
        httpOnly: true,
        sameSite: 'lax',
      })
    );

    /**
     * Parse parameters in POST
     */
    // for parsing application/json
    this.app.use(express.json());
    this.app.use(cookieParser());


    PhotoProcessing.init();
    Localizations.init();
    try {
      // no upload is running yet: whatever is in the upload temp folder was left behind by a previous run
      await UploadManager.removeStaleTempFiles();
    } catch (err) {
      Logger.warn(LOG_TAG, 'Could not remove the stale upload temp files: ' + String(err));
    }

    this.app.use((req, res, next) => {
      const match = req.acceptsLanguages(Config.Server.languages ?? []);
      req.locale = (typeof match === 'string' && match) ? match : 'en';
      next();
    });
    await ObjectManagers.getInstance().init();
    this.app.use(RateLimiter.generalLimiter, CloudflareAccessMWs.enforce);
    this.app.use(ExtensionManager.EXTENSION_API_PATH, CSRFProtection.validateToken, (req, res, next) => {
      const manager = ObjectManagers.getInstance().ExtensionManager;
      if (manager) {
        manager.handleRequest(req, res, next);
      } else {
        next();
      }
    });

    Router.route(this.app);

    // Get PORT from environment and store in Express.
    this.app.set('port', Config.Server.port);

    // Create HTTP server.
    this.server = _http.createServer(this.app);
    // longer than the clients that reuse idle connections (reverse proxies keep theirs for 60 s by default, e.g. nginx):
    // closing one while a client reuses it fails its request (ECONNRESET, or a 502 of the proxy)
    this.server.keepAliveTimeout = 65 * 1000;
    // Node closes a connection whose request headers take longer than headersTimeout (default 60 s); keep it above
    // keepAliveTimeout, so a request on a connection reused at its last moment is not cut off
    this.server.headersTimeout = 66 * 1000;

    // Listen on provided PORT, on all network interfaces.
    if (listen) {
      this.server.listen(Config.Server.port, Config.Server.host);
    }
    this.server.on('error', this.onError);
    this.server.on('listening', this.onListening);
    this.server.on('close', this.onClose);

    // Sigterm handler
    process.removeAllListeners('SIGTERM');
    process.on('SIGTERM', this.SIGTERM);

    if (!listen) {
      this.onStarted.trigger();
    }
  }

  private SIGTERM = () => {
    Logger.info(LOG_TAG, 'SIGTERM signal received');
    this.server.close(() => {
      process.exit(0);
    });
  };

  /**
   *
   * Event listener for HTTP server "error" event.
   */
  private onError = (error: NodeJS.ErrnoException) => {
    if (error.syscall !== 'listen') {
      Logger.error(LOG_TAG, 'Server error', error);
      throw error;
    }

    const bind = Config.Server.host + ':' + Config.Server.port;

    // handle specific listen error with friendly messages
    switch (error.code) {
      case 'EACCES':
        Logger.error(LOG_TAG, bind + ' requires elevated privileges');
        process.exit(1);
        break;
      case 'EADDRINUSE':
        Logger.error(LOG_TAG, bind + ' is already in use');
        process.exit(1);
        break;
      default:
        throw error;
    }
  };

  /**
   * Event listener for HTTP server "listening" event.
   */
  private onListening = () => {
    const addr = this.server.address();
    const bind =
      typeof addr === 'string' ? 'pipe ' + addr : 'port ' + addr?.port;
    Logger.info(LOG_TAG, 'Listening on ' + bind);
    this.onStarted.trigger();
  };

  /**
   * Event listener for HTTP server "close" event.
   */
  private onClose = () => {
    Logger.info(LOG_TAG, 'Closed http server');
  };

  private static getAppTrustProxyConfig(): boolean | string | number {
    const trustProxyValue = Config.Server.trustProxy;

    switch (trustProxyValue) {
      case "true":
        return true;
        break;

      case "false":
        return false;
        break;

      default:
        if (/^\d+$/.test(trustProxyValue)) {
          return Number(trustProxyValue);
        }

        return trustProxyValue;
    }
  }

  public Stop(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.server.listening) {
        return resolve();
      }
      this.server.close((err) => {
        if (!err) {
          return resolve();
        }
        reject(err);
      });
    });
  }
}






