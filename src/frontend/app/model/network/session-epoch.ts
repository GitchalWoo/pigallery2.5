import {Injectable} from '@angular/core';

/**
 * Counts the changes of the session (login, share login, logout). A request remembers the epoch it was sent in:
 * its authentication error is stale when the session changed meanwhile, and must not reset the user or log out.
 * Example: the anonymous GET /user/me of the login page answers 401 after the user has signed in; acting on it
 * would send the signed-in user back to the login page, or end the new session.
 */
@Injectable({providedIn: 'root'})
export class SessionEpoch {
  private epoch = 0;

  get current(): number {
    return this.epoch;
  }

  /** The session changed: the requests sent before this belong to the previous one. */
  next(): void {
    this.epoch++;
  }

  isStale(sentIn: number): boolean {
    return sentIn !== this.epoch;
  }
}
