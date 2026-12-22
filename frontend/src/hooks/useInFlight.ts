import { useCallback, useRef, useState } from "react";

/**
 * One send at a time. `run(task)` starts `task` unless one is already going,
 * in which case it does nothing and resolves to undefined.
 *
 * The lock is a ref, set before `task` is called: a second click is refused
 * even when it arrives before React has redrawn the button as disabled, or
 * while `task` is still awaiting something it needs before the request. The
 * lock is released when `task` settles, whether it resolved or threw.
 *
 * `inFlight` is for `disabled` and button labels. It turns true only for a
 * task that is really waiting: one that returns without awaiting (a failed
 * validation, a missing sign-in) never shows as busy, so the form's controls
 * do not blink disabled under the keyboard focus.
 *
 * `isRunning()` reads the lock itself, for a step that must not even begin
 * (opening a "delete this?" question) while a send is going.
 */
export function useInFlight() {
  const lock = useRef(false);
  const [inFlight, setInFlight] = useState(false);

  const run = useCallback(async <T,>(task: () => Promise<T>): Promise<T | undefined> => {
    if (lock.current) return undefined;
    lock.current = true;
    try {
      const pending = task();
      let settled = false;
      const markSettled = () => {
        settled = true;
      };
      // Queued first, so for a task that has already finished it runs before
      // the check below.
      pending.then(markSettled, markSettled);
      void Promise.resolve().then(() => {
        if (!settled) setInFlight(true);
      });
      return await pending;
    } finally {
      lock.current = false;
      setInFlight(false);
    }
  }, []);

  const isRunning = useCallback(() => lock.current, []);

  return { inFlight, run, isRunning };
}
