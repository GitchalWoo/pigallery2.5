import {ChangeDetectionStrategy, Component, input, output} from '@angular/core';
import {BsDropdownDirective, BsDropdownMenuDirective, BsDropdownToggleDirective} from 'ngx-bootstrap/dropdown';
import {GridSizes} from '../../../../../common/entities/GridSizes';
import {Utils} from '../../../../../common/Utils';
import {GridSizeIconComponent} from '../grid-size-icon/grid-size-icon.component';
import {StringifyGridSize} from '../../../pipes/StringifyGridSize';

/**
 * The grid size dropdown of the gallery navigator and the Timeline bar.
 * The caller keeps and saves the size (GalleryNavigatorService); this only shows it and reports a choice.
 */
@Component({
  selector: 'app-grid-size-menu',
  templateUrl: './grid-size-menu.component.html',
  styleUrls: ['./grid-size-menu.component.css'],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    BsDropdownDirective,
    BsDropdownToggleDirective,
    BsDropdownMenuDirective,
    GridSizeIconComponent,
    StringifyGridSize,
  ]
})
export class GridSizeMenuComponent {
  readonly size = input.required<GridSizes>();
  // the default size shows an outlined button, a chosen one a filled button
  readonly isDefault = input(true);
  readonly sizeChange = output<GridSizes>();
  readonly gridSizes: { key: number; value: string }[] = Utils.enumToArray(GridSizes);
}
