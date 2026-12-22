/** @jest-environment jsdom */
/**
 * Trello T136: the Dashboard never says "none" or "0" while a list is loading
 * or after its load failed. Before, a dropped connection read "You haven't
 * submitted anything yet." and the count tiles read 0.
 * Run from frontend/: npx jest src/pages/Dashboard.honestStates.test.tsx
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { listMySubmissions, listSubmissions } from "@/services/submissions";
import { getRecycleBinMarkings } from "@/services/markings";
import { getRecycleBinCovers } from "@/services/covers";
import Dashboard from "./Dashboard";

let mockUser: { id: number; role: string } = { id: 1, role: "contributor" };
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => mockUser }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/hooks/useFilterOptions", () => ({
  useFilterOptions: () => ({
    colorOptions: [], shapeOptions: [], stateOptions: [], isLoading: false, error: null, refetch: jest.fn(),
  }),
}));
jest.mock("@/services/submissions", () => ({
  ...jest.requireActual("@/services/submissions"),
  listMySubmissions: jest.fn(),
  listSubmissions: jest.fn(),
}));
jest.mock("@/services/markings", () => ({
  ...jest.requireActual("@/services/markings"),
  getRecycleBinMarkings: jest.fn(),
}));
jest.mock("@/services/covers", () => ({
  ...jest.requireActual("@/services/covers"),
  getRecycleBinCovers: jest.fn(),
}));

const loadMine = listMySubmissions as jest.Mock;
const loadQueue = listSubmissions as jest.Mock;
const neverSettles = () => new Promise(() => undefined);
const draft = {
  id: 7,
  status: "draft",
  createdAt: "2026-01-02T00:00:00Z",
  updatedAt: "2026-01-02T00:00:00Z",
  submittedData: { town: "Benton", state: "Alabama", inscriptionTxt: "BENTON" },
};

function openDashboard(path = "/dashboard") {
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={[path]}>
        <Dashboard />
      </MemoryRouter>
    </TooltipProvider>,
  );
}

const tiles = () => screen.getByRole("region", { name: "Submission counts" });

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // What a Radix Select needs from the browser to open in jsdom.
  Element.prototype.scrollIntoView = jest.fn();
  Element.prototype.hasPointerCapture = jest.fn().mockReturnValue(false);
  Element.prototype.setPointerCapture = jest.fn();
  Element.prototype.releasePointerCapture = jest.fn();
});

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = { id: 1, role: "contributor" };
  loadQueue.mockResolvedValue({ items: [], count: 0 });
});

it("says the submissions are loading, not that there are none or 0", async () => {
  loadMine.mockImplementation(neverSettles);
  openDashboard();

  expect((await screen.findAllByText("Loading submissions...")).length).toBeGreaterThan(0);
  expect(screen.queryByText("0 results")).toBeNull();
  expect(screen.queryByText("You haven't submitted anything yet.")).toBeNull();
  expect(within(tiles()).getByRole("link", { name: "Drafts: loading" })).toBeTruthy();
});

it("says the submissions could not be loaded, and loads them on Try again", async () => {
  loadMine.mockRejectedValueOnce(new Error("Network Error"));
  openDashboard();

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Could not load your submissions.");
  expect(screen.queryByText("You haven't submitted anything yet.")).toBeNull();
  expect(screen.queryByText("0 results")).toBeNull();
  expect(screen.getByText("Submissions could not be loaded")).toBeTruthy();
  expect(within(tiles()).getByRole("link", { name: "Drafts: not available" })).toBeTruthy();

  loadMine.mockResolvedValue({ items: [draft], incomplete: false });
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));

  await waitFor(() => expect(within(tiles()).getByRole("link", { name: "1 draft" })).toBeTruthy());
  expect(screen.queryByRole("alert")).toBeNull();
  expect(loadMine).toHaveBeenCalledTimes(2);
});

it("still says nothing has been submitted when the list really is empty", async () => {
  loadMine.mockResolvedValue({ items: [], incomplete: false });
  openDashboard();
  expect(await screen.findByText("You haven't submitted anything yet.")).toBeTruthy();
  expect(screen.getByText("0 results")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("says so beside the list when only some of the submissions came back", async () => {
  loadMine.mockResolvedValue({ items: [draft], incomplete: true });
  openDashboard();
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("this list is not complete");
  expect(within(alert).getByRole("button", { name: "Try again" })).toBeTruthy();
});

it("does not call a failed review queue empty", async () => {
  mockUser = { id: 2, role: "editor" };
  loadMine.mockResolvedValue({ items: [], incomplete: false });
  loadQueue.mockRejectedValue(new Error("Network Error"));
  openDashboard("/dashboard?tab=editor");

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Could not load the submission history.");
  expect(screen.queryByText("No submissions in history for the selected status.")).toBeNull();
  expect(screen.getByText("History could not be loaded")).toBeTruthy();
});

it("gives no number, not even 0, on a count tile when only part of the list came back", async () => {
  loadMine.mockResolvedValue({ items: [draft], incomplete: true });
  openDashboard();
  await screen.findByRole("alert");
  // One draft is known, but "1 draft" would be a guess and "0 pending" could be false.
  expect(within(tiles()).getByRole("link", { name: "Drafts: not available" })).toBeTruthy();
  expect(within(tiles()).getByRole("link", { name: "Pending: not available" })).toBeTruthy();
  expect(within(tiles()).queryByRole("link", { name: /^\d/ })).toBeNull();
});

it("says why the tiles have no numbers on the review tab too", async () => {
  mockUser = { id: 2, role: "editor" };
  loadMine.mockRejectedValue(new Error("Network Error"));
  openDashboard("/dashboard?tab=editor");
  const notice = await screen.findByText("Your own submissions could not be loaded, so their counts are not shown.");
  expect(notice.closest('[role="alert"]')).not.toBeNull();
});

it("says the removed items are loading when the editor switches to them from a list with rows", async () => {
  mockUser = { id: 2, role: "editor" };
  loadMine.mockResolvedValue({ items: [], incomplete: false });
  loadQueue.mockResolvedValue({
    items: [{ id: 5, status: "pending", createdAt: "2026-01-02T00:00:00Z", updatedAt: "2026-01-02T00:00:00Z",
      submittedData: { town: "Benton", state: "Alabama", inscriptionTxt: "BENTON" } }],
    count: 1,
  });
  (getRecycleBinMarkings as jest.Mock).mockImplementation(neverSettles);
  (getRecycleBinCovers as jest.Mock).mockImplementation(neverSettles);
  const user = userEvent.setup();
  openDashboard("/dashboard?tab=editor");
  await waitFor(() => expect(screen.getByRole("checkbox", { name: /^Select Benton/i })).toBeTruthy());

  await user.click(document.getElementById("editor-history-status") as HTMLElement);
  await user.click(await screen.findByRole("option", { name: "Removed" }));

  await waitFor(() => expect(getRecycleBinMarkings).toHaveBeenCalled());
  expect(screen.queryByText("No removed markings found.")).toBeNull();
  expect(screen.queryByText("No removed covers found.")).toBeNull();
  expect(screen.getAllByText("Loading history...").length).toBeGreaterThan(0);
  // Nor the count of the list that was left.
  expect(screen.queryByText(/result in history/)).toBeNull();
});
