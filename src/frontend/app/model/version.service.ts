import {Injectable, signal} from '@angular/core';
import {Subject, type Observable} from 'rxjs';
import {Router} from '@angular/router';
import {Config} from '../../../common/config/public/Config';

@Injectable()
export class VersionService {
  private readonly _version = signal<string | null>(null);
  /** The server's data version (changes when the gallery is re-indexed). */
  public readonly version = this._version.asReadonly();
  private readonly _appVersion = signal<string | null>(null);
  public readonly appVersion = this._appVersion.asReadonly();
  private readonly versionSubject = new Subject<string>();
  /**
   * Emits synchronously on every new data version, while the response carrying it is still being handled.
   * The gallery cache must be cleared before that response is cached, and the Timeline must mark its summary
   * stale before the next request; an effect would run only after them.
   */
  public readonly versionChanges: Observable<string> = this.versionSubject.asObservable();

  constructor(private router: Router) {
  }

  public onNewVersion(version: string): void {
    if (this._version() === version) {
      return;
    }
    this._version.set(version);
    this.versionSubject.next(version);
  }

  public onNewAppVersion(version: string): void {
    if (this._appVersion() === version) {
      return;
    }
    if(!this._appVersion()) {
      this._appVersion.set(version);
      return;
    }
    if(Config.Server.reloadClientOnServerUpdate)
    // do not reload on the settings page
    if(this.router.url.startsWith('/admin')) {
      return;
    }
    console.log('App version changed. Reloading site.');
    window.location.reload();
  }
}
