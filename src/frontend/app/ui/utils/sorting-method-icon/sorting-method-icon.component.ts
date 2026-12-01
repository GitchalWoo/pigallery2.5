import {Component, input, ChangeDetectionStrategy} from '@angular/core';
import {GroupSortByTypes} from '../../../../../common/entities/SortingMethods';

import { NgIconComponent } from '@ng-icons/core';

@Component({
    selector: 'app-sorting-method-icon',
    templateUrl: './sorting-method-icon.component.html',
    styleUrls: ['./sorting-method-icon.component.css'],
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [NgIconComponent]
})
export class SortingMethodIconComponent {
  readonly method = input.required<number>();
  public readonly GroupSortByTypes = GroupSortByTypes;
}
