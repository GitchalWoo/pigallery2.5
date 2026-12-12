import {ChangeDetectionStrategy, Component, type OnDestroy, type OnInit, signal} from '@angular/core';
import {DatePipe} from '@angular/common';
import {FormsModule} from '@angular/forms';
import {NgIconComponent} from '@ng-icons/core';
import {FrameComponent} from '../frame/frame.component';
import {AuthenticationService} from '../../model/network/authentication.service';
import {PersonalAccessTokenService} from '../../model/network/personal-access-token.service';
import {PiTitleService} from '../../model/pi-title.service';
import {ClipboardService} from '../../model/clipboard.service';
import {ToastService} from '../toast/toast.service';
import {Config} from '../../../../common/config/public/Config';
import {UserRoles} from '../../../../common/entities/UserDTO';
import {errorMessage} from '../../../../common/entities/Error';
import {
  canUserCreateAlbums,
  PAT_DAY_MS,
  PAT_DEFAULT_EXPIRY_MS,
  PAT_HOUR_MS,
  PAT_MAX_NAME_LENGTH,
  type PersonalAccessTokenDTO,
  PersonalAccessTokenPreset,
  PersonalAccessTokenScope,
} from '../../../../common/entities/PersonalAccessTokenDTO';

interface ExpiryOption {
  ms: number;
  label: string;
}

interface HandoverOption {
  ms: number;
  label: string;
}

interface RevealedSecret {
  tokenId: number;
  tokenName: string;
  secret: string;
}

@Component({
  selector: 'app-profile',
  templateUrl: './profile.component.html',
  styleUrls: ['./profile.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [FrameComponent, FormsModule, NgIconComponent, DatePipe],
})
export class ProfileComponent implements OnInit, OnDestroy {
  public readonly tokens = signal<PersonalAccessTokenDTO[]>([]);
  public readonly loading = signal(false);
  public readonly submitting = signal(false);
  public readonly error = signal<string | null>(null);
  public readonly revealedSecret = signal<RevealedSecret | null>(null);
  public readonly rotatingTokenId = signal<number | null>(null);
  public readonly revokingTokenId = signal<number | null>(null);

  public readonly maxNameLength = PAT_MAX_NAME_LENGTH;
  public readonly Presets = PersonalAccessTokenPreset;
  public readonly UserRoles = UserRoles;

  public readonly tokenName = signal('');
  public readonly selectedPreset = signal<PersonalAccessTokenPreset>(PersonalAccessTokenPreset.ReadOnly);
  public readonly selectedExpiryMs = signal<number>(PAT_DEFAULT_EXPIRY_MS);
  public readonly selectedHandoverMs = signal(0);

  public readonly expiryOptions: ExpiryOption[] = [
    {ms: PAT_HOUR_MS, label: $localize`1 hour`},
    {ms: 24 * PAT_HOUR_MS, label: $localize`24 hours`},
    {ms: 7 * PAT_DAY_MS, label: $localize`7 days`},
    {ms: 30 * PAT_DAY_MS, label: $localize`30 days`},
    {ms: 60 * PAT_DAY_MS, label: $localize`60 days`},
    {ms: 90 * PAT_DAY_MS, label: $localize`90 days`},
  ];

  public readonly handoverOptions: HandoverOption[] = [
    {ms: 0, label: $localize`Invalidate old secret immediately`},
    {ms: PAT_HOUR_MS, label: $localize`Keep old secret for 1 hour`},
    {ms: 6 * PAT_HOUR_MS, label: $localize`Keep old secret for 6 hours`},
    {ms: 24 * PAT_HOUR_MS, label: $localize`Keep old secret for 24 hours`},
  ];

  public readonly user;

  constructor(
    private authService: AuthenticationService,
    private patService: PersonalAccessTokenService,
    private piTitleService: PiTitleService,
    private clipboardService: ClipboardService,
    private toastService: ToastService
  ) {
    this.user = this.authService.user;
  }

  public get canCreateAlbums(): boolean {
    const role = this.user()?.role;
    return role !== undefined && canUserCreateAlbums(role, Config.Album.enabled);
  }

  ngOnInit(): void {
    this.piTitleService.setTitle($localize`My profile`);
    void this.loadTokens();
  }

  ngOnDestroy(): void {
    this.revealedSecret.set(null);
  }

  public async loadTokens(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const list = await this.patService.listOwn();
      this.tokens.set(list);
    } catch (err) {
      this.error.set(errorMessage(err));
      this.tokens.set([]);
    } finally {
      this.loading.set(false);
    }
  }

  public async createToken(): Promise<void> {
    const trimmedName = this.tokenName().trim();
    if (!trimmedName || this.submitting()) {
      return;
    }
    const preset = this.canCreateAlbums ? this.selectedPreset() : PersonalAccessTokenPreset.ReadOnly;
    this.submitting.set(true);
    this.error.set(null);
    try {
      const created = await this.patService.createOwn({
        name: trimmedName,
        preset,
        expiresInMs: Number(this.selectedExpiryMs()),
      });
      this.revealedSecret.set({tokenId: created.token.id, tokenName: created.token.name, secret: created.secret});
      this.tokenName.set('');
      this.selectedPreset.set(PersonalAccessTokenPreset.ReadOnly);
      this.selectedExpiryMs.set(PAT_DEFAULT_EXPIRY_MS);
      await this.loadTokens();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.submitting.set(false);
    }
  }

  public startRotate(tokenId: number): void {
    this.revokingTokenId.set(null);
    this.selectedHandoverMs.set(0);
    this.rotatingTokenId.set(tokenId);
  }

  public cancelRotate(): void {
    this.rotatingTokenId.set(null);
  }

  public async confirmRotate(token: PersonalAccessTokenDTO): Promise<void> {
    if (this.submitting()) {
      return;
    }
    this.submitting.set(true);
    this.error.set(null);
    try {
      const rotated = await this.patService.rotateOwn(token.id, {
        handoverMs: Number(this.selectedHandoverMs()),
      });
      this.revealedSecret.set({tokenId: rotated.token.id, tokenName: rotated.token.name, secret: rotated.secret});
      this.rotatingTokenId.set(null);
      await this.loadTokens();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.submitting.set(false);
    }
  }

  public startRevoke(tokenId: number): void {
    this.rotatingTokenId.set(null);
    this.revokingTokenId.set(tokenId);
  }

  public cancelRevoke(): void {
    this.revokingTokenId.set(null);
  }

  public async confirmRevoke(token: PersonalAccessTokenDTO): Promise<void> {
    if (this.submitting()) {
      return;
    }
    this.submitting.set(true);
    this.error.set(null);
    try {
      await this.patService.revokeOwn(token.id);
      this.revokingTokenId.set(null);
      if (this.revealedSecret()?.tokenId === token.id) {
        this.revealedSecret.set(null);
      }
      await this.loadTokens();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.submitting.set(false);
    }
  }

  public dismissSecret(): void {
    this.revealedSecret.set(null);
  }

  public async copySecret(): Promise<void> {
    const secret = this.revealedSecret()?.secret;
    if (!secret) {
      return;
    }
    const copied = await this.clipboardService.copy(secret);
    if (copied) {
      this.toastService.open({
        type: 'success',
        text: $localize`Token secret copied to clipboard.`,
        timeout: ToastService.TIMEOUT,
      });
    } else {
      this.toastService.open({
        type: 'warning',
        text: $localize`Could not copy automatically. Select and copy the secret manually.`,
        timeout: ToastService.TIMEOUT,
      });
    }
  }

  public isExpired(token: PersonalAccessTokenDTO): boolean {
    return token.expiresAt <= Date.now();
  }

  public presetLabel(preset: PersonalAccessTokenPreset): string {
    return preset === PersonalAccessTokenPreset.AlbumCurator
      ? $localize`Album curator`
      : $localize`Read only`;
  }

  public scopeLabel(scope: PersonalAccessTokenScope): string {
    switch (scope) {
      case PersonalAccessTokenScope.GalleryRead:
        return $localize`Browse & search`;
      case PersonalAccessTokenScope.GalleryPreview:
        return $localize`Previews`;
      case PersonalAccessTokenScope.AlbumsRead:
        return $localize`Read albums`;
      case PersonalAccessTokenScope.AlbumsCreate:
        return $localize`Create albums`;
    }
  }
}
