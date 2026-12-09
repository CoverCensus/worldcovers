/** @jest-environment jsdom */
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { fetchMarkingById, type MarkingRecord } from "@/services/markings";
import { useMarkingRecord } from "./useMarkingRecord";

jest.mock("@/services/markings", () => ({ fetchMarkingById: jest.fn() }));
const load = fetchMarkingById as jest.Mock;
const marking = (isReviewed: boolean) => ({ id: 7, isReviewed }) as unknown as MarkingRecord;

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient();
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

it("does not let a refresh that was already in flight undo a later write", async () => {
  load.mockResolvedValueOnce(marking(false));
  const { result } = renderHook(() => useMarkingRecord(7), { wrapper });
  await waitFor(() => expect(result.current.record).not.toBeNull());

  // A refresh starts and is slow; the editor confirms the Marking before it answers.
  let answer: (value: MarkingRecord) => void = () => {};
  load.mockReturnValueOnce(new Promise<MarkingRecord>((resolve) => { answer = resolve; }));
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.refreshing).toBe(true));
  act(() => result.current.setRecord(marking(true)));
  await waitFor(() => expect(result.current.record?.isReviewed).toBe(true));

  // The old answer (still "not confirmed") arrives late and is ignored.
  await act(async () => {
    answer(marking(false));
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(result.current.record?.isReviewed).toBe(true);
});

it("tells a record that is not there from a load that failed", async () => {
  load.mockResolvedValueOnce(null);
  const gone = renderHook(() => useMarkingRecord(8), { wrapper });
  await waitFor(() => expect(gone.result.current.notFound).toBe(true));
  expect(gone.result.current.loadFailed).toBe(false);

  load.mockRejectedValueOnce(new Error("Network Error"));
  const failed = renderHook(() => useMarkingRecord(9), { wrapper });
  await waitFor(() => expect(failed.result.current.loadFailed).toBe(true));
  expect(failed.result.current.notFound).toBe(false);
});
