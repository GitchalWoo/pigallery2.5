import {NextFunction, Request, Response} from 'express';
import {Config} from '../../common/config/private/Config';

export class ServerTimeEntry {
  public name: string;
  startHR: [number, number];
  public endTime: number = null;

  constructor(name: string) {
    this.name = name;
  }

  public start(): void {
    this.startHR = process.hrtime();
  }

  public end(): void {
    const duration = process.hrtime(this.startHR);
    this.endTime = duration[0] * 1e3 + duration[1] * 1e-6;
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

    descriptor.value = function (this: unknown, ...args: Args): Result {
      const timer = new ServerTimeEntry(name);
      timer.start();

      try {
        const result = originalMethod.apply(this, args);

        // Handle both sync and async functions
        if (result && typeof (result as {then?: unknown}).then === 'function') {
          // Async function - return a promise that logs timing when resolved
          return (result as Promise<unknown>)
            .then(value => {
              timer.end();
              console.log(`[${id}] ${name}: ${timer.endTime.toFixed(2)}ms`);
              return value;
            })
            .catch((error: unknown) => {
              timer.end();
              console.log(`[${id}] ${name}: ${timer.endTime.toFixed(2)}ms (error)`);
              throw error;
            }) as Result;
        } else {
          // Sync function - log timing immediately
          timer.end();
          console.log(`[${id}] ${name}: ${timer.endTime.toFixed(2)}ms`);
          return result;
        }
      } catch (error) {
        timer.end();
        console.log(`[${id}] ${name}: ${timer.endTime.toFixed(2)}ms (error)`);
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
    const customAction = (req: Request, res: Response, next: NextFunction) => {
      req.timing = req.timing || {};
      req.timing[id] = new ServerTimeEntry(name);
      req.timing[id].start();
      // return the promise of an async middleware, so Express catches its rejection
      return m(req, res, (err?: unknown) => {
        req.timing[id].end();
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
  /**
   * Add server timing
   */
  public static async addServerTiming(
      req: Request,
      res: Response,
      next: NextFunction
  ): Promise<void> {
    if (
        (Config.Server.Log.logServerTiming === false && !forcedDebug) ||
        !req.timing
    ) {
      return next();
    }
    const l = Object.entries(req.timing)
        .filter((e) => e[1].endTime)
        .map((e) => `${e[0]};dur=${e[1].endTime};desc="${e[1].name}"`);
    res.header('Server-Timing', l.join(', '));
    next();
  }
}
