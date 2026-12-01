import {Component, input, model, ChangeDetectionStrategy} from '@angular/core';
import { BsDatepickerInputDirective, BsDatepickerDirective } from 'ngx-bootstrap/datepicker';
import { FormsModule } from '@angular/forms';

@Component({
    selector: 'app-timestamp-datepicker',
    templateUrl: './datepicker.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [
        BsDatepickerInputDirective,
        FormsModule,
        BsDatepickerDirective,
    ]
})
export class TimeStampDatePickerComponent {
  readonly timestamp = model(0);
  readonly name = input.required<string>();

  private readonly date: Date = new Date();

  /**
   * The picker's value. Always the same Date, changed in place: giving [ngModel] a new Date
   * for every value makes the picker report it again, in an endless loop.
   */
  get pickerDate(): Date {
    this.date.setTime(this.timestamp());
    return this.date;
  }

  onChange(date: Date | string): void {
    const val = new Date(date).getTime();
    if (val !== this.timestamp()) {
      this.timestamp.set(val);
    }
  }
}
