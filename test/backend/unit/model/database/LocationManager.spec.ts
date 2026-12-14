import {expect} from 'chai';
import {
  DEFAULT_GEOCODER_ENDPOINT,
  DEFAULT_GEOCODER_USER_AGENT,
  GeocoderClock,
  GeocoderFetch,
  GeocoderResponse,
  isDefaultGeocoderEndpoint,
  LocationManager,
} from '../../../../../src/backend/model/database/LocationManager';
import {LocationLookupException} from '../../../../../src/backend/exceptions/LocationLookupException';

interface ScheduledTask {
  id: number;
  at: number;
  fn: () => void;
  cancelled: boolean;
}

class VirtualClock implements GeocoderClock {
  private currentTime = 1_000_000;
  private nextId = 1;
  private tasks: ScheduledTask[] = [];

  now(): number {
    return this.currentTime;
  }

  setTimeout(fn: () => void, ms: number): unknown {
    const task: ScheduledTask = {
      id: this.nextId++,
      at: this.currentTime + Math.max(0, ms),
      fn,
      cancelled: false,
    };
    this.tasks.push(task);
    return task.id;
  }

  clearTimeout(id: unknown): void {
    const task = this.tasks.find(t => t.id === id);
    if (task) {
      task.cancelled = true;
    }
  }

  async advanceBy(ms: number): Promise<void> {
    const target = this.currentTime + ms;
    while (true) {
      const next = this.tasks
        .filter(t => !t.cancelled && t.at <= target)
        .sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!next) {
        break;
      }
      next.cancelled = true;
      this.currentTime = next.at;
      next.fn();
      await Promise.resolve();
      await Promise.resolve();
    }
    this.currentTime = target;
    await Promise.resolve();
  }
}

const jsonResponse = (body: unknown, status = 200): GeocoderResponse => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

describe('LocationManager', () => {
  let savedGeocoderUrl: string | undefined;

  beforeEach(() => {
    savedGeocoderUrl = process.env['PIGALLERY_GEOCODER_URL'];
    delete process.env['PIGALLERY_GEOCODER_URL'];
  });

  afterEach(() => {
    if (savedGeocoderUrl === undefined) {
      delete process.env['PIGALLERY_GEOCODER_URL'];
    } else {
      process.env['PIGALLERY_GEOCODER_URL'] = savedGeocoderUrl;
    }
  });

  it('uses HTTPS Nominatim endpoint, app User-Agent, redirect: error, encoded query and AbortSignal', async () => {
    const calls: {url: string; headers: Record<string, string>; signal: AbortSignal; redirect: 'error'}[] = [];
    const fetchFn: GeocoderFetch = async (url, init) => {
      calls.push({url, headers: init.headers, signal: init.signal, redirect: init.redirect});
      return jsonResponse([{lat: '47.4979', lon: '19.0402'}]);
    };

    const manager = new LocationManager({fetchFn, minIntervalMs: 0});
    const gps = await manager.getGPSData('Budapest, Hungary');

    expect(gps).to.deep.equal({latitude: 47.4979, longitude: 19.0402});
    expect(calls).to.have.lengthOf(1);
    const parsed = new URL(calls[0].url);
    expect(parsed.protocol).to.equal('https:');
    expect(`${parsed.origin}${parsed.pathname}`).to.equal(DEFAULT_GEOCODER_ENDPOINT);
    expect(parsed.searchParams.get('format')).to.equal('json');
    expect(parsed.searchParams.get('limit')).to.equal('1');
    expect(parsed.searchParams.get('q')).to.equal('Budapest, Hungary');
    expect(calls[0].headers['User-Agent']).to.equal(DEFAULT_GEOCODER_USER_AGENT);
    expect(calls[0].headers['Accept']).to.equal('application/json');
    expect(calls[0].redirect).to.equal('error');
    expect(calls[0].signal).to.be.instanceOf(AbortSignal);
  });

  it('honors PIGALLERY_GEOCODER_URL override and rejects non-HTTPS or invalid endpoints', async () => {
    process.env['PIGALLERY_GEOCODER_URL'] = 'https://geocoder.internal.example/search';
    const seenUrls: string[] = [];
    const manager = new LocationManager({
      minIntervalMs: 0,
      fetchFn: async (url) => {
        seenUrls.push(url);
        return jsonResponse([{lat: '50.0', lon: '14.4'}]);
      },
    });
    const gps = await manager.getGPSData('Prague');
    expect(gps).to.deep.equal({latitude: 50.0, longitude: 14.4});
    expect(seenUrls[0]).to.match(/^https:\/\/geocoder\.internal\.example\/search\?/);

    process.env['PIGALLERY_GEOCODER_URL'] = 'http://geocoder.internal.example/search';
    expect(() => new LocationManager()).to.throw('https:');
    expect(() => new LocationManager({endpoint: 'http://nominatim.openstreetmap.org/search'})).to.throw('https:');
    expect(() => new LocationManager({endpoint: 'not a url'})).to.throw('Invalid geocoder endpoint');
  });

  it('detects whether the default OpenStreetMap Nominatim endpoint is active', () => {
    expect(isDefaultGeocoderEndpoint()).to.be.true;
    expect(isDefaultGeocoderEndpoint(DEFAULT_GEOCODER_ENDPOINT)).to.be.true;
    process.env['PIGALLERY_GEOCODER_URL'] = 'https://geocoder.internal.example/search';
    expect(isDefaultGeocoderEndpoint()).to.be.false;
    process.env['PIGALLERY_GEOCODER_URL'] = 'https://nominatim.openstreetmap.org/search';
    expect(isDefaultGeocoderEndpoint()).to.be.true;
    expect(isDefaultGeocoderEndpoint('not a url')).to.be.false;
  });

  it('rejects redirects with LocationLookupException when fetch enforces redirect: error', async () => {
    const fetchFn: GeocoderFetch = async (_url, init) => {
      expect(init.redirect).to.equal('error');
      throw new TypeError('fetch failed: unexpected redirect');
    };

    const manager = new LocationManager({fetchFn, minIntervalMs: 0});
    let err: unknown;
    try {
      await manager.getGPSData('Redirected Place');
    } catch (e) {
      err = e;
    }
    expect(err).to.be.instanceOf(LocationLookupException);
  });

  it('deduplicates concurrent identical uncached queries and caches the result', async () => {
    let callCount = 0;
    let resolveFetch!: (res: GeocoderResponse) => void;
    const fetchFn: GeocoderFetch = () => {
      callCount++;
      return new Promise<GeocoderResponse>((resolve) => {
        resolveFetch = resolve;
      });
    };

    const manager = new LocationManager({fetchFn, minIntervalMs: 0});
    const p1 = manager.getGPSData('Paris');
    const p2 = manager.getGPSData('Paris');

    await Promise.resolve();
    expect(callCount).to.equal(1);

    resolveFetch(jsonResponse([{lat: '48.8566', lon: '2.3522'}]));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).to.deep.equal({latitude: 48.8566, longitude: 2.3522});
    expect(r2).to.deep.equal({latitude: 48.8566, longitude: 2.3522});

    // Cached hit does not call fetch again
    const r3 = await manager.getGPSData('Paris');
    expect(r3).to.deep.equal({latitude: 48.8566, longitude: 2.3522});
    expect(callCount).to.equal(1);
  });

  it('clears in-flight state on failure so a subsequent retry succeeds', async () => {
    let attempt = 0;
    const fetchFn: GeocoderFetch = async () => {
      attempt++;
      if (attempt === 1) {
        throw new Error('temporary network failure');
      }
      return jsonResponse([{lat: '52.52', lon: '13.405'}]);
    };

    const manager = new LocationManager({fetchFn, minIntervalMs: 0});
    let err: unknown;
    try {
      await manager.getGPSData('Berlin');
    } catch (e) {
      err = e;
    }
    expect(err).to.be.instanceOf(LocationLookupException);

    const retry = await manager.getGPSData('Berlin');
    expect(retry).to.deep.equal({latitude: 52.52, longitude: 13.405});
    expect(attempt).to.equal(2);
  });

  it('enforces the configured minimum interval between distinct requests', async () => {
    const clock = new VirtualClock();
    const startedQueries: {q: string; at: number}[] = [];
    const fetchFn: GeocoderFetch = async (url) => {
      const q = new URL(url).searchParams.get('q') ?? '';
      startedQueries.push({q, at: clock.now()});
      return jsonResponse([{lat: '10', lon: '20'}]);
    };

    const manager = new LocationManager({fetchFn, clock, minIntervalMs: 1_000});
    const first = manager.getGPSData('Place A');
    const second = manager.getGPSData('Place B');

    await clock.advanceBy(0);
    await first;
    expect(startedQueries).to.have.lengthOf(1);
    expect(startedQueries[0].q).to.equal('Place A');

    await clock.advanceBy(999);
    expect(startedQueries).to.have.lengthOf(1);

    await clock.advanceBy(1);
    await second;
    expect(startedQueries).to.have.lengthOf(2);
    expect(startedQueries[1].q).to.equal('Place B');
    expect(startedQueries[1].at - startedQueries[0].at).to.equal(1_000);
  });

  it('aborts the transport on timeout, throws LocationLookupException, and lets the next request run', async () => {
    const clock = new VirtualClock();
    let aborted = false;
    let callCount = 0;

    const fetchFn: GeocoderFetch = (_url, init) => {
      callCount++;
      if (callCount === 1) {
        return new Promise<GeocoderResponse>((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            aborted = true;
            reject(init.signal.reason ?? new Error('Aborted'));
          });
        });
      }
      return Promise.resolve(jsonResponse([{lat: '35.6762', lon: '139.6503'}]));
    };

    const manager = new LocationManager({fetchFn, clock, timeoutMs: 2_500, minIntervalMs: 1_000});
    const timedOutPromise = manager.getGPSData('Slow Place');

    // Let the queued task start at t=0 before advancing virtual time
    await clock.advanceBy(0);
    await clock.advanceBy(2_499);
    expect(aborted).to.be.false;

    await clock.advanceBy(1);
    expect(aborted).to.be.true;

    let err: unknown;
    try {
      await timedOutPromise;
    } catch (e) {
      err = e;
    }
    expect(err).to.be.instanceOf(LocationLookupException);

    // Queue recovers and next request runs immediately because >1000ms already elapsed
    const next = await manager.getGPSData('Tokyo');
    expect(next).to.deep.equal({latitude: 35.6762, longitude: 139.6503});
    expect(callCount).to.equal(2);
  });

  it('unblocks queued lookups and skips caching if a stalled response ignores abort', async () => {
    const clock = new VirtualClock();
    let resolveStalledJson!: (value: unknown) => void;
    const fetched: string[] = [];

    const fetchFn: GeocoderFetch = async (url) => {
      const q = new URL(url).searchParams.get('q') ?? '';
      fetched.push(q);
      if (q === 'Stalled Place') {
        return {
          ok: true,
          status: 200,
          // Intentionally ignore AbortSignal to simulate a hung body read
          json: () => new Promise<unknown>((resolve) => {
            resolveStalledJson = resolve;
          }),
        };
      }
      return jsonResponse([{lat: '51.5074', lon: '-0.1278'}]);
    };

    const manager = new LocationManager({fetchFn, clock, timeoutMs: 2_000, minIntervalMs: 1_000});
    const stalledPromise = manager.getGPSData('Stalled Place');

    // Start the stalled request at t=0, then enqueue a second request at t=500
    await clock.advanceBy(0);
    await clock.advanceBy(500);
    const secondPromise = manager.getGPSData('London');

    // At t=2000, the first request hits its deadline; queueTail must advance so London starts immediately
    await clock.advanceBy(1_500);

    let err: unknown;
    try {
      await stalledPromise;
    } catch (e) {
      err = e;
    }
    expect(err).to.be.instanceOf(LocationLookupException);

    const london = await secondPromise;
    expect(london).to.deep.equal({latitude: 51.5074, longitude: -0.1278});
    expect(fetched).to.deep.equal(['Stalled Place', 'London']);

    // Even if the stalled json() eventually resolves with valid coordinates, it must not populate the cache
    resolveStalledJson([{lat: '40.7128', lon: '-74.0060'}]);
    await Promise.resolve();
    await Promise.resolve();
    expect(manager.cache.get('Stalled Place')).to.be.undefined;
  });

  it('includes queue waiting time in the overall deadline', async () => {
    const clock = new VirtualClock();
    const fetched: string[] = [];
    let resolveFirst!: (res: GeocoderResponse) => void;

    const fetchFn: GeocoderFetch = (url) => {
      const q = new URL(url).searchParams.get('q') ?? '';
      fetched.push(q);
      if (q === 'First') {
        return new Promise<GeocoderResponse>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve(jsonResponse([{lat: '1', lon: '2'}]));
    };

    const manager = new LocationManager({fetchFn, clock, timeoutMs: 800, minIntervalMs: 1_000});
    const first = manager.getGPSData('First');
    const second = manager.getGPSData('Second');

    await clock.advanceBy(0);
    await clock.advanceBy(600);
    resolveFirst(jsonResponse([{lat: '10', lon: '20'}]));
    expect(await first).to.deep.equal({latitude: 10, longitude: 20});

    // Second would have to wait 400ms more for minIntervalMs (reaching t=1000), exceeding its 800ms deadline
    let err: unknown;
    try {
      await second;
    } catch (e) {
      err = e;
    }
    expect(err).to.be.instanceOf(LocationLookupException);
    expect(fetched).to.deep.equal(['First']);
  });

  it('bounds pending distinct requests while still deduplicating identical queries', async () => {
    const clock = new VirtualClock();
    const resolvers = new Map<string, (res: GeocoderResponse) => void>();

    const fetchFn: GeocoderFetch = (url) => {
      const q = new URL(url).searchParams.get('q') ?? '';
      return new Promise<GeocoderResponse>((resolve) => {
        resolvers.set(q, resolve);
      });
    };

    const manager = new LocationManager({fetchFn, clock, maxPending: 2, minIntervalMs: 0, timeoutMs: 10_000});
    const p1 = manager.getGPSData('One');
    const p2 = manager.getGPSData('Two');
    // Duplicate of an already-pending query does not consume an extra slot
    const p1Dup = manager.getGPSData('One');

    let overflowErr: unknown;
    try {
      await manager.getGPSData('Three');
    } catch (e) {
      overflowErr = e;
    }
    expect(overflowErr).to.be.instanceOf(LocationLookupException);

    await clock.advanceBy(0);
    resolvers.get('One')!(jsonResponse([{lat: '1', lon: '1'}]));
    await Promise.all([p1, p1Dup]);
    await clock.advanceBy(0);
    resolvers.get('Two')!(jsonResponse([{lat: '2', lon: '2'}]));
    expect(await p2).to.deep.equal({latitude: 2, longitude: 2});
  });

  it('rejects non-2xx responses and malformed or out-of-range coordinates', async () => {
    const invalidResponses: GeocoderResponse[] = [
      jsonResponse([], 503),
      jsonResponse({not: 'an array'}),
      jsonResponse([]),
      jsonResponse([{lat: '', lon: ''}]),
      jsonResponse([{lat: 'NaN', lon: '10'}]),
      jsonResponse([{lat: '91', lon: '10'}]),
      jsonResponse([{lat: '10', lon: '-181'}]),
    ];

    for (const [idx, res] of invalidResponses.entries()) {
      const manager = new LocationManager({fetchFn: async () => res, minIntervalMs: 0});
      let err: unknown;
      try {
        await manager.getGPSData(`BadPlace-${idx}`);
      } catch (e) {
        err = e;
      }
      expect(err, `case ${idx}`).to.be.instanceOf(LocationLookupException);
    }
  });
});
