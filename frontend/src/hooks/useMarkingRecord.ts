import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchMarkingById, type MarkingRecord } from "@/services/markings";

/** One cache entry per Marking, shared by the record page and the neighbour warm-up. */
export const markingQueryKey = (id: number) => ["marking", id] as const;

/** How long a warmed neighbour counts as fresh enough not to be asked for again. */
export const NEIGHBOUR_STALE_MS = 5 * 60 * 1000;

const isMarkingId = (id: number | null): id is number => id != null && Number.isInteger(id) && id > 0;

// What the cache holds for a Marking: the record, or null once the server has said there is no
// such record. A request that merely failed throws and is never cached as data, so a neighbour
// whose warm-up failed is asked for again when the viewer steps onto it.
type Cached = MarkingRecord | null;

const SHARED = { refetchOnWindowFocus: false, retry: false } as const;

export type MarkingRecordUpdate = MarkingRecord | ((prev: MarkingRecord | null) => MarkingRecord | null);

export interface MarkingRecordState {
  record: MarkingRecord | null;
  /** True while there is nothing to show yet. A background refresh of a cached record is not loading. */
  loading: boolean;
  /** The server answered that there is no such record. Any cached copy has been dropped. */
  notFound: boolean;
  /** Nothing could be loaded and there is no copy to show. */
  loadFailed: boolean;
  /** A copy loaded earlier is on screen, but the last attempt to refresh it failed. */
  refreshFailed: boolean;
  /** True while a request is in flight, including a background refresh. */
  refreshing: boolean;
  /** Ask the server again. */
  refresh: () => void;
  setRecord: (next: MarkingRecordUpdate) => void;
}

/**
 * The Marking a record page shows (Trello T135).
 *
 * Read through the query cache so a neighbour warmed by `useWarmMarking` renders at once. The
 * server is still asked on every open (`staleTime: 0`), as the page did before: a cached copy
 * is what the viewer sees meanwhile, and the answer replaces it. An answer of "no such record"
 * replaces it too, so a Marking removed meanwhile is not shown as live; a refresh that fails
 * for another reason keeps the copy and reports `refreshFailed`.
 */
export function useMarkingRecord(id: number | null): MarkingRecordState {
  const client = useQueryClient();
  const valid = isMarkingId(id);
  const key = valid ? id : 0;
  const query = useQuery<Cached>({
    queryKey: markingQueryKey(key),
    queryFn: () => fetchMarkingById(key),
    enabled: valid,
    staleTime: 0,
    ...SHARED,
  });
  const { refetch } = query;
  const refresh = useCallback(() => {
    void refetch();
  }, [refetch]);
  const setRecord = useCallback(
    (next: MarkingRecordUpdate) => {
      const queryKey = markingQueryKey(key);
      // Stop a refresh that is still in flight first: its answer is older than this write and
      // would otherwise undo it (the standard optimistic-update order).
      void client.cancelQueries({ queryKey, exact: true }).then(() => {
        client.setQueryData<Cached>(queryKey, (old) => {
          const value = typeof next === "function" ? next(old ?? null) : next;
          return value ?? undefined;
        });
      });
    },
    [client, key],
  );
  const waiting = query.isPending || query.isFetching;
  const nothingYet = query.data === undefined;
  return {
    record: query.data ?? null,
    loading: valid && nothingYet && waiting,
    notFound: valid && query.data === null,
    loadFailed: valid && nothingYet && !waiting && query.isError,
    refreshFailed: valid && query.data != null && query.isError,
    refreshing: query.isFetching,
    refresh,
    setRecord,
  };
}

/**
 * Fetch a neighbouring Marking ahead of the step onto it. An ordinary cached query rather than
 * `queryClient.prefetchQuery`, which the TanStack Query docs mark for removal (DECISIONS.md,
 * 2026-12-08, "Interaction batch"). Does nothing for a null id.
 */
export function useWarmMarking(id: number | null): void {
  const valid = isMarkingId(id);
  const key = valid ? id : 0;
  useQuery<Cached>({
    queryKey: markingQueryKey(key),
    queryFn: () => fetchMarkingById(key),
    enabled: valid,
    staleTime: NEIGHBOUR_STALE_MS,
    ...SHARED,
  });
}
