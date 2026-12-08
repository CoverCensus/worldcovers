/** @jest-environment jsdom */
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getMarkingsPage } from "@/services/markings";
import { rememberCatalogRow } from "@/lib/catalogCursor";
import Search from "./Search";

// Trello T134: the catalog keeps the searcher's place. Each test is one acceptance criterion.

jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => null }));
// Unmocked, this hook asks the real API which site it is on, and the open request keeps Jest alive.
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock("@/hooks/useFilterOptions", () => ({ useFilterOptions: () => ({
  colorOptions: [], stateOptions: [{ value: "FL", label: "Florida" }], shapeOptions: [{ value: "7", label: "C - Circle" }],
  isLoading: false, error: null,
}) }));
jest.mock("@/hooks/useMarkingYearRange", () => ({
  useMarkingYearRange: () => ({ earliestYear: 1700, latestYear: 1900 }),
}));
jest.mock("@/services/referenceWorks", () => ({ getReferenceWorkOptions: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/markings", () => ({
  ...jest.requireActual("@/services/markings"),
  getMarkingsPage: jest.fn(),
}));

const marking = {
  id: 42,
  code: "ASCC6-FL-M42",
  type: "TOWNMARK",
  town: "Benton",
  state: "Florida",
  stateAbbrev: "FL",
  postOfficeName: "Benton",
  inscriptionTxt: "BENTON",
  shapeName: "Circle",
  colorName: "Black",
  images: [],
};
const rows = [marking, { ...marking, id: 43, code: "ASCC6-FL-M43", town: "Milton", postOfficeName: "Milton", inscriptionTxt: "MILTON" }];
const fetchPage = getMarkingsPage as jest.Mock;
const neverSettles = () => new Promise(() => undefined);

function CurrentLocation() {
  return <div data-testid="location">{useLocation().search}</div>;
}

function openSearch(query: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(<QueryClientProvider client={client}><TooltipProvider>
    <MemoryRouter initialEntries={[`/search${query}`]}>
      <Search /><CurrentLocation />
    </MemoryRouter>
  </TooltipProvider></QueryClientProvider>);
}

const searchBox = () => screen.getByRole("searchbox") as HTMLInputElement;
const lastCall = () => fetchPage.mock.calls[fetchPage.mock.calls.length - 1];

beforeAll(() => {
  // The filters are a form, and Radix checkboxes inside a form measure themselves.
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture = jest.fn().mockReturnValue(false);
  Element.prototype.setPointerCapture = jest.fn();
  Element.prototype.releasePointerCapture = jest.fn();
  window.scrollTo = jest.fn();
});

beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
  Element.prototype.scrollIntoView = jest.fn();
  fetchPage.mockResolvedValue({ results: rows, count: 2, next: null, previous: null });
});

it("keeps the search box enabled and focused while results load from an empty list", async () => {
  fetchPage.mockResolvedValueOnce({ results: [], count: 0, next: null, previous: null });
  fetchPage.mockImplementation(neverSettles);
  const user = userEvent.setup();
  openSearch("?q=MOX");
  await screen.findByText("No catalog records found.");

  await user.clear(searchBox());
  await user.type(searchBox(), "MOB");
  // Wait out the typing pause; the second fetch then starts and never settles.
  await waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(2), { timeout: 3000 });

  expect(searchBox().disabled).toBe(false);
  expect(document.activeElement).toBe(searchBox());
  await user.type(searchBox(), "ILE");
  expect(searchBox().value).toBe("MOBILE");
});

it("searches at once on Enter instead of waiting out the typing pause", async () => {
  const user = userEvent.setup();
  openSearch("?state=FL");
  await screen.findByText(/Milton, FL/);

  await user.type(searchBox(), "MOB{Enter}");

  // Well inside the 800 ms pause.
  await waitFor(() => expect(lastCall()[2]).toMatchObject({ search: "MOB", state: "FL" }), { timeout: 300 });
  expect(document.activeElement).toBe(searchBox());
});

it("announces the result count once the search settles", async () => {
  openSearch("?state=FL");
  const status = screen.getByRole("status");
  expect(status.textContent).toBe("");
  await waitFor(() => expect(status.textContent).toBe("2 markings found."));
});

it("marks the old rows busy during a page change, then moves focus to the results heading", async () => {
  let showPageTwo: (value: unknown) => void = () => undefined;
  fetchPage.mockResolvedValueOnce({ results: rows, count: 60, next: "next", previous: null });
  fetchPage.mockImplementationOnce(() => new Promise((resolve) => { showPageTwo = resolve; }));
  const user = userEvent.setup();
  openSearch("?state=FL");
  const firstRow = await screen.findByRole("link", { name: /Milton, FL/ });
  const status = screen.getByRole("status");
  await waitFor(() => expect(status.textContent).toBe("60 markings found."));
  let statusChanges = 0;
  const statusWatcher = new MutationObserver((records) => { statusChanges += records.length; });
  statusWatcher.observe(status, { childList: true, characterData: true, subtree: true });

  await user.click(screen.getByRole("button", { name: "Go to next page" }));
  await waitFor(() => expect(lastCall()[0]).toBe(2));
  expect(firstRow.closest("[aria-busy]")?.getAttribute("aria-busy")).toBe("true");

  await act(async () => {
    showPageTwo({ results: rows, count: 60, next: null, previous: "previous" });
  });
  const heading = screen.getByRole("heading", { name: /Showing 26-50 of 60 markings/ });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(firstRow.closest("[aria-busy]")?.getAttribute("aria-busy")).toBe("false");
  // The heading reads the new range; the count is not announced a second time.
  statusChanges += statusWatcher.takeRecords().length;
  statusWatcher.disconnect();
  expect(statusChanges).toBe(0);
  expect(status.textContent).toBe("60 markings found.");
});

it("leaves focus alone when the viewer has moved on before the new page arrives", async () => {
  let showPageTwo: (value: unknown) => void = () => undefined;
  fetchPage.mockResolvedValueOnce({ results: rows, count: 60, next: "next", previous: null });
  fetchPage.mockImplementationOnce(() => new Promise((resolve) => { showPageTwo = resolve; }));
  const user = userEvent.setup();
  openSearch("?state=FL");
  await screen.findByRole("link", { name: /Milton, FL/ });

  await user.click(screen.getByRole("button", { name: "Go to next page" }));
  await waitFor(() => expect(lastCall()[0]).toBe(2));
  await user.click(searchBox());
  await act(async () => {
    showPageTwo({ results: rows, count: 60, next: null, previous: "previous" });
  });

  await screen.findByRole("heading", { name: /Showing 26-50 of 60 markings/ });
  expect(document.activeElement).toBe(searchBox());
});

it("puts focus back on the row that was opened, and keeps gallery view, after Back", async () => {
  rememberCatalogRow("state=FL&view=gallery", 43);
  openSearch("?state=FL&view=gallery");
  const link = await screen.findByRole("link", { name: /Milton, FL/ });
  await waitFor(() => expect(document.activeElement).toBe(link));
  expect(screen.getByRole("button", { name: "Show results as gallery" }).getAttribute("aria-pressed")).toBe("true");
});

it("puts focus on the results heading after Back when the opened row is no longer listed", async () => {
  rememberCatalogRow("state=FL", 999);
  openSearch("?state=FL");
  await screen.findByRole("link", { name: /Milton, FL/ });
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: /Showing 1-2 of 2 markings/ })),
  );
});

it("writes the chosen view into the address", async () => {
  const user = userEvent.setup();
  openSearch("?state=FL");
  await screen.findByText(/Milton, FL/);
  await user.click(screen.getByRole("button", { name: "Show results as gallery" }));
  await waitFor(() => expect(screen.getByTestId("location").textContent).toBe("?state=FL&view=gallery"));
});

it("keeps the page size when the filters are cleared", async () => {
  const user = userEvent.setup();
  openSearch("?state=FL&town=Benton&pageSize=50");
  await screen.findByText(/Milton, FL/);

  await user.click(screen.getByRole("button", { name: "Clear filters" }));

  await waitFor(() => expect(screen.getByTestId("location").textContent).toBe("?pageSize=50"), { timeout: 300 });
  expect(lastCall()[1]).toBe(50);
  expect(lastCall()[2]).toMatchObject({ state: undefined, town: undefined });
});

it("shows each active filter as a button that removes it, and keeps focus in the chips", async () => {
  const user = userEvent.setup();
  openSearch("?state=FL&town=Benton");
  await screen.findByText(/Milton, FL/);
  const chips = within(screen.getByRole("list", { name: "Active filters" }));
  expect(chips.getByRole("button", { name: "Remove filter: State Florida" })).toBeTruthy();
  // Two filters, two items: "Clear all" sits beside the list, not in it.
  expect(chips.getAllByRole("listitem")).toHaveLength(2);
  expect(chips.queryByRole("button", { name: "Clear all" })).toBeNull();
  expect(screen.getByRole("button", { name: "Clear all" })).toBeTruthy();

  await user.click(chips.getByRole("button", { name: "Remove filter: State Florida" }));

  await waitFor(() => expect(lastCall()[2]).toMatchObject({ state: undefined, town: "Benton" }));
  expect(screen.queryByRole("button", { name: "Remove filter: State Florida" })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Remove filter: Town Benton" }));

  await user.click(screen.getByRole("button", { name: "Remove filter: Town Benton" }));
  // The typed filter is applied at once, the list of chips is gone, and focus is on the results.
  await waitFor(() => expect(lastCall()[2]).toMatchObject({ town: undefined }), { timeout: 300 });
  expect(screen.queryByRole("list", { name: "Active filters" })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: /markings/ }));
});

it("keeps focus on a chip when removing one filter puts another chip in its place", async () => {
  const user = userEvent.setup();
  // A circle shows one Diameter chip; without the shape it becomes Height and Width.
  openSearch("?shape=7&height=25&width=25");
  await screen.findByText(/Milton, FL/);
  expect(screen.getByRole("button", { name: "Remove filter: Diameter 25 mm" })).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Remove filter: Shape C - Circle" }));

  await waitFor(() => expect(lastCall()[2]).toMatchObject({ shapeId: undefined, height: "25", width: "25" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Remove filter: Height 25 mm" }));

  // The removal is spent: a later change to the chips does not pull focus out of the box being typed in.
  await user.type(screen.getByLabelText("Town"), "Benton{Enter}");
  await screen.findByRole("button", { name: "Remove filter: Town Benton" });
  expect(document.activeElement).toBe(screen.getByLabelText("Town"));
});

it("says whether the filter panel is open, and puts the panel right after its button", async () => {
  const user = userEvent.setup();
  openSearch("");
  const toggle = screen.getByRole("button", { name: "Filters" });
  const panel = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(panel).not.toBeNull();
  expect(toggle.compareDocumentPosition(panel as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  await user.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");

  await user.click(screen.getByRole("button", { name: "Close" }));
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(toggle);
});
