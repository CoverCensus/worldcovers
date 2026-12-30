/** @jest-environment jsdom */
/**
 * Trello T141: the home page gives a signed-in person a next step. A
 * contributor gets a contribute link; an editor also gets the number of
 * submissions waiting for review, as a link to the review queue, and that
 * line never reads 0 while the number is loading or could not be loaded. A
 * number already shown stays when a later refresh fails.
 * Signed-out visitors see what they saw before.
 * Run from frontend/: npx jest src/pages/Index.nextStep.test.tsx
 */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { listSubmissions } from "@/services/submissions";
import Index from "./Index";

let mockUser: { id: number; role: string } | null = null;
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => mockUser }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/hooks/useMarkingYearRange", () => ({
  useMarkingYearRange: () => ({ earliestYear: 1756, latestYear: 1869 }),
}));
jest.mock("@/services/markings", () => ({ getMarkingCount: jest.fn().mockResolvedValue(12) }));
jest.mock("@/services/postOffices", () => ({ getPostOfficeCount: jest.fn().mockResolvedValue(7) }));
jest.mock("@/services/regions", () => ({ getRegions: jest.fn().mockResolvedValue([{ id: 1 }]) }));
jest.mock("@/services/submissions", () => ({
  ...jest.requireActual("@/services/submissions"),
  listSubmissions: jest.fn(),
}));

const loadQueue = listSubmissions as jest.Mock;
const REVIEW_QUEUE = "/dashboard?tab=editor&e_status=pending";
const contributor = { id: 1, role: "contributor" };
const editor = { id: 2, role: "editor" };

function openHome() {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/"]}>
        <Index />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

/** The block under the page title: the two actions and, for an editor, the review line. */
const hero = () => screen.getByRole("heading", { level: 1 }).parentElement as HTMLElement;
const href = (name: string | RegExp) =>
  within(hero()).getByRole("link", { name }).getAttribute("href");
/** No count of any kind, and not the "none waiting" wording either. */
function expectNoCountClaimed() {
  expect(hero().textContent).not.toMatch(/\d/);
  expect(hero().textContent).not.toContain("Nothing is waiting");
  expect(within(hero()).queryByRole("link", { name: /review/ })).toBeNull();
}

beforeEach(() => {
  // A reset, not a clear: an implementation one test gave the request (one
  // that never settles, say) must not reach the next. Each editor test gives
  // its own answer; the other mocks keep the fixed answers set above.
  loadQueue.mockReset();
  mockUser = null;
  // The FAQ block reads with fetch; with none to show it stays hidden.
  global.fetch = jest.fn().mockResolvedValue({ ok: false });
});

it("shows a signed-out visitor the same two buttons and the Start Contributing band", async () => {
  openHome();

  expect(within(hero()).getByRole("button", { name: "Browse Catalog" })).toBeTruthy();
  expect(within(hero()).getByRole("button", { name: "Contribute" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Start Contributing" })).toBeTruthy();
  expect(within(hero()).queryByRole("link")).toBeNull();
  await screen.findByText("Markings Cataloged");
  expect(loadQueue).not.toHaveBeenCalled();
});

it("gives a contributor a contribute link and no review line", async () => {
  mockUser = contributor;
  openHome();

  expect(within(hero()).queryByRole("link", { name: "Contribute a marking" })).toBeNull();
  expect(href("Browse Catalog")).toBe("/search");
  expect(within(hero()).queryByText(/review/i)).toBeNull();
  expect(screen.queryByRole("button", { name: "Start Contributing" })).toBeNull();
  await screen.findByText("Markings Cataloged");
  expect(loadQueue).not.toHaveBeenCalled();
});

it.each([
  [14, "14 submissions waiting for review"],
  [1, "1 submission waiting for review"],
])("gives an editor the %s waiting as a link to the review queue", async (count, label) => {
  mockUser = editor;
  loadQueue.mockResolvedValue({ items: [], count, next: null });
  openHome();

  const link = await within(hero()).findByRole("link", { name: label });
  expect(link.getAttribute("href")).toBe(REVIEW_QUEUE);
  expect(within(hero()).queryByRole("link", { name: "Contribute a marking" })).toBeNull();
  // The request the Dashboard makes for its "To review" tile.
  expect(loadQueue).toHaveBeenCalledTimes(1);
  expect(loadQueue.mock.calls[0][0]).toEqual({ mode: "editor", status: "pending", pageSize: 1 });
});

it("says the review queue is being checked while the number loads, and never 0", async () => {
  mockUser = editor;
  loadQueue.mockImplementation(() => new Promise(() => undefined));
  openHome();

  expect((await within(hero()).findByRole("status")).textContent).toContain("Checking the review queue");
  expectNoCountClaimed();
});

it("says the review queue could not be checked, never 0, and checks again on Try again", async () => {
  mockUser = editor;
  loadQueue.mockRejectedValueOnce(new Error("Network Error"));
  openHome();

  const alert = await within(hero()).findByRole("alert");
  expect(alert.textContent).toContain("Could not check the review queue.");
  expectNoCountClaimed();

  loadQueue.mockResolvedValue({ items: [], count: 3, next: null });
  await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));

  await waitFor(() => expect(href("3 submissions waiting for review")).toBe(REVIEW_QUEUE));
  expect(within(hero()).queryByRole("alert")).toBeNull();
  expect(loadQueue).toHaveBeenCalledTimes(2);
});

it("keeps a known number when a later refresh fails, with a quiet line and no alert", async () => {
  mockUser = editor;
  loadQueue.mockResolvedValueOnce({ items: [], count: 14, next: null });
  const client = openHome();
  await within(hero()).findByRole("link", { name: "14 submissions waiting for review" });

  // What one dropped request does when the window regains focus.
  loadQueue.mockRejectedValueOnce(new Error("Network Error"));
  await act(async () => {
    await client.refetchQueries();
  });

  expect((await within(hero()).findByRole("status")).textContent).toBe("Could not check again just now.");
  expect(href("14 submissions waiting for review")).toBe(REVIEW_QUEUE);
  expect(within(hero()).queryByRole("alert")).toBeNull();

  loadQueue.mockResolvedValueOnce({ items: [], count: 15, next: null });
  await userEvent.click(within(hero()).getByRole("button", { name: "Try again" }));

  await waitFor(() => expect(href("15 submissions waiting for review")).toBe(REVIEW_QUEUE));
  expect(within(hero()).queryByRole("status")).toBeNull();
  // The button left the page with focus on it; focus moved to the line, not to the top.
  expect(hero().contains(document.activeElement)).toBe(true);
});

it("shows no review line, and nothing about a connection, when the session has ended", async () => {
  mockUser = editor;
  loadQueue.mockRejectedValue(Object.assign(new Error("Not signed in."), { status: 401 }));
  openHome();

  await waitFor(() => expect(loadQueue).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(within(hero()).queryByText(/review/i)).toBeNull());
  expect(hero().textContent).not.toMatch(/connection/i);
  expect(within(hero()).queryByRole("alert")).toBeNull();
  expect(within(hero()).queryByRole("link", { name: "Contribute a marking" })).toBeNull();
});

it("treats a reply with no total as not known, not as none waiting", async () => {
  mockUser = editor;
  loadQueue.mockResolvedValue({ items: [], count: null, next: null });
  openHome();

  expect((await within(hero()).findByRole("alert")).textContent).toContain("Could not check");
  expectNoCountClaimed();
});

it("says in words that nothing is waiting when the queue is empty", async () => {
  mockUser = editor;
  loadQueue.mockResolvedValue({ items: [], count: 0, next: null });
  openHome();

  expect(await within(hero()).findByText("Nothing is waiting for review.")).toBeTruthy();
  expect(hero().textContent).not.toMatch(/\d/);
  expect(within(hero()).queryByRole("link", { name: /review/ })).toBeNull();
});
