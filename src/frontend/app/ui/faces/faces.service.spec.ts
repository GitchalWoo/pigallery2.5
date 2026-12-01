import {FacesService} from './faces.service';
import {type PersonDTO} from '../../../../common/entities/PersonDTO';
import {type NetworkService} from '../../model/network/network.service';
import {SortByDirectionalTypes} from '../../../../common/entities/SortingMethods';
import {Config} from '../../../../common/config/public/Config';

describe('FacesService', () => {
  const alice = {id: 1, name: 'Alice', isFavourite: false} as PersonDTO;
  const bob = {id: 2, name: 'Bob', isFavourite: false} as PersonDTO;

  const create = () => {
    const network = {
      getJson: vi.fn().mockResolvedValue([alice, bob]),
      postJson: vi.fn((_url: string, data: {isFavourite: boolean}) =>
        Promise.resolve({...alice, isFavourite: data.isFavourite})),
    };
    return {service: new FacesService(network as unknown as NetworkService), network};
  };

  it('is null until the persons arrive', async () => {
    const {service} = create();
    expect(service.persons()).toBeNull();
    await service.getPersons();
    expect(service.persons()).toEqual([alice, bob]);
  });

  it('replaces the list on a favourite change, so its readers see a new value', async () => {
    const {service} = create();
    await service.getPersons();
    const before = service.persons()!;

    await service.setFavourite(alice, true);

    const after = service.persons()!;
    expect(after).not.toBe(before);
    expect(after[0].isFavourite).toBe(true);
    expect(after[1]).toBe(bob);
    // the old list is not changed in place
    expect(before[0]).toBe(alice);
  });

  it('keeps the list when the changed person is not in it', async () => {
    const {service, network} = create();
    network.getJson.mockResolvedValue([bob]);
    await service.getPersons();
    const before = service.persons();
    await service.setFavourite(alice, true);
    expect(service.persons()).toBe(before);
  });

  it('tells whether the sorting is the configured default', () => {
    const {service} = create();
    expect(service.isDefaultSorting()).toBe(true);
    service.setSorting({
      method: Config.Faces.sorting.method === SortByDirectionalTypes.Name
        ? SortByDirectionalTypes.PersonCount : SortByDirectionalTypes.Name,
      ascending: Config.Faces.sorting.ascending,
    });
    expect(service.isDefaultSorting()).toBe(false);
  });
});
