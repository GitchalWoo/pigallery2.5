import {Injectable, signal} from '@angular/core';
import {NetworkService} from '../../model/network/network.service';
import {type PersonDTO} from '../../../../common/entities/PersonDTO';
import {type SortingMethod} from '../../../../common/entities/SortingMethods';
import {Config} from '../../../../common/config/public/Config';

@Injectable()
export class FacesService {
  /** null until the first list arrives; replaced (never changed in place) on every change */
  public readonly persons = signal<PersonDTO[] | null>(null);
  public readonly sorting = signal<SortingMethod>({
    method: Config.Faces.sorting.method,
    ascending: Config.Faces.sorting.ascending
  });

  constructor(private networkService: NetworkService) {
  }

  public isDefaultSorting(){
    const sorting = this.sorting();
    return sorting.method === Config.Faces.sorting.method &&
      sorting.ascending === Config.Faces.sorting.ascending;
  }

  public async setFavourite(
    person: PersonDTO,
    isFavourite: boolean
  ): Promise<void> {
    const updated = await this.networkService.postJson<PersonDTO>(
      '/person/' + person.name,
      {isFavourite}
    );
    const updatesList = this.persons();
    if (updatesList?.some(p => p.id === updated.id)) {
      this.persons.set(updatesList.map(p => p.id === updated.id ? updated : p));
    }
  }

  public async getPersons(): Promise<void> {
    this.persons.set(
      await this.networkService.getJson<PersonDTO[]>('/person')
    );
  }

  public setSorting(sorting: SortingMethod): void {
    this.sorting.set(sorting);
  }
}
