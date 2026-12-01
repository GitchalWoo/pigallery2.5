import {TestBed} from '@angular/core/testing';
import {TimeStampDatePickerComponent} from './datepicker.component';
import {TimeStampTimePickerComponent} from '../timestamp-timepicker/timepicker.component';

/**
 * The pickers must hand ngx-bootstrap the same Date object for every value: a new Date per value
 * makes the picker report it again, in an endless loop (froze /admin, see AGENTS.md).
 */
describe('Timestamp pickers', () => {
  it('date picker: keeps one Date and reports only the changes the user makes', () => {
    const picker = TestBed.runInInjectionContext(() => new TimeStampDatePickerComponent());
    const emitted: number[] = [];
    picker.timestamp.subscribe(v => emitted.push(v));

    const date = picker.pickerDate;
    picker.timestamp.set(Date.UTC(2024, 0, 2, 3, 4));
    expect(picker.pickerDate).toBe(date);
    expect(date.getTime()).toBe(Date.UTC(2024, 0, 2, 3, 4));

    emitted.length = 0;
    // the picker reports the value it was given: nothing changes
    picker.onChange(new Date(Date.UTC(2024, 0, 2, 3, 4)));
    expect(emitted).toEqual([]);

    picker.onChange(new Date(Date.UTC(2025, 5, 6)));
    expect(emitted).toEqual([Date.UTC(2025, 5, 6)]);
    expect(picker.pickerDate).toBe(date);
    expect(date.getTime()).toBe(Date.UTC(2025, 5, 6));
  });

  it('time picker: keeps one Date and stores minutes since midnight', () => {
    const picker = TestBed.runInInjectionContext(() => new TimeStampTimePickerComponent());
    const emitted: (number | undefined)[] = [];
    picker.timestamp.subscribe(v => emitted.push(v));

    const date = picker.pickerDate;
    picker.timestamp.set(13 * 60 + 45);
    expect(picker.pickerDate).toBe(date);
    expect([date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()]).toEqual([13, 45, 0]);

    emitted.length = 0;
    picker.onChange(new Date(date.getTime()));
    expect(emitted).toEqual([]);

    const later = new Date(date.getTime());
    later.setUTCHours(7, 5);
    picker.onChange(later);
    expect(emitted).toEqual([7 * 60 + 5]);
    expect(picker.pickerDate).toBe(date);
  });
});
