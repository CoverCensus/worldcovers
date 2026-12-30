/** @jest-environment jsdom */
import { act, renderHook } from "@testing-library/react";
import { LOADER_DELAY_MS, useDelayedFlag } from "./useDelayedFlag";

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it("stays false for a wait shorter than the delay", () => {
  const { result, rerender } = renderHook(({ active }) => useDelayedFlag(active), { initialProps: { active: true } });
  act(() => jest.advanceTimersByTime(LOADER_DELAY_MS - 1));
  expect(result.current).toBe(false);
  rerender({ active: false });
  act(() => jest.advanceTimersByTime(LOADER_DELAY_MS));
  expect(result.current).toBe(false);
});

it("turns true once the wait reaches the delay, and false again when it ends", () => {
  const { result, rerender } = renderHook(({ active }) => useDelayedFlag(active), { initialProps: { active: true } });
  act(() => jest.advanceTimersByTime(LOADER_DELAY_MS));
  expect(result.current).toBe(true);
  rerender({ active: false });
  expect(result.current).toBe(false);
});
