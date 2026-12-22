/** @jest-environment jsdom */
import { act, renderHook } from "@testing-library/react";
import { useInFlight } from "./useInFlight";

it("refuses a second run while the first is going, even before a redraw", async () => {
  const { result } = renderHook(() => useInFlight());
  let finish: () => void = () => {};
  const task = jest.fn(() => new Promise<void>((resolve) => { finish = resolve; }));

  // Both calls use the same render's `run`, as two fast clicks would.
  let second: unknown = "unset";
  await act(async () => {
    void result.current.run(task);
    second = await result.current.run(task);
  });
  expect(task).toHaveBeenCalledTimes(1);
  expect(second).toBeUndefined();
  expect(result.current.inFlight).toBe(true);
  expect(result.current.isRunning()).toBe(true);

  await act(async () => { finish(); });
  expect(result.current.inFlight).toBe(false);
  expect(result.current.isRunning()).toBe(false);
});

it("lets go when the task throws, so the person can try again", async () => {
  const { result } = renderHook(() => useInFlight());
  await act(async () => {
    await expect(result.current.run(() => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
  });
  expect(result.current.inFlight).toBe(false);

  const again = jest.fn().mockResolvedValue("ok");
  await act(async () => {
    expect(await result.current.run(again)).toBe("ok");
  });
});

it("does not show busy for a task that finishes without waiting", async () => {
  const seen: boolean[] = [];
  const { result } = renderHook(() => {
    const flight = useInFlight();
    seen.push(flight.inFlight);
    return flight;
  });
  // What a failed validation looks like: an async function that returns at once.
  await act(async () => {
    await result.current.run(async () => undefined);
  });
  expect(seen).not.toContain(true);
});
