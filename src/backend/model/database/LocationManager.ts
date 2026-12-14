import {GPSMetadata} from '../../../common/entities/PhotoDTO';
import {LocationLookupException} from '../../exceptions/LocationLookupException';
import {LRU} from '../../../common/Utils';
import {IObjectManager} from './IObjectManager';
import {Logger} from '../../Logger';

const LOG_TAG = '[LocationManager]';

export const DEFAULT_GEOCODER_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
export const DEFAULT_GEOCODER_USER_AGENT = 'PiGallery2/4 (+https://github.com/GitchalWoo/pigallery2.5)';
export const DEFAULT_GEOCODER_TIMEOUT_MS = 10_000;
export const DEFAULT_GEOCODER_MIN_INTERVAL_MS = 1_000;
export const DEFAULT_GEOCODER_MAX_PENDING = 20;

export interface GeocoderClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

export interface GeocoderResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type GeocoderFetch = (
  url: string,
  init: {headers: Record<string, string>; signal: AbortSignal; redirect: 'error'}
) => Promise<GeocoderResponse>;

export interface LocationManagerOptions {
  endpoint?: string;
  userAgent?: string;
  timeoutMs?: number;
  minIntervalMs?: number;
  maxPending?: number;
  fetchFn?: GeocoderFetch;
  clock?: GeocoderClock;
}

const SYSTEM_CLOCK: GeocoderClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

const defaultFetch: GeocoderFetch = (url, init) => fetch(url, init);

interface NominatimEntry {
  lat?: unknown;
  lon?: unknown;
}

export function isDefaultGeocoderEndpoint(configured?: string): boolean {
  const raw = configured ?? process.env['PIGALLERY_GEOCODER_URL'];
  if (!raw) {
    return true;
  }
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'nominatim.openstreetmap.org';
  } catch {
    return false;
  }
}

function resolveEndpoint(configured?: string): string {
  const raw = configured ?? process.env['PIGALLERY_GEOCODER_URL'] ?? DEFAULT_GEOCODER_ENDPOINT;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid geocoder endpoint URL: ${raw}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Geocoder endpoint must use https: protocol, got ${parsed.protocol}`);
  }
  return parsed.toString();
}

export class LocationManager implements IObjectManager {
  // Only declared so TypeScript sees that the class implements the (otherwise all optional) interface.
  readonly onNewDataVersion?: IObjectManager['onNewDataVersion'];
  cache = new LRU<GPSMetadata>(100);

  private readonly endpoint: string;
  private readonly userAgent: string;
  private readonly timeoutMs: number;
  private readonly minIntervalMs: number;
  private readonly maxPending: number;
  private readonly fetchFn: GeocoderFetch;
  private readonly clock: GeocoderClock;

  private readonly inFlight = new Map<string, Promise<GPSMetadata>>();
  private queueTail: Promise<void> = Promise.resolve();
  private lastRequestAt: number | null = null;

  constructor(options: LocationManagerOptions = {}) {
    this.endpoint = resolveEndpoint(options.endpoint);
    this.userAgent = options.userAgent ?? DEFAULT_GEOCODER_USER_AGENT;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_GEOCODER_TIMEOUT_MS;
    this.minIntervalMs = options.minIntervalMs ?? DEFAULT_GEOCODER_MIN_INTERVAL_MS;
    this.maxPending = options.maxPending ?? DEFAULT_GEOCODER_MAX_PENDING;
    this.fetchFn = options.fetchFn ?? defaultFetch;
    this.clock = options.clock ?? SYSTEM_CLOCK;
  }

  async getGPSData(text: string): Promise<GPSMetadata> {
    const cached = this.cache.get(text);
    if (cached) {
      return cached;
    }

    const pending = this.inFlight.get(text);
    if (pending) {
      return pending;
    }

    if (this.inFlight.size >= this.maxPending) {
      Logger.warn(LOG_TAG, `Geocoder queue is full (${this.maxPending} pending requests), rejecting lookup for: ${text}`);
      throw new LocationLookupException('Cannot find location:' + text, text);
    }

    const request = this.enqueueLookup(text).finally(() => {
      this.inFlight.delete(text);
    });
    this.inFlight.set(text, request);
    return request;
  }

  private enqueueLookup(text: string): Promise<GPSMetadata> {
    const deadlineAt = this.clock.now() + this.timeoutMs;
    const controller = new AbortController();
    let timedOut = false;

    const remainingBeforeRun = (): number => deadlineAt - this.clock.now();

    const deadlinePromise = new Promise<never>((_resolve, reject) => {
      const timer = this.clock.setTimeout(() => {
        timedOut = true;
        const err = new Error(`Geocoder request timed out after ${this.timeoutMs}ms`);
        controller.abort(err);
        Logger.warn(LOG_TAG, 'Geocoding failed for: ' + text, err);
        reject(new LocationLookupException('Cannot find location:' + text, text));
      }, this.timeoutMs);

      controller.signal.addEventListener('abort', () => {
        this.clock.clearTimeout(timer);
      }, {once: true});
    });
    // Prevent unhandled rejection if the lookup finishes or fails before the deadline timer.
    deadlinePromise.catch(() => undefined);

    const run = async (): Promise<GPSMetadata> => {
      if (timedOut || remainingBeforeRun() <= 0) {
        throw new LocationLookupException('Cannot find location:' + text, text);
      }

      if (this.lastRequestAt !== null && this.minIntervalMs > 0) {
        const elapsed = this.clock.now() - this.lastRequestAt;
        const waitMs = this.minIntervalMs - elapsed;
        if (waitMs > 0) {
          if (waitMs >= remainingBeforeRun()) {
            throw new LocationLookupException('Cannot find location:' + text, text);
          }
          await new Promise<void>((resolve) => {
            let done = false;
            const finish = (): void => {
              if (!done) {
                done = true;
                resolve();
              }
            };
            const waitTimer = this.clock.setTimeout(finish, waitMs);
            controller.signal.addEventListener('abort', () => {
              this.clock.clearTimeout(waitTimer);
              finish();
            }, {once: true});
          });
          if (timedOut || remainingBeforeRun() <= 0) {
            throw new LocationLookupException('Cannot find location:' + text, text);
          }
        }
      }

      this.lastRequestAt = this.clock.now();
      return this.fetchLocation(text, controller.signal, () => timedOut);
    };

    const queuedPromise = this.queueTail.then(run, run);
    // Avoid unhandled rejection if the underlying operation settles after the deadline already rejected.
    queuedPromise.catch(() => undefined);

    const resultPromise = Promise.race([queuedPromise, deadlinePromise]).finally(() => {
      if (!controller.signal.aborted) {
        controller.abort();
      }
    });

    this.queueTail = resultPromise.then(
      () => undefined,
      () => undefined
    );

    return resultPromise;
  }

  private async fetchLocation(text: string, signal: AbortSignal, isTimedOut: () => boolean): Promise<GPSMetadata> {
    const url = new URL(this.endpoint);
    url.searchParams.set('format', 'json');
    url.searchParams.set('limit', '1');
    url.searchParams.set('q', text);

    let entries: unknown;
    try {
      const response = await this.fetchFn(url.toString(), {
        headers: {
          'Accept': 'application/json',
          'User-Agent': this.userAgent,
        },
        signal,
        redirect: 'error',
      });
      if (!response.ok) {
        throw new Error(`Geocoder returned HTTP ${response.status}`);
      }
      entries = await response.json();
    } catch (e) {
      // e.g. no network, timeout, redirect error, or the service is down: same user-facing error (#1309)
      if (!isTimedOut()) {
        Logger.warn(LOG_TAG, 'Geocoding failed for: ' + text, e);
      }
      throw new LocationLookupException('Cannot find location:' + text, text);
    }

    if (isTimedOut() || signal.aborted) {
      throw new LocationLookupException('Cannot find location:' + text, text);
    }

    if (!Array.isArray(entries) || entries.length < 1) {
      throw new LocationLookupException('Cannot find location:' + text, text);
    }

    const parseCoord = (v: unknown): number => {
      if (typeof v === 'number') {
        return v;
      }
      if (typeof v === 'string' && v.trim().length > 0) {
        return Number(v);
      }
      return NaN;
    };
    const first = entries[0] as NominatimEntry | null | undefined;
    const latitude = parseCoord(first?.lat);
    const longitude = parseCoord(first?.lon);

    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      Logger.warn(LOG_TAG, 'Geocoder returned invalid coordinates for: ' + text);
      throw new LocationLookupException('Cannot find location:' + text, text);
    }

    const gps: GPSMetadata = {latitude, longitude};
    this.cache.set(text, gps);
    return gps;
  }
}
