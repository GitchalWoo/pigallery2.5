import {type EnvironmentProviders, provideZonelessChangeDetection} from '@angular/core';
import type {ComponentFixture} from '@angular/core/testing';

/**
 * Zoneless change detection for a TestBed, while the app still runs with Zone.js (ZONELESS_MIGRATION_PLAN.md).
 * A spec with it proves that a view updates by itself: a signal it reads, an AsyncPipe or markForCheck()
 * must tell Angular, as no zone tick renders it after a timer, a promise or a subscription.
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
