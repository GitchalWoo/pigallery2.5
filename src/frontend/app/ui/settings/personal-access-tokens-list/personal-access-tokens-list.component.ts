import {ChangeDetectionStrategy, Component, type OnInit, signal} from '@angular/core';
import {DatePipe} from '@angular/common';
import {NgIconComponent} from '@ng-icons/core';
import {PersonalAccessTokenService} from '../../../model/network/personal-access-token.service';
import type {AdminPersonalAccessTokenDTO} from '../../../../../common/entities/PersonalAccessTokenDTO';
import {errorMessage} from '../../../../../common/entities/Error';

@Component({
  selector: 'app-settings-personal-access-tokens-list',
  templateUrl: './personal-access-tokens-list.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [NgIconComponent, DatePipe],
})
export class PersonalAccessTokensListComponent implements OnInit {
  public readonly tokens = signal<AdminPersonalAccessTokenDTO[]>([]);
  public readonly revokingId = signal<number | null>(null);
  public readonly busy = signal(false);
  public readonly error = signal<string | null>(null);

  constructor(private patService: PersonalAccessTokenService) {}

  ngOnInit(): void {
    void this.loadTokens();
  }

  public startRevoke(id: number): void {
    this.revokingId.set(id);
  }

  public cancelRevoke(): void {
    this.revokingId.set(null);
  }

  public async confirmRevoke(token: AdminPersonalAccessTokenDTO): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.patService.revokeAsAdmin(token.id);
      this.revokingId.set(null);
      await this.loadTokens();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  private async loadTokens(): Promise<void> {
    this.error.set(null);
    try {
      this.tokens.set(await this.patService.listAllForAdmin());
    } catch (err) {
      this.error.set(errorMessage(err));
      this.tokens.set([]);
    }
  }
}
