/** @jest-environment jsdom */
import { render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { markingQueryKey } from "@/hooks/useMarkingRecord";
import { AccountCacheGuard } from "./AccountCacheGuard";

jest.mock("@/hooks/useAuth", () => ({ useAuth: jest.fn() }));
const auth = useAuth as jest.Mock;

function mount(client: QueryClient) {
  const tree = () => <QueryClientProvider client={client}><AccountCacheGuard /></QueryClientProvider>;
  const { rerender } = render(tree());
  return () => rerender(tree());
}

it("does not serve a Marking from the cache once a different person is signed in", async () => {
  const client = new QueryClient();
  auth.mockReturnValue({ id: 1, role: "editor" });
  const rerender = mount(client);
  client.setQueryData(markingQueryKey(7), { id: 7, editorFeedback: "For the editor only" });

  // The same person: nothing is thrown away.
  rerender();
  expect(client.getQueryData(markingQueryKey(7))).toBeDefined();

  // Signed out.
  auth.mockReturnValue(null);
  rerender();
  await waitFor(() => expect(client.getQueryData(markingQueryKey(7))).toBeUndefined());

  // And again when someone else signs in.
  client.setQueryData(markingQueryKey(7), { id: 7 });
  auth.mockReturnValue({ id: 2, role: "contributor" });
  rerender();
  await waitFor(() => expect(client.getQueryData(markingQueryKey(7))).toBeUndefined());
});
