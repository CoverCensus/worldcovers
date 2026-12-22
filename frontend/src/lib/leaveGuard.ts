/**
 * Lets an action that discards the current page ask first when that page holds
 * unsaved input, without the caller knowing which page it is.
 *
 * React Router's useBlocker only sees navigations. Log out is not one until
 * after the session is gone, by which time the form has unmounted. So the form
 * registers a guard here while it has unsaved input, and Log out runs through
 * runWhenSafeToLeave(). Only one page is mounted at a time, hence one guard.
 */
export type LeaveGuard = (action: () => void) => void;

let currentGuard: LeaveGuard | null = null;

/** Registers the guard; returns the function that removes it again. */
export function registerLeaveGuard(guard: LeaveGuard): () => void {
  currentGuard = guard;
  return () => {
    if (currentGuard === guard) currentGuard = null;
  };
}

/** Runs `action` now, or after the person confirms if a page has unsaved input. */
export function runWhenSafeToLeave(action: () => void): void {
  if (currentGuard) currentGuard(action);
  else action();
}
