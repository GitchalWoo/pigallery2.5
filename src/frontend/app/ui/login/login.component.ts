import {Component, ElementRef, type OnInit, ChangeDetectionStrategy, signal, viewChild} from '@angular/core';
import {LoginCredential} from '../../../../common/entities/LoginCredential';
import {AuthenticationService} from '../../model/network/authentication.service';
import {ErrorCodes, getErrorCode} from '../../../../common/entities/Error';
import {Config} from '../../../../common/config/public/Config';
import {NavigationService} from '../../model/navigation.service';
import {LanguageComponent} from '../language/language.component';
import {IconComponent} from '../../icon.component';
import {FormsModule} from '@angular/forms';
import {NgIconComponent} from '@ng-icons/core';
import {ActivatedRoute} from '@angular/router';


@Component({
  selector: 'app-login',
  templateUrl: './login.component.html',
  styleUrls: ['./login.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    LanguageComponent,
    IconComponent,
    FormsModule,
    NgIconComponent
]
})
export class LoginComponent implements OnInit {
  readonly passwordInput = viewChild<ElementRef<HTMLInputElement>>('passwordInput');
  loginCredential: LoginCredential;
  readonly loginError = signal(false);
  title: string;
  readonly inProgress = signal(false);
  oidcEnabled = false;
  oidcDisplayName = 'OpenID login';
  // a failed OIDC login comes back to the login page with the reason (#1422); unknown values are ignored
  readonly oidcError = signal<'denied' | 'failed' | null>(null);
  // any other failure than a wrong password (e.g. the server refused the request)
  readonly loginFailed = signal(false);

  constructor(
    private authService: AuthenticationService,
    private navigation: NavigationService,
    route: ActivatedRoute
  ) {
    this.loginCredential = new LoginCredential();
    this.title = Config.Server.applicationTitle;
    this.oidcEnabled = !!Config.Users.oidc?.enabled;
    this.oidcDisplayName = Config.Users.oidc?.displayName || 'OpenID login';
    const oidcError = route.snapshot?.queryParamMap.get('oidcError');
    this.oidcError.set(oidcError === 'denied' || oidcError === 'failed' ? oidcError : null);
  }

  ngOnInit(): void {
    if (this.authService.hasSession()) {
      this.navigation.toAfterLogin().catch(console.error);
    }
  }

  async onLogin(): Promise<void> {
    this.loginError.set(false);
    this.loginFailed.set(false);
    this.oidcError.set(null);

    this.inProgress.set(true);
    try {
      await this.authService.login(this.loginCredential);
    } catch (error) {
      if (getErrorCode(error) === ErrorCodes.CREDENTIAL_NOT_FOUND) {
        this.loginError.set(true);
        // a fresh start for the next try
        this.loginCredential.password = '';
        this.passwordInput()?.nativeElement.focus();
      } else {
        this.loginFailed.set(true);
      }
    }

    this.inProgress.set(false);
  }

  get oidcLoginUrl(): string {
    return Config.Server.getApiUrl('/auth/oidc/login');
  }

  onLoginWithOIDC(): void {
    if (!this.oidcEnabled) {
      return;
    }
    // the provider sends the browser back to the app, not to this page: keep the url to return to
    this.navigation.rememberReturnUrl();
    this.openProvider(this.oidcLoginUrl);
  }

  // leaves the app for the OIDC provider
  openProvider(url: string): void {
    window.location.href = url;
  }
}

