import {Component, ElementRef, type OnInit, ChangeDetectionStrategy, signal, viewChild} from '@angular/core';
import {AuthenticationService} from '../../model/network/authentication.service';
import {ErrorCodes, getErrorCode} from '../../../../common/entities/Error';
import {Config} from '../../../../common/config/public/Config';
import {NavigationService} from '../../model/navigation.service';
import {ShareService} from '../gallery/share.service';
import { LanguageComponent } from '../language/language.component';
import { IconComponent } from '../../icon.component';
import { FormsModule } from '@angular/forms';
import { NgIconComponent } from '@ng-icons/core';

@Component({
    selector: 'app-share-login',
    templateUrl: './share-login.component.html',
    styleUrls: ['./share-login.component.css'],
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [
    LanguageComponent,
    IconComponent,
    FormsModule,
    NgIconComponent
]
})
export class ShareLoginComponent implements OnInit {
  readonly passwordInput = viewChild<ElementRef<HTMLInputElement>>('passwordInput');
  password = '';
  readonly loginError = signal(false);
  // any other failure than a wrong password (e.g. the server refused the request)
  readonly loginFailed = signal(false);
  readonly inProgress = signal(false);
  title: string;

  constructor(
      public shareService: ShareService,
      private authService: AuthenticationService,
      private navigation: NavigationService
  ) {
    this.title = Config.Server.applicationTitle;
  }

  ngOnInit(): void {
    const usedKey = this.authService.user()?.usedSharingKey;
    if (this.authService.hasSession() && (!usedKey || usedKey === this.shareService.getSharingKey())) {
      this.navigation.toGallery();
    }
  }

  async onLogin(): Promise<void> {
    this.loginError.set(false);
    this.loginFailed.set(false);

    this.inProgress.set(true);
    try {
      await this.authService.shareLogin(this.password);
    } catch (error) {
      if (
          (getErrorCode(error) === ErrorCodes.CREDENTIAL_NOT_FOUND) ||
          error === 'Unauthorized'
      ) {
        if (await this.shareService.reloadPublicSharing()) {
          this.loginError.set(true);
          // a fresh start for the next try
          this.password = '';
          this.passwordInput()?.nativeElement.focus();
        } else {
          await this.navigation.toShareProblem(this.shareService.sharingIsValid() !== false);
        }
      } else {
        this.loginFailed.set(true);
      }
    }

    this.inProgress.set(false);
  }
}

