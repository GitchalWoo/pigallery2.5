import {Component, input, ChangeDetectionStrategy} from '@angular/core';
import {GridSizes} from '../../../../../common/entities/GridSizes';

import { NgIconComponent } from '@ng-icons/core';

@Component({
    selector: 'app-grid-size-icon',
    templateUrl: './grid-size-icon.component.html',
    styleUrls: ['./grid-size-icon.component.css'],
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [NgIconComponent]
})
export class GridSizeIconComponent {
  readonly method = input.required<number>();
  public readonly GridSizes = GridSizes;
}
