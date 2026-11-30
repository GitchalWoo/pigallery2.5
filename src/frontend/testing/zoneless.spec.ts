import {ChangeDetectionStrategy, Component, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideZonelessTesting, rendered} from './zoneless';

@Component({
  selector: 'app-zoneless-probe',
  template: '<span class="signal">{{ fromSignal() }}</span><span class="field">{{ fromField }}</span>',
  changeDetection: ChangeDetectionStrategy.Eager
})
class ZonelessProbeComponent {
  readonly fromSignal = signal('before');
  fromField = 'before';

  later(): Promise<void> {
    return new Promise((resolve) => setTimeout(() => {
      this.fromSignal.set('after');
      this.fromField = 'after';
      resolve();
    }));
  }
}

// Phase 0 of ZONELESS_MIGRATION_PLAN.md: the harness renders what Angular is told about, and only that
describe('zoneless test harness', () => {
  const setUp = async () => {
    TestBed.configureTestingModule({providers: [provideZonelessTesting()]});
    const fixture = TestBed.createComponent(ZonelessProbeComponent);
    await rendered(fixture);
    return fixture;
  };

  it('renders a signal set in a timer without a manual detectChanges()', async () => {
    const fixture = await setUp();
    await fixture.componentInstance.later();
    const element = await rendered(fixture);
    expect(element.querySelector('.signal')!.textContent).toBe('after');
  });

  it('leaves a plain field set in a timer unrendered: the notification is missing', async () => {
    const fixture = await setUp();
    // only the field changes: nothing tells Angular
    await new Promise<void>((resolve) => setTimeout(() => {
      fixture.componentInstance.fromField = 'after';
      resolve();
    }));
    const element = await rendered(fixture);
    expect(element.querySelector('.field')!.textContent).toBe('before');
  });
});
