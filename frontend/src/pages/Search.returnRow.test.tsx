/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getMarkingsPage } from "@/services/markings";
import { noteLeavingMarking, readCatalogQuery, rememberCatalogRow, takeCatalogRow, takeLeftMarking } from "@/lib/catalogCursor";
import Search from "./Search";

jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => null }));
// Unmocked, this hook asks the real API which site it is on, and the open request keeps Jest alive.
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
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

/** Arrives at the catalog as a history pop does (the memory router's first entry is one). */
function openSearch(query: string, entries: string[] = [`/search${query}`]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><TooltipProvider>
    <MemoryRouter initialEntries={entries}>
      <Routes>
        <Route path="/" element={<Link to={`/search${query}`}>to the catalog</Link>} />
        <Route path="/search" element={<Search />} />
        <Route path="/record/:id" element={<div>record page</div>} />
      </Routes>
    </MemoryRouter>
  </TooltipProvider></QueryClientProvider>);
}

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
  takeLeftMarking();
  Element.prototype.scrollIntoView = jest.fn();
  (getMarkingsPage as jest.Mock).mockResolvedValue({ results: rows, count: 2, next: null, previous: null });
});

it("scrolls the row the viewer opened back into view, once", async () => {
  rememberCatalogRow("state=FL", 43);
  openSearch("?state=FL");
  await screen.findByText(/Milton, FL/);
  const scrolled = Element.prototype.scrollIntoView as jest.Mock;
  await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
  const target = scrolled.mock.contexts[0] as HTMLElement;
  expect(target.getAttribute("data-marking-id")).toBe("43");
  expect(scrolled).toHaveBeenCalledWith({ block: "center" });
  expect(takeCatalogRow("state=FL")).toBeNull();
});

it("opens the page of the Marking the viewer stepped to, when Back lands on another page of the list", async () => {
  // Trello T135: opened from page 1, walked with Next onto page 2, then Back to the page 1 address.
  (getMarkingsPage as jest.Mock).mockResolvedValue({ results: rows, count: 27, next: null, previous: null });
  rememberCatalogRow("state=FL&page=2", 43);
  noteLeavingMarking();
  openSearch("?state=FL");
  await screen.findByText(/Milton, FL/);
  expect(getMarkingsPage).toHaveBeenCalledWith(2, 25, expect.objectContaining({ state: "FL" }));
  expect(getMarkingsPage).not.toHaveBeenCalledWith(1, 25, expect.anything());
  const scrolled = Element.prototype.scrollIntoView as jest.Mock;
  await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
  expect((scrolled.mock.contexts[0] as HTMLElement).getAttribute("data-marking-id")).toBe("43");
});

it("opens the page in the address on a full page load, whatever row is remembered", async () => {
  // A reload, a bookmark or a typed address is a history pop too, but no Marking was just left.
  (getMarkingsPage as jest.Mock).mockResolvedValue({ results: rows, count: 27, next: null, previous: null });
  rememberCatalogRow("state=FL&page=2", 43);
  openSearch("?state=FL");
  await screen.findByText(/Milton, FL/);
  expect(getMarkingsPage).toHaveBeenCalledWith(1, 25, expect.objectContaining({ state: "FL" }));
  expect(getMarkingsPage).not.toHaveBeenCalledWith(2, 25, expect.anything());
});

it("opens the page in the address when the catalog is reached by a link from a Marking", async () => {
  (getMarkingsPage as jest.Mock).mockResolvedValue({ results: rows, count: 27, next: null, previous: null });
  rememberCatalogRow("state=FL&page=2", 43);
  noteLeavingMarking();
  openSearch("?state=FL", ["/"]);
  fireEvent.click(screen.getByText("to the catalog"));
  await screen.findByText(/Milton, FL/);
  expect(getMarkingsPage).toHaveBeenCalledWith(1, 25, expect.objectContaining({ state: "FL" }));
  expect(getMarkingsPage).not.toHaveBeenCalledWith(2, 25, expect.anything());
});

it("leaves a row remembered for another view alone", async () => {
  rememberCatalogRow("state=VA", 43);
  openSearch("?state=FL");
  await screen.findByText(/Milton, FL/);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
});

it("remembers the list query it ran and the row that was opened", async () => {
  openSearch("?state=FL");
  await screen.findByText(/Milton, FL/);
  await waitFor(() => expect(readCatalogQuery()).toMatchObject({ search: "state=FL", page: 1, pageSize: 25 }));
  expect(readCatalogQuery()?.options).toMatchObject({ state: "FL", ordering: expect.stringMatching(/,id$/) });

  fireEvent.click(screen.getByText(/Milton, FL/));
  await screen.findByText("record page");
  expect(takeCatalogRow("state=FL")).toBe(43);
});

it("makes each result's title a real link to its record (keyboard reachable)", async () => {
  openSearch("?state=FL");
  const link = await screen.findByRole("link", { name: /Milton, FL/ });
  expect(link.getAttribute("href")).toBe("/record/43");
});
