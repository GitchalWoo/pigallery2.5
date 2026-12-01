import {Component, computed, input, model, ChangeDetectionStrategy} from '@angular/core';
import {BlogService, type GroupedMarkdown} from './blog.service';
import { MarkdownComponent } from 'ngx-markdown';
import { NgIconComponent } from '@ng-icons/core';
import { FileDTOToRelativePathPipe } from '../../../pipes/FileDTOToRelativePathPipe';

@Component({
    selector: 'app-gallery-blog',
    templateUrl: './blog.gallery.component.html',
    styleUrls: ['./blog.gallery.component.css'],
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [
    MarkdownComponent,
    NgIconComponent,
    FileDTOToRelativePathPipe
]
})
export class GalleryBlogComponent {
  readonly open = model(false);
  /**
   * Blog is inserted to the top (when date is null) and to all date groups, when date is set
   */
  readonly date = input<Date | null | undefined>(null);
  readonly markdowns = computed((): GroupedMarkdown[] | undefined => this.blogService.getMarkDowns(this.date()));

  constructor(public blogService: BlogService) {
  }

  toggleCollapsed(): void {
    this.open.update(open => !open);
  }
}

