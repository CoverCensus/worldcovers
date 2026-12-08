import { useState, useEffect } from 'react';

/**
 * Like useDebounce, and also hands back a function that applies a value at once.
 * The catalog uses it so Enter, "Clear filters" and a removed filter chip do not
 * wait out the typing pause (Trello T134).
 */
export function useFlushableDebounce<T>(value: T, delay: number): [T, (next: T) => void] {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedValue(value);
    }, delay);

    return () => clearTimeout(timer);
  }, [value, delay]);

  return [debouncedValue, setDebouncedValue];
}

/**
 * Returns a debounced value that updates only after `delay` ms of no changes.
 * Use for text inputs to avoid API calls on every keypress.
 */
export function useDebounce<T>(value: T, delay: number): T {
  return useFlushableDebounce(value, delay)[0];
}
