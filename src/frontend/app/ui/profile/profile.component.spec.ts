import {Component, CUSTOM_ELEMENTS_SCHEMA, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {NgIconComponent} from '@ng-icons/core';
import {FrameComponent} from '../frame/frame.component';
import {ProfileComponent} from './profile.component';
import {AuthenticationService} from '../../model/network/authentication.service';
import {PersonalAccessTokenService} from '../../model/network/personal-access-token.service';
import {PiTitleService} from '../../model/pi-title.service';
import {ClipboardService} from '../../model/clipboard.service';
import {ToastService} from '../toast/toast.service';
import {UserRoles, type UserDTO} from '../../../../common/entities/UserDTO';
import {
  PAT_DEFAULT_EXPIRY_MS,
  PAT_HOUR_MS,
  type PersonalAccessTokenDTO,
  PersonalAccessTokenPreset,
  PersonalAccessTokenScope,
} from '../../../../common/entities/PersonalAccessTokenDTO';
import {provideZonelessTesting, rendered} from '../../../testing/zoneless';

@Component({selector: 'app-frame', template: '<ng-content></ng-content>'})
class FrameStub {}

describe('ProfileComponent', () => {
  const sampleToken: PersonalAccessTokenDTO = {
    id: 1,
    name: 'Curator Agent',
    preset: PersonalAccessTokenPreset.AlbumCurator,
    scopes: [
      PersonalAccessTokenScope.GalleryRead,
      PersonalAccessTokenScope.GalleryPreview,
      PersonalAccessTokenScope.AlbumsRead,
      PersonalAccessTokenScope.AlbumsCreate,
    ],
    createdAt: Date.now() - 1000,
    expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
    lastUsedAt: null,
    rotatedAt: null,
    previousExpiresAt: null,
  };

  function setup(role: UserRoles, tokens: PersonalAccessTokenDTO[] = []) {
    const user = signal<UserDTO | null>({id: 1, name: 'alice', role} as UserDTO);
    const patService = {
      listOwn: vi.fn().mockResolvedValue(tokens),
      createOwn: vi.fn().mockResolvedValue({token: sampleToken, secret: 'pg2_pat_one_time_secret'}),
      rotateOwn: vi.fn().mockResolvedValue({token: sampleToken, secret: 'pg2_pat_rotated_secret'}),
      revokeOwn: vi.fn().mockResolvedValue(undefined),
    };
    const toastService = {open: vi.fn()};
    const clipboardService = {copy: vi.fn().mockResolvedValue(true)};

    TestBed.configureTestingModule({
      providers: [
        provideZonelessTesting(),
        {provide: AuthenticationService, useValue: {user}},
        {provide: PersonalAccessTokenService, useValue: patService},
        {provide: PiTitleService, useValue: {setTitle: vi.fn()}},
        {provide: ClipboardService, useValue: clipboardService},
        {provide: ToastService, useValue: toastService},
      ],
    }).overrideComponent(ProfileComponent, {
      remove: {imports: [FrameComponent, NgIconComponent]},
      add: {imports: [FrameStub], schemas: [CUSTOM_ELEMENTS_SCHEMA]},
    });

    const fixture = TestBed.createComponent(ProfileComponent);
    return {fixture, patService, toastService, clipboardService};
  }

  it('defaults to Read only and hides Album curator for non-admin accounts', async () => {
    const {fixture} = setup(UserRoles.User);
    await rendered(fixture);
    const el = fixture.nativeElement as HTMLElement;
    expect(fixture.componentInstance.selectedPreset()).toBe(PersonalAccessTokenPreset.ReadOnly);
    expect(fixture.componentInstance.selectedExpiryMs()).toBe(PAT_DEFAULT_EXPIRY_MS);
    const options = Array.from(el.querySelectorAll('#pat-preset option')).map(o => o.textContent?.trim());
    expect(options).toEqual(['Read only']);
    expect(el.textContent).toContain('GPS coordinates and face names');
  });

  it('offers Album curator for admins, warns about shared albums, and shows secret once in memory only', async () => {
    localStorage.clear();
    sessionStorage.clear();
    const {fixture, patService, clipboardService} = setup(UserRoles.Admin);
    await rendered(fixture);
    const comp = fixture.componentInstance;
    comp.tokenName.set('Curator Agent');
    comp.selectedPreset.set(PersonalAccessTokenPreset.AlbumCurator);
    await rendered(fixture);

    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Albums are shared');

    await comp.createToken();
    await rendered(fixture);

    expect(patService.createOwn).toHaveBeenCalledWith({
      name: 'Curator Agent',
      preset: PersonalAccessTokenPreset.AlbumCurator,
      expiresInMs: PAT_DEFAULT_EXPIRY_MS,
    });
    const secretInput = el.querySelector<HTMLInputElement>('[data-testid="pat-secret-value"]');
    expect(secretInput?.value).toBe('pg2_pat_one_time_secret');
    await comp.copySecret();
    expect(clipboardService.copy).toHaveBeenCalledWith('pg2_pat_one_time_secret');
    expect(JSON.stringify(localStorage)).not.toContain('pg2_pat_one_time_secret');
    expect(JSON.stringify(sessionStorage)).not.toContain('pg2_pat_one_time_secret');

    comp.dismissSecret();
    await rendered(fixture);
    expect(el.querySelector('[data-testid="pat-secret-banner"]')).toBeNull();
  });

  it('rotates with optional handover and revokes after confirmation', async () => {
    const {fixture, patService} = setup(UserRoles.Admin, [sampleToken]);
    await rendered(fixture);
    const comp = fixture.componentInstance;

    comp.startRotate(sampleToken.id);
    comp.selectedHandoverMs.set(PAT_HOUR_MS);
    await comp.confirmRotate(sampleToken);
    await rendered(fixture);
    expect(patService.rotateOwn).toHaveBeenCalledWith(sampleToken.id, {handoverMs: PAT_HOUR_MS});
    expect(comp.revealedSecret()?.secret).toBe('pg2_pat_rotated_secret');

    comp.startRevoke(sampleToken.id);
    await comp.confirmRevoke(sampleToken);
    await rendered(fixture);
    expect(patService.revokeOwn).toHaveBeenCalledWith(sampleToken.id);
  });
});
