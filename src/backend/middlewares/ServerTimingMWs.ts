import {NextFunction, Request, Response} from 'express';
import {Config} from '../../common/config/private/Config';

export class ServerTimeEntry {
  public name: string;
  startHR!: [number, number]; // set by start()
  public endTime: number | null = null;

  constructor(name: string) {
    this.name = name;
  }

  public start(): void {
    this.startHR = process.hrtime();
  }

  public end(): number {
    const duration = process.hrtime(this.startHR);
    this.endTime = duration[0] * 1e3 + duration[1] * 1e-6;
    return this.endTime;
  }
}

export const FunctionTime = (id: string, name: string) => {
  return <Args extends unknown[], Result>(
    target: unknown,
    propertyName: string,
    descriptor: TypedPropertyDescriptor<(...args: Args) => Result>
  ): void => {
    if (Config.Server.Log.logServerTiming === false) {
      return;
    }
    const originalMethod = descriptor.value;
    if (!originalMethod) {
      return;
    }

    descriptor.value = function (this: unknown, ...args: Args): Result {
      const timer = new ServerTimeEntry(name);
      timer.start();

      try {
        const result = originalMethod.apply(this, args);

        // Handle both sync and async functions
        if (result && typeof (result as {then?: unknown}).then === 'function') {
          // Async function - return a promise that logs timing when resolved
          return (result as unknown as Promise<unknown>)
            .then(value => {
              const ms = timer.end();
              console.log(`[${id}] ${name}: ${ms.toFixed(2)}ms`);
              return value;
            })
            .catch((error: unknown) => {
              const ms = timer.end();
              console.log(`[${id}] ${name}: ${ms.toFixed(2)}ms (error)`);
              throw error;
            }) as Result;
        } else {
          // Sync function - log timing immediately
          const ms = timer.end();
          console.log(`[${id}] ${name}: ${ms.toFixed(2)}ms`);
          return result;
        }
      } catch (error) {
        const ms = timer.end();
        console.log(`[${id}] ${name}: ${ms.toFixed(2)}ms (error)`);
        throw error;
      }
    };
  };
};

export const ServerTime = (id: string, name: string) => {
  return <Result extends void | Promise<void>>(
      target: unknown,
      propertyName: string,
      descriptor: TypedPropertyDescriptor<(req: Request, res: Response, next: NextFunction) => Result>
  ): void => {
    if (Config.Server.Log.logServerTiming === false) {
      return;
    }
    const m = descriptor.value;
    if (!m) {
      return;
    }
    const customAction = (req: Request, res: Response, next: NextFunction) => {
      const timing = req.timing = req.timing || {};
      timing[id] = new ServerTimeEntry(name);
      timing[id].start();
      // return the promise of an async middleware, so Express catches its rejection
      return m(req, res, (err?: unknown) => {
        timing[id].end();
        next(err);
      });
    };
    // keep the name of the middleware
    Object.defineProperty(customAction, 'name', {value: m.name});
    descriptor.value = customAction;
  };
};

const forcedDebug = process.env['NODE_ENV'] === 'debug';

export class ServerTimingMWs {
  public static isEnabled(): boolean {
    return Config.Server.Log.logServerTiming !== false || forcedDebug;
  }

  /**
   * Adds a text without a duration to the header (e.g. the number of listed media)
   */
  public static addInfo(req: Request, id: string, text: string): void {
    req.timing = req.timing || {};
    req.timing[id] = new ServerTimeEntry(text);
  }

  /**
   * Adds a duration that was measured elsewhere
   */
  public static addDuration(req: Request, id: string, name: string, ms: number): void {
    ServerTimingMWs.addInfo(req, id, name);
    req.timing![id].endTime = ms;
  }

  /**
   * Writes everything that is measured so far to the header. Calling it again updates the header.
   */
  public static setHeader(req: Request, res: Response): void {
    const l = Object.entries(req.timing ?? {})
        .filter(([, entry]) => entry.endTime !== null || !entry.startHR) // started, but not finished
        .map(([id, entry]) => id + (entry.endTime !== null ? `;dur=${entry.endTime}` : '') + `;desc="${entry.name}"`);
    if (req._startTime !== undefined) {
      // the dev tools of the browsers show the metric 'total' as the last one
      l.push(`total;dur=${Date.now() - req._startTime};desc="Server"`);
    }
    if (l.length > 0) {
      res.header('Server-Timing', l.join(', '));
    }
  }

  /**
   * Add server timing
   */
  public static addServerTiming(
      req: Request,
      res: Response,
      next: NextFunction
  ): void {
    if (ServerTimingMWs.isEnabled()) {
      ServerTimingMWs.setHeader(req, res);
    }
    next();
  }
}
