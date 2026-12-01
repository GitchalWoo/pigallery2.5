import {Component, input, model, ChangeDetectionStrategy} from '@angular/core';
import { TimepickerComponent } from 'ngx-bootstrap/timepicker';
import { FormsModule } from '@angular/forms';

@Component({
    selector: 'app-timestamp-timepicker',
    templateUrl: './timepicker.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [TimepickerComponent, FormsModule]
})
export class TimeStampTimePickerComponent {
  /** Minutes since midnight (UTC). undefined: like before strict, an invalid time */
  readonly timestamp = model<number | undefined>(0);
  readonly name = input.required<string>();

  private readonly date: Date = new Date();

  constructor() {
    this.date.setUTCSeconds(0);
    this.date.setUTCMilliseconds(0);
  }

  /**
   * The picker's value. Always the same Date, changed in place: giving [ngModel] a new Date
   * for every value makes the picker report it again, in an endless loop.
   */
  get pickerDate(): Date {
    const val = this.timestamp() as number;
    this.date.setUTCHours(Math.min(23, Math.floor(val / 60)));
    this.date.setUTCMinutes(val % 60);
    return this.date;
  }

  onChange(date: Date | string): void {
    const d = new Date(date);
    const val = d.getUTCHours() * 60 + d.getUTCMinutes();
    if (val !== this.timestamp()) {
      this.timestamp.set(val);
    }
  }
}
