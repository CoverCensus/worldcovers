import { QueryClient } from "@tanstack/react-query";

/**
 * The app's one query client.
 *
 * TanStack Query's default network mode ("online") pauses a request while the
 * browser reports no connection: the query stays in whatever state it was in
 * and never reaches the error state, so a list keeps its old rows and a page
 * waits for ever with nothing said. Every list here has a "could not load"
 * state with Try again, and it must show when the connection is gone too, so
 * queries and mutations always run and fail like any other request.
 *
 * In this mode the library stops refetching on reconnect by default, so that
 * is switched back on: a failed list reloads itself when the connection
 * returns.
 *
 * https://tanstack.com/query/v5/docs/framework/react/guides/network-mode
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { networkMode: "always", refetchOnReconnect: true },
      mutations: { networkMode: "always" },
    },
  });
}
