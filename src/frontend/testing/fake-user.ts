import {type Signal, signal} from '@angular/core';
import {BehaviorSubject, type Observable} from 'rxjs';
import type {UserDTO} from '../../common/entities/UserDTO';

/**
 * The user state of AuthenticationService for specs: mock it with
 * `{user: fake.signal, userChanges: fake.changes}` and change the user with `fake.next()`.
 * Like the service, it sets the signal and emits the change synchronously.
 */
export interface FakeUser {
  readonly signal: Signal<UserDTO | null>;
  readonly changes: Observable<UserDTO | null>;
  readonly value: UserDTO | null;
  next(user: UserDTO | null): void;
}

export const fakeUser = (initial: UserDTO | null = null): FakeUser => {
  const state = signal<UserDTO | null>(initial);
  const subject = new BehaviorSubject<UserDTO | null>(initial);
  return {
    signal: state.asReadonly(),
    changes: subject.asObservable(),
    get value(): UserDTO | null {
      return state();
    },
    next(user: UserDTO | null): void {
      state.set(user);
      subject.next(user);
    }
  };
};
