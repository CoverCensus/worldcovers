import { useEffect, useState } from "react";

/** How long a wait may last before the page says it is waiting (website-building: delay any loader 300 ms). */
export const LOADER_DELAY_MS = 300;

/**
 * True only once `active` has stayed true for `delayMs`. A wait that ends sooner never shows
 * its spinner, so a quick step between records does not flash one (Trello T135).
 */
export function useDelayedFlag(active: boolean, delayMs: number = LOADER_DELAY_MS): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return undefined;
    }
    const timer = window.setTimeout(() => setShown(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [active, delayMs]);
  return active && shown;
}
