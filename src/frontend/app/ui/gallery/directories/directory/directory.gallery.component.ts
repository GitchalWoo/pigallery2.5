import {Component, input, type OnDestroy, type OnInit, ChangeDetectionStrategy} from '@angular/core';
import {type SubDirectoryDTO} from '../../../../../../common/entities/DirectoryDTO';
import {RouterLink} from '@angular/router';
import {Utils} from '../../../../../../common/Utils';
import {Media} from '../../Media';
import {Thumbnail, ThumbnailManagerService,} from '../../thumbnailManager.service';
import {QueryService} from '../../../../model/query.service';
import {type CoverPhotoDTO} from '../../../../../../common/entities/PhotoDTO';

import { IconComponent } from '../../../../icon.component';
import {CssUrlPipe} from '../../../../pipes/CssUrlPipe';

@Component({
    selector: 'app-gallery-directory',
    templateUrl: './directory.gallery.component.html',
    styleUrls: ['./directory.gallery.component.css'],
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [
    RouterLink,
    IconComponent,
    CssUrlPipe
]
})
export class GalleryDirectoryComponent implements OnInit, OnDestroy {
  readonly directory = input.required<SubDirectoryDTO>();
  readonly size = input.required<number>();
  // its state is signals: the cover appears when the thumbnail is generated
  thumbnail: Thumbnail | null = null;

  constructor(
      private thumbnailService: ThumbnailManagerService,
      public queryService: QueryService
  ) {
  }

  public get SamplePhoto(): CoverPhotoDTO | null | undefined {
    return this.directory().cache?.cover;
  }

  // TODO: implement scroll
  /* isInView(): boolean {
     return document.body.scrollTop < this.container.nativeElement.offsetTop + this.container.nativeElement.clientHeight
       && document.body.scrollTop + window.innerHeight > this.container.nativeElement.offsetTop;
   }*/

  getDirectoryPath(): string {
    return Utils.concatUrls(this.directory().path, this.directory().name);
  }

  ngOnDestroy(): void {
    if (this.thumbnail != null) {
      this.thumbnail.destroy();
    }
  }

  ngOnInit(): void {
    const cover = this.directory().cache?.cover;
    if (cover) {
      this.thumbnail = this.thumbnailService.getThumbnail(
          new Media(cover, this.size(), this.size())
      );
    }
  }
}

