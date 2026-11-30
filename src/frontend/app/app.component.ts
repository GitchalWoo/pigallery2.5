import {Component, type OnDestroy, type OnInit, ChangeDetectionStrategy} from '@angular/core';
import {AuthenticationService} from './model/network/authentication.service';
import {Config} from '../../common/config/public/Config';
import {Title} from '@angular/platform-browser';
import {ShareService} from './ui/gallery/share.service';
import {skip, Subscription} from 'rxjs';
import {NavigationService} from './model/navigation.service';
import {ThemeService} from './model/theme.service';
import { RouterOutlet } from '@angular/router';
import {NotificationService} from './model/notification.service';
import {ToastContainerComponent} from './ui/toast/toast-container.component';

@Component({
    selector: 'app-pi-gallery2',
    template: `
    <router-outlet></router-outlet>
    <app-toast-container/>`,
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [RouterOutlet, ToastContainerComponent]
})
export class AppComponent implements OnInit, OnDestroy {
  private subscription: Subscription | null = null;

  constructor(
    private authenticationService: AuthenticationService,
    private shareService: ShareService,
    private navigation: NavigationService,
    private title: Title,
    private notification: NotificationService,
    // injected so the theme is applied on start (its constructor initializes it)
    private themeService: ThemeService
  ) {
  }

  async ngOnInit(): Promise<void> {
    this.title.setTitle(Config.Server.applicationTitle);
    if (this.navigation.takeSessionEndedNotice()) {
      // the toast of the ErrorInterceptor was lost with the reload of toVisitorView
      this.notification.warning($localize`Your session has ended. Please log in again.`);
    }
    await this.shareService.wait();
    // The share guard handles the first unauthenticated entry, before Router has committed the URL.
    const guardHandlesEntry = this.shareService.isSharing() && !this.authenticationService.hasSession();
    let hadSession = this.authenticationService.hasSession();
    this.subscription = this.authenticationService.userChanges.pipe(skip(guardHandlesEntry ? 1 : 0)).subscribe((): void => {
      const hasSession = this.authenticationService.hasSession();
      const sessionEnded = hadSession && !hasSession;
      hadSession = hasSession;
      if(this.navigation.isErrorPage()){ //stay on the error page, do not auto navigate
        return;
      }
      if (hasSession) {
        if (this.navigation.isLoginPage()) {
          void this.navigation.toAfterLogin();
        }
      } else if (!Config.Users.authenticationRequired && !this.shareService.isSharing()) {
        if (sessionEnded && this.navigation.hasNavigated()) {
          this.navigation.toVisitorView(!this.authenticationService.loggedOutByUser);
        }
      } else {
        // before the first page, the guards send the user to the login page (with the url they opened)
        if (!this.navigation.isLoginPage() && this.navigation.hasNavigated()) {
          // the session ended (e.g. the user was deleted): the login takes the user back to this page; not after logging out
          void this.navigation.toLogin(this.authenticationService.loggedOutByUser ? undefined : this.navigation.url());
        }
      }
    });
  }

  ngOnDestroy(): void {
    if (this.subscription != null) {
      this.subscription.unsubscribe();
    }
  }

}
