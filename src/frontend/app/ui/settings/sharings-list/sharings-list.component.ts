import {Component, type OnInit, signal, ChangeDetectionStrategy} from '@angular/core';
import {type ResponseSharingDTO} from '../../../../../common/entities/SharingDTO';
import {SettingsService} from '../settings.service';
import {ShareService} from '../../gallery/share.service';
import { DatePipe } from '@angular/common';
import { NgIconComponent } from '@ng-icons/core';
import { StringifySearchQuery } from '../../../pipes/StringifySearchQuery';

@Component({
    selector: 'app-settigns-sharings-list',
    templateUrl: './sharings-list.component.html',
    styleUrls: ['./sharings-list.component.css'],
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [NgIconComponent, DatePipe, StringifySearchQuery]
})
export class SharingsListComponent implements OnInit {

  public readonly shares = signal<ResponseSharingDTO[]>([]);


  constructor(public sharingService: ShareService,
              public settingsService: SettingsService) {
  }


  ngOnInit(): void {
    this.getSharingList();
  }

  get Enabled(): boolean {
    return this.settingsService.settings().Sharing.enabled;
  }

  async deleteSharing(sharing: ResponseSharingDTO): Promise<void> {
    await this.sharingService.deleteSharing(sharing);
    await this.getSharingList();
  }

  private async getSharingList(): Promise<void> {
    try {
      this.shares.set(await this.sharingService.getSharingList());
    } catch (err) {
      this.shares.set([]);
      throw err;
    }
  }

}
