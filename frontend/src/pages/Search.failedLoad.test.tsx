/** @jest-environment jsdom */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getMarkingsPage } from "@/services/markings";
import Search from "./Search";

// Trello T136: a search that failed is not a search that found nothing.

jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => null }));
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

beforeAll(() => {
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
  Element.prototype.scrollIntoView = jest.fn();
});

it("says the catalog could not be loaded, keeps the page asked for, and loads it on Try again", async () => {
  fetchPage.mockRejectedValueOnce(new Error("Network Error"));
  openSearch("?state=FL&page=3");

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Could not load the catalog.");
  expect(screen.queryByText("No catalog records found.")).toBeNull();
  expect(screen.getByRole("heading", { name: "Markings could not be loaded" })).toBeTruthy();
  // The viewer's place is kept for the retry: no reset to page 1.
  expect(screen.getByTestId("location").textContent).toContain("page=3");

  fetchPage.mockResolvedValue({ results: [marking], count: 51, count_capped: false });
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));

  await waitFor(() => expect(document.querySelector('[data-marking-id="42"]')).not.toBeNull());
  expect(screen.queryByRole("alert")).toBeNull();
  expect(fetchPage.mock.calls[fetchPage.mock.calls.length - 1][0]).toBe(3);
});

it("still says none were found when the search really found none", async () => {
  fetchPage.mockResolvedValue({ results: [], count: 0, count_capped: false });
  openSearch("?state=FL");
  expect(await screen.findByText("No catalog records found.")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});
