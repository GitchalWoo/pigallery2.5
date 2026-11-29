import {Transform} from 'node:stream';

/** The other side sent nothing for too long. */
export class RequestTimeoutError extends Error {
  override name = 'RequestTimeoutError';
}

/**
 * Aborts an outbound request when nothing arrives for `ms`: before the response and,
 * through `progress()`, between two chunks of the body. A slow but working link
 * (a Raspberry Pi downloading an extension) keeps going; a server that stalls does not
 * hang the request forever.
 */
export class IdleTimeout {
  private readonly controller = new AbortController();
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly ms: number, private readonly what: string) {
    this.touch();
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  /** Something arrived: start the wait again. */
  touch(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.controller.abort(new RequestTimeoutError(`${this.what} sent nothing for ${this.ms / 1000} s`));
    }, this.ms);
  }

  /** A pass-through stream that calls `touch()` for every chunk. */
  progress(): Transform {
    return new Transform({
      transform: (chunk: Buffer, _encoding, callback) => {
        this.touch();
        callback(null, chunk);
      },
    });
  }

  clear(): void {
    clearTimeout(this.timer);
  }
}
