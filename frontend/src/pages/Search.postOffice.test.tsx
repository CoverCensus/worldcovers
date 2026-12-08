/** @jest-environment jsdom */
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { getMarkingsPage } from "@/services/markings";
import { getPostOfficeLabel } from "@/services/postOffices";
import Search from "./Search";

// Trello T138: the catalog reads one exact post office from the address, so the
// link on a post office page lists that office's Markings and no other.

jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => null }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
// Unmocked, the hook makes a real GET /site/ that outlives the test run.
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/hooks/useFilterOptions", () => ({ useFilterOptions: () => ({
  colorOptions: [], stateOptions: [{ value: "VA", label: "Virginia" }], shapeOptions: [],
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
jest.mock("@/services/postOffices", () => ({
  ...jest.requireActual("@/services/postOffices"),
  getPostOfficeLabel: jest.fn(),
}));

const fetchPage = getMarkingsPage as jest.Mock;
const fetchLabel = getPostOfficeLabel as jest.Mock;
const lastOptions = () => fetchPage.mock.calls[fetchPage.mock.calls.length - 1][2];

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
  Element.prototype.scrollIntoView = jest.fn();
  fetchPage.mockResolvedValue({ results: [], count: 0, next: null, previous: null });
  fetchLabel.mockResolvedValue({ name: "Richmond", region: "Virginia" });
});

it("sends the post office in the address to the list request and keeps it in the address", async () => {
  openSearch("?post_office=7");

  await waitFor(() => expect(fetchPage).toHaveBeenCalled());
  expect(lastOptions()).toMatchObject({ postOfficeId: 7 });
  expect(lastOptions().town).toBeUndefined();
  await screen.findByRole("button", { name: "Remove filter: Post office Richmond, Virginia" });
  expect(screen.getByTestId("location").textContent).toContain("post_office=7");
});

it("drops the post office from the request and the address when its chip is removed", async () => {
  const user = userEvent.setup();
  openSearch("?post_office=7&page=2");

  await user.click(await screen.findByRole("button", { name: "Remove filter: Post office Richmond, Virginia" }));

  await waitFor(() => expect(lastOptions().postOfficeId).toBeUndefined());
  expect(fetchPage.mock.calls[fetchPage.mock.calls.length - 1][0]).toBe(1);
  await waitFor(() => expect(screen.getByTestId("location").textContent).not.toContain("post_office"));
  expect(screen.queryByRole("button", { name: /Remove filter: Post office/ })).toBeNull();
});

it("keeps the chip removable, without showing the bare id, when the office does not exist", async () => {
  fetchLabel.mockResolvedValue(null);
  openSearch("?post_office=999999");

  await screen.findByRole("button", { name: "Remove filter: Post office not found" });
  expect(screen.getByRole("list", { name: "Active filters" }).textContent).not.toContain("999999");
  expect(screen.getByText("No catalog records found.")).toBeTruthy();
});

it.each(["abc", "7abc", "-7", "0", "7.5", "12345678901"])("ignores a post office value that is not a whole number (%s)", async (value) => {
  openSearch(`?post_office=${value}`);

  await waitFor(() => expect(fetchPage).toHaveBeenCalled());
  expect(lastOptions().postOfficeId).toBeUndefined();
  expect(fetchLabel).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.getByTestId("location").textContent).not.toContain("post_office"));
});
