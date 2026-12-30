/** @jest-environment jsdom */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getMarkingsPage } from "@/services/markings";
import Search from "./Search";

// The browser's Back steps through the pages of one search; a new filter, order or search text
// still costs one Back step in all.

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
const fetchPage = getMarkingsPage as jest.Mock;
const lastCall = () => fetchPage.mock.calls[fetchPage.mock.calls.length - 1];

// Stands in for the browser's own Back and Forward buttons.
function BrowserButtons() {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <div>
      <button type="button" onClick={() => navigate(-1)}>Browser back</button>
      <button type="button" onClick={() => navigate(1)}>Browser forward</button>
      <div data-testid="address">{location.pathname + location.search}</div>
    </div>
  );
}

/** Opens the catalog as someone who came to it from the home page. */
function openCatalogFromHome(query: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  render(<QueryClientProvider client={client}><TooltipProvider>
    <MemoryRouter initialEntries={["/", `/search${query}`]} initialIndex={1}>
      <Routes>
        <Route path="/search" element={<Search />} />
        <Route path="*" element={<p>Home page</p>} />
      </Routes>
      <BrowserButtons />
    </MemoryRouter>
  </TooltipProvider></QueryClientProvider>);
}

const address = () => screen.getByTestId("address").textContent;
const browserBack = () => screen.getByRole("button", { name: "Browser back" });

beforeAll(() => {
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
  fetchPage.mockResolvedValue({ results: rows, count: 60, next: null, previous: null });
});

it("goes back from page 2 to page 1 of the same search, and forward again", async () => {
  const user = userEvent.setup();
  openCatalogFromHome("?state=FL");
  await screen.findByRole("heading", { name: /Showing 1-25 of 60 markings/ });

  await user.click(screen.getByRole("button", { name: "Go to next page" }));
  await screen.findByRole("heading", { name: /Showing 26-50 of 60 markings/ });
  expect(address()).toBe("/search?state=FL&page=2");

  await user.click(browserBack());
  await screen.findByRole("heading", { name: /Showing 1-25 of 60 markings/ });
  expect(address()).toBe("/search?state=FL");
  expect(lastCall()[0]).toBe(1);
  expect(lastCall()[2]).toMatchObject({ state: "FL" });

  await user.click(screen.getByRole("button", { name: "Browser forward" }));
  await screen.findByRole("heading", { name: /Showing 26-50 of 60 markings/ });
  expect(address()).toBe("/search?state=FL&page=2");

  // Two steps back from page 2: page 1, then out of the catalog.
  await user.click(browserBack());
  await screen.findByRole("heading", { name: /Showing 1-25 of 60 markings/ });
  await user.click(browserBack());
  await screen.findByText("Home page");
  expect(address()).toBe("/");
});

it("still takes one Back step to leave after a filter or view change", async () => {
  const user = userEvent.setup();
  openCatalogFromHome("?state=FL&town=Benton");
  await screen.findByRole("heading", { name: /Showing 1-25 of 60 markings/ });

  await user.click(screen.getByRole("button", { name: "Show results as gallery" }));
  await waitFor(() => expect(address()).toBe("/search?state=FL&town=Benton&view=gallery"));
  await user.click(screen.getByRole("button", { name: "Remove filter: Town Benton" }));
  await waitFor(() => expect(address()).toBe("/search?state=FL&view=gallery"), { timeout: 300 });

  await user.click(browserBack());
  await screen.findByText("Home page");
});

it("shows the search the address names when Back crosses a filter change", async () => {
  const user = userEvent.setup();
  openCatalogFromHome("?state=FL&town=Benton");
  await screen.findByRole("heading", { name: /Showing 1-25 of 60 markings/ });

  // Page 2 is a new step; dropping the Town filter there replaces that step with the wider search.
  await user.click(screen.getByRole("button", { name: "Go to next page" }));
  await screen.findByRole("heading", { name: /Showing 26-50 of 60 markings/ });
  await user.click(screen.getByRole("button", { name: "Remove filter: Town Benton" }));
  await waitFor(() => expect(address()).toBe("/search?state=FL"), { timeout: 300 });

  await user.click(browserBack());

  await screen.findByRole("button", { name: "Remove filter: Town Benton" });
  expect(address()).toBe("/search?state=FL&town=Benton");
  await waitFor(() => expect(lastCall()[2]).toMatchObject({ state: "FL", town: "Benton" }));
  expect(lastCall()[0]).toBe(1);
});
