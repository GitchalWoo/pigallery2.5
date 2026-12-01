import {VersionService} from './version.service';

describe('VersionService', () => {
  it('keeps the data version in a signal and reports each new one synchronously', () => {
    const service = new VersionService({url: '/gallery'} as never);
    const seen: string[] = [];
    service.versionChanges.subscribe(v => seen.push(v));
    expect(service.version()).toBeNull();

    service.onNewVersion('v1');
    // already reported, before onNewVersion returns: the gallery cache is cleared before the response is cached
    expect(seen).toEqual(['v1']);
    expect(service.version()).toBe('v1');

    service.onNewVersion('v1');
    service.onNewVersion('v2');
    expect(seen).toEqual(['v1', 'v2']);
    expect(service.version()).toBe('v2');
  });

  it('stores the first app version and does not reload for it', () => {
    const service = new VersionService({url: '/gallery'} as never);
    service.onNewAppVersion('2.0.0');
    expect(service.appVersion()).toBe('2.0.0');
    service.onNewAppVersion('2.0.0');
    expect(service.appVersion()).toBe('2.0.0');
  });
});
