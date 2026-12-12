import {CUSTOM_ELEMENTS_SCHEMA} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {NgIconComponent} from '@ng-icons/core';
import {PersonalAccessTokensListComponent} from './personal-access-tokens-list.component';
import {PersonalAccessTokenService} from '../../../model/network/personal-access-token.service';
import type {AdminPersonalAccessTokenDTO} from '../../../../../common/entities/PersonalAccessTokenDTO';
import {provideZonelessTesting, rendered} from '../../../../testing/zoneless';

describe('PersonalAccessTokensListComponent', () => {
  const sample: AdminPersonalAccessTokenDTO[] = [
    {id: 42, ownerId: 2, ownerName: 'bob', name: 'Read-only bot', expiresAt: Date.now() + 86400_000},
  ];

  it('lists owner, name and expiry and revokes only after confirmation', async () => {
    const patService = {
      listAllForAdmin: vi.fn().mockResolvedValue(sample),
      revokeAsAdmin: vi.fn().mockResolvedValue(undefined),
    };

    TestBed.configureTestingModule({
      providers: [
        provideZonelessTesting(),
        {provide: PersonalAccessTokenService, useValue: patService},
      ],
    }).overrideComponent(PersonalAccessTokensListComponent, {
      remove: {imports: [NgIconComponent]},
      add: {schemas: [CUSTOM_ELEMENTS_SCHEMA]},
    });

    const fixture = TestBed.createComponent(PersonalAccessTokensListComponent);
    await rendered(fixture);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('bob');
    expect(el.textContent).toContain('Read-only bot');
    expect(el.querySelectorAll('form').length).toBe(0);

    el.querySelector<HTMLButtonElement>('[data-testid="admin-pat-revoke-btn"]')!.click();
    await rendered(fixture);
    expect(patService.revokeAsAdmin).not.toHaveBeenCalled();

    el.querySelector<HTMLButtonElement>('[data-testid="admin-pat-revoke-confirm"]')!.click();
    await rendered(fixture);
    expect(patService.revokeAsAdmin).toHaveBeenCalledWith(42);
  });

  it('shows an error alert instead of an empty list when loading fails', async () => {
    const patService = {
      listAllForAdmin: vi.fn().mockRejectedValue(new Error('Failed to load tokens')),
      revokeAsAdmin: vi.fn().mockResolvedValue(undefined),
    };

    TestBed.configureTestingModule({
      providers: [
        provideZonelessTesting(),
        {provide: PersonalAccessTokenService, useValue: patService},
      ],
    }).overrideComponent(PersonalAccessTokensListComponent, {
      remove: {imports: [NgIconComponent]},
      add: {schemas: [CUSTOM_ELEMENTS_SCHEMA]},
    });

    const fixture = TestBed.createComponent(PersonalAccessTokensListComponent);
    await rendered(fixture);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="admin-pat-error"]')?.textContent).toContain('Failed to load tokens');
    expect(el.textContent).not.toContain('No personal access tokens.');
  });
});
