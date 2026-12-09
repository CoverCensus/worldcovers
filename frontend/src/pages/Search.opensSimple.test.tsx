/** @jest-environment jsdom */
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { getMarkingsPage } from "@/services/markings";
import { readCatalogQuery } from "@/lib/catalogCursor";
import Search from "./Search";

// Trello T143: the catalog opens with three filters, the rest sit under "More filters", and the
// order is chosen from a "Sort by" menu. Each test is one acceptance criterion.

jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => null }));
// Unmocked, this hook asks the real API which site it is on, and the open request keeps Jest alive.
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/hooks/useFilterOptions", () => ({ useFilterOptions: () => ({
  colorOptions: [], stateOptions: [{ value: "FL", label: "Florida" }], shapeOptions: [],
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
  id: 42, code: "ASCC6-FL-M42", type: "TOWNMARK", town: "Benton", state: "Florida", stateAbbrev: "FL",
  postOfficeName: "Benton", inscriptionTxt: "BENTON", shapeName: "Circle", colorName: "Black", images: [],
};
const fetchPage = getMarkingsPage as jest.Mock;
const DEFAULT_ORDERING = "primary_region_name,is_manuscript,post_office__name,earliest_seen,id";
const TOWN_Z_TO_A_ORDERING = "-post_office__name,primary_region_name,earliest_seen,id";

function CurrentLocation() {
  return <div data-testid="location">{useLocation().search}</div>;
}

function openSearch(query: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(<QueryClientProvider client={client}>
    <MemoryRouter initialEntries={[`/search${query}`]}>
      <Search /><CurrentLocation />
    </MemoryRouter>
  </QueryClientProvider>);
}

const lastCall = () => fetchPage.mock.calls[fetchPage.mock.calls.length - 1];
const address = () => screen.getByTestId("location").textContent;
const moreFilters = () => screen.getByRole("button", { name: /^More filters/ });
const sortMenu = () => screen.getByRole("combobox", { name: "Sort by" }) as HTMLSelectElement;
const chosenSort = () => sortMenu().selectedOptions[0].textContent;
const firstResult = () => screen.findByRole("link", { name: /Benton, FL/ });

beforeAll(() => {
  // The filters are a form, and Radix checkboxes inside a form measure themselves.
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.scrollTo = jest.fn();
});

beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
  fetchPage.mockResolvedValue({ results: [marking], count: 60, next: null, previous: null });
});

it("opens with the search box, State and Town; the other filters are out of the Tab order and the accessibility tree", async () => {
  const user = userEvent.setup();
  openSearch("");
  const result = await firstResult();

  expect(moreFilters().getAttribute("aria-expanded")).toBe("false");
  expect(moreFilters().textContent).toBe("More filters");
  const section = document.getElementById(moreFilters().getAttribute("aria-controls") ?? "");
  expect(section?.hidden).toBe(true);
  expect(section?.childElementCount).toBe(0);
  expect(screen.queryByRole("combobox", { name: "Filter by citation reference work" })).toBeNull();
  expect(screen.queryByRole("spinbutton", { name: "Begin Year" })).toBeNull();
  expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  // The arrows that only showed on hover are gone.
  expect(screen.queryByRole("button", { name: /^Sort by/ })).toBeNull();

  // Every Tab stop from the top of the page to the first result, in order. jsdom applies no
  // CSS, so the narrow layout's "Filters" and "Close" buttons are counted here too: a wide
  // window has the other 9 stops (it had 30 before this card).
  const stops: string[] = [];
  while (stops.length < 40) {
    await user.tab();
    const stop = document.activeElement as HTMLElement;
    if (stop === result) break;
    stops.push(stop.id || stop.getAttribute("aria-label") || stop.textContent || "");
  }
  expect(stops).toEqual([
    "Filters", "Clear filters", "Close", "keyword-search", "state", "town", "More filters",
    "catalog-sort", "Show results as list", "Show results as gallery", "Submit New Marking",
  ]);
});

it("opens and closes More filters from the keyboard, and says which it is", async () => {
  const user = userEvent.setup();
  openSearch("");
  await firstResult();

  moreFilters().focus();
  await user.keyboard("{Enter}");
  expect(moreFilters().getAttribute("aria-expanded")).toBe("true");
  const citation = screen.getByRole("combobox", { name: "Filter by citation reference work" });
  // The content follows its button, and focus stays on the button.
  expect(moreFilters().compareDocumentPosition(citation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(document.getElementById(moreFilters().getAttribute("aria-controls") ?? "")?.contains(citation)).toBe(true);
  expect(screen.getAllByRole("checkbox")).toHaveLength(3);
  expect(document.activeElement).toBe(moreFilters());

  await user.keyboard(" ");
  expect(moreFilters().getAttribute("aria-expanded")).toBe("false");
  expect(screen.queryByRole("combobox", { name: "Filter by citation reference work" })).toBeNull();
});

it("opens More filters by itself when the address sets a filter inside it, and counts the ones set", async () => {
  const user = userEvent.setup();
  // State is one of the three that are always visible, so it is not counted.
  openSearch("?state=FL&from=1850&covers=true");
  await firstResult();

  expect(moreFilters().getAttribute("aria-expanded")).toBe("true");
  expect(moreFilters().textContent).toBe("More filters (2 set)");
  expect((screen.getByRole("spinbutton", { name: "Begin Year" }) as HTMLInputElement).value).toBe("1850");
  expect(screen.getByRole("checkbox", { name: "Has Covers" }).getAttribute("aria-checked")).toBe("true");

  // It may be closed again: the count stays on the button and each filter keeps its chip.
  await user.click(moreFilters());
  expect(moreFilters().getAttribute("aria-expanded")).toBe("false");
  expect(moreFilters().textContent).toBe("More filters (2 set)");
  expect(screen.getByRole("button", { name: "Remove filter: Begin Year 1850" })).toBeTruthy();

  // Closed is only out of sight: a new search from a visible field still carries them.
  await user.type(screen.getByLabelText("Town"), "Benton{Enter}");
  await waitFor(() =>
    expect(lastCall()[2]).toMatchObject({ state: "FL", town: "Benton", beginYear: "1850", hasCovers: true }),
  );
  expect(moreFilters().getAttribute("aria-expanded")).toBe("false");

  // Taking a filter off does not open it again.
  await user.click(screen.getByRole("button", { name: "Remove filter: Has Covers" }));
  await waitFor(() => expect(moreFilters().textContent).toBe("More filters (1 set)"));
  expect(moreFilters().getAttribute("aria-expanded")).toBe("false");
});

it("states the default order, and a chosen order changes the request and the address and goes back to page 1", async () => {
  const user = userEvent.setup();
  openSearch("?state=FL&page=2");
  await firstResult();
  expect(chosenSort()).toBe("Default order (State, Town, earliest year)");
  expect(lastCall()[0]).toBe(2);
  expect(lastCall()[2]).toMatchObject({ ordering: DEFAULT_ORDERING });

  await user.selectOptions(sortMenu(), "Town Z to A");

  await waitFor(() => expect(lastCall()[2]).toMatchObject({ state: "FL", ordering: TOWN_Z_TO_A_ORDERING }));
  expect(lastCall()[0]).toBe(1);
  await waitFor(() => expect(address()).toBe("?state=FL&order=town_desc%2Cstate_asc%2Cearliest_asc"));
  expect(chosenSort()).toBe("Town Z to A");
  // Previous and Next on a Marking page replay the remembered query, so it has the order too.
  await waitFor(() => expect(readCatalogQuery()?.options.ordering).toBe(TOWN_Z_TO_A_ORDERING));

  // The default order is a choice in the menu, and is not written into the address.
  await user.selectOptions(sortMenu(), "Default order (State, Town, earliest year)");
  await waitFor(() => expect(address()).toBe("?state=FL"));
  expect(lastCall()[2]).toMatchObject({ ordering: DEFAULT_ORDERING });
});

it("shows an order from the address that the menu does not offer as it is, without rewriting it", async () => {
  openSearch("?order=town_desc");
  await firstResult();

  expect(chosenSort()).toBe("Custom order (Town Z to A)");
  expect(lastCall()[2]).toMatchObject({ ordering: "-post_office__name,id" });
  expect(address()).toBe("?order=town_desc");
});

it("falls back to the default order, and drops the parameter, when the address names no order it can read", async () => {
  openSearch("?state=FL&order=evil");
  await firstResult();

  expect(chosenSort()).toBe("Default order (State, Town, earliest year)");
  expect(lastCall()[2]).toMatchObject({ ordering: DEFAULT_ORDERING });
  await waitFor(() => expect(address()).toBe("?state=FL"));
});

it("does not announce the count again when only the order changes", async () => {
  let showSorted: (value: unknown) => void = () => undefined;
  const user = userEvent.setup();
  openSearch("?state=FL");
  const result = await firstResult();
  const status = screen.getByRole("status");
  await waitFor(() => expect(status.textContent).toBe("60 markings found."));
  let statusChanges = 0;
  const statusWatcher = new MutationObserver((records) => { statusChanges += records.length; });
  statusWatcher.observe(status, { childList: true, characterData: true, subtree: true });
  fetchPage.mockImplementationOnce(() => new Promise((resolve) => { showSorted = resolve; }));

  await user.selectOptions(sortMenu(), "Town Z to A");
  await waitFor(() => expect(lastCall()[2]).toMatchObject({ ordering: TOWN_Z_TO_A_ORDERING }));
  expect(result.closest("[aria-busy]")?.getAttribute("aria-busy")).toBe("true");
  await act(async () => {
    showSorted({ results: [marking], count: 60, next: null, previous: null });
  });
  await waitFor(() => expect(result.closest("[aria-busy]")?.getAttribute("aria-busy")).toBe("false"));

  // Neither emptied while the sorted list loaded nor filled again after it.
  statusChanges += statusWatcher.takeRecords().length;
  statusWatcher.disconnect();
  expect(statusChanges).toBe(0);
  expect(status.textContent).toBe("60 markings found.");
});

it("keeps More filters open while a year inside it shows an error, so the message is never hidden", async () => {
  const user = userEvent.setup();
  // Out of range: no chip and nothing counted, so the message is the only sign of it.
  openSearch("?from=2050");
  await firstResult();
  const beginYear = screen.getByRole("spinbutton", { name: "Begin Year" });
  expect(moreFilters().getAttribute("aria-expanded")).toBe("true");
  expect(moreFilters().textContent).toBe("More filters");
  expect(screen.getByText("Year must be between 1700 and 1900")).toBeTruthy();

  // Its button does not close it; the press goes to the field that needs correcting.
  await user.click(moreFilters());
  expect(moreFilters().getAttribute("aria-expanded")).toBe("true");
  expect(screen.getByText("Year must be between 1700 and 1900")).toBeTruthy();
  expect(document.activeElement).toBe(beginYear);

  // Corrected, it closes as usual.
  await user.clear(beginYear);
  await user.type(beginYear, "1850{Enter}");
  expect(screen.queryByText("Year must be between 1700 and 1900")).toBeNull();
  await user.click(moreFilters());
  expect(moreFilters().getAttribute("aria-expanded")).toBe("false");
  expect(moreFilters().textContent).toBe("More filters (1 set)");
});

it("keeps the order from the address when the filters are cleared", async () => {
  const user = userEvent.setup();
  openSearch("?state=FL&covers=true&order=town_desc,state_asc,earliest_asc&pageSize=50");
  await firstResult();
  expect(chosenSort()).toBe("Town Z to A");

  await user.click(screen.getByRole("button", { name: "Clear filters" }));

  await waitFor(() => expect(address()).toBe("?order=town_desc%2Cstate_asc%2Cearliest_asc&pageSize=50"), { timeout: 300 });
  expect(lastCall()[2]).toMatchObject({ state: undefined, hasCovers: false, ordering: TOWN_Z_TO_A_ORDERING });
  expect(chosenSort()).toBe("Town Z to A");
});
