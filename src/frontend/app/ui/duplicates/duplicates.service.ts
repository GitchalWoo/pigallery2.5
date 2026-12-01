import {Injectable, signal} from '@angular/core';
import {NetworkService} from '../../model/network/network.service';
import {type DuplicatesDTO} from '../../../../common/entities/DuplicatesDTO';

@Injectable()
export class DuplicateService {
  /** null until the first list arrives */
  public readonly duplicates = signal<DuplicatesDTO[] | null>(null);

  constructor(private networkService: NetworkService) {
  }

  public async getDuplicates(): Promise<void> {
    this.duplicates.set(
        await this.networkService.getJson<DuplicatesDTO[]>('/admin/duplicates')
    );
  }
}
