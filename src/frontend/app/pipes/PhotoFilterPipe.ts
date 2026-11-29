import {Pipe, type PipeTransform} from '@angular/core';
import {type MediaDTO, MediaDTOUtils} from '../../../common/entities/MediaDTO';
import {type PhotoDTO} from '../../../common/entities/PhotoDTO';
import {type MediaGroup} from '../ui/gallery/navigator/sorting.service';

@Pipe({
    name: 'photosOnly',
    standalone: true
})
export class PhotoFilterPipe implements PipeTransform {
  transform(mediaGroups: MediaGroup[] | null | undefined): PhotoDTO[] {
    if (!mediaGroups) {
      return [];
    }
    const ret: PhotoDTO[] = [];
    for (const group of mediaGroups) {
      ret.push(...group.media.filter((m: MediaDTO): boolean =>
          MediaDTOUtils.isPhoto(m)
      ) as PhotoDTO[]);
    }
    return ret;
  }
}
