import {type EnvironmentProviders, provideZonelessChangeDetection} from '@angular/core';
import type {ComponentFixture} from '@angular/core/testing';

/**
 * Zoneless change detection for a TestBed. The app and every TestBed are zoneless since S4b (Angular's default
 * without Zone.js); a spec that names it still documents what it checks: that a view updates by itself.
 * A signal it reads, an AsyncPipe or markForCheck() must tell Angular, as no zone tick renders it after a timer,
 * a promise or a subscription.
 */
export const provideZonelessTesting = (): EnvironmentProviders => provideZonelessChangeDetection();

/**
 * Waits until Angular has rendered what was scheduled. It does not render by itself (no detectChanges()),
 * so a change that nothing told Angular about stays unrendered and the spec fails.
 */
export const rendered = async (fixture: ComponentFixture<unknown>): Promise<HTMLElement> => {
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
};
