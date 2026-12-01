import {Injectable, signal} from '@angular/core';
import {NetworkService} from '../../model/network/network.service';
import {type AlbumBaseDTO} from '../../../../common/entities/album/AlbumBaseDTO';
import {type SearchQueryDTO} from '../../../../common/entities/SearchQueryDTO';

@Injectable()
export class AlbumsService {
  /** null until the first list arrives */
  public readonly albums = signal<AlbumBaseDTO[] | null>(null);

  constructor(private networkService: NetworkService) {
  }

  public async getAlbums(): Promise<void> {
    this.albums.set(
        (await this.networkService.getJson<AlbumBaseDTO[]>('/albums')).sort(
            (a, b): number => a.name.localeCompare(b.name)
        )
    );
  }

  async deleteAlbum(album: AlbumBaseDTO): Promise<void> {
    await this.networkService.deleteJson('/albums/' + album.id);
    await this.getAlbums();
  }

  async addSavedSearch(
      name: string,
      searchQuery: SearchQueryDTO
  ): Promise<void> {
    await this.networkService.putJson('/albums/saved-searches', {
      name,
      searchQuery,
    });
    await this.getAlbums();
  }
}
