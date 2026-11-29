import {Pipe, type PipeTransform} from '@angular/core';
import {type FileDTO} from '../../../common/entities/FileDTO';
import {Config} from '../../../common/config/public/Config';

@Pipe({
    name: 'gpxFiles',
    standalone: true,
})
export class GPXFilesFilterPipe implements PipeTransform {
  transform(metaFiles: FileDTO[] | null | undefined): FileDTO[] {
    if (!Config.MetaFile.gpx) {
      return [];
    }
    if (!metaFiles) {
      return [];
    }
    return metaFiles.filter((f: FileDTO): boolean =>
        f.name.toLocaleLowerCase().endsWith('.gpx')
    );
  }
}
