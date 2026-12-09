/** @jest-environment jsdom */
/**
 * Trello T136: "Associated Covers (0) - No covers linked" must not show while
 * the covers are still loading, or after their load failed.
 */
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { fetchMarkingById, loadAssociatedCoversForMarking } from "@/services/markings";
import EntryDetail from "./EntryDetail";

jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/components/AdminEditLink", () => ({ AdminEditLink: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => null }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/components/ui/carousel", () => ({
  Carousel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CarouselContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CarouselItem: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CarouselPrevious: () => null,
  CarouselNext: () => null,
}));
jest.mock("@/services/postmasters", () => ({ getTenuresForPostOffice: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/markings", () => ({
  ...jest.requireActual("@/services/markings"),
  fetchMarkingById: jest.fn(),
  getMarkingsPage: jest.fn().mockResolvedValue({ results: [], count: 0, next: null, previous: null }),
  getMarkingChangelog: jest.fn().mockResolvedValue(null),
  getCoverSubmissionDraftsForMarking: jest.fn().mockResolvedValue([]),
  loadAssociatedCoversForMarking: jest.fn(),
}));

const { mapApiMarkingToRecord } = jest.requireActual("@/services/markings");
const loadCovers = loadAssociatedCoversForMarking as jest.Mock;

function openMarking() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}><TooltipProvider>
      <MemoryRouter initialEntries={["/record/11"]}>
        <Routes>
          <Route path="/record/:id" element={<EntryDetail />} />
        </Routes>
      </MemoryRouter>
    </TooltipProvider></QueryClientProvider>,
  );
}

const coversHeading = () => screen.findByRole("heading", { name: /^Associated Covers/ });

beforeEach(() => {
  sessionStorage.clear();
  jest.clearAllMocks();
  (fetchMarkingById as jest.Mock).mockResolvedValue(
    mapApiMarkingToRecord({ id: 11, type: "TOWNMARK", town: "BENTON", state: "Alabama", inscription_txt: "BENTON", images: [] }),
  );
});

it("shows no count and no 'none' while the covers are loading", async () => {
  loadCovers.mockImplementation(() => new Promise(() => undefined));
  openMarking();

  expect((await coversHeading()).textContent).toBe("Associated Covers");
  expect(screen.getByText("Loading covers...")).toBeTruthy();
  expect(screen.queryByText("No covers linked to this marking yet.")).toBeNull();
});

it("says the covers could not be loaded, with no count, and loads them on Try again", async () => {
  loadCovers.mockResolvedValueOnce({ covers: [], error: "Could not load covers." });
  openMarking();

  const heading = await coversHeading();
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Could not load the covers linked to this marking.");
  expect(heading.textContent).toBe("Associated Covers");
  expect(screen.queryByText("No covers linked to this marking yet.")).toBeNull();

  loadCovers.mockResolvedValue({ covers: [], error: null });
  await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));

  await waitFor(() => expect(screen.getByText("No covers linked to this marking yet.")).toBeTruthy());
  expect(heading.textContent).toBe("Associated Covers (0)");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(loadCovers).toHaveBeenCalledTimes(2);
  // Focus was on Try again; it goes to the card's heading, not to the top of the page.
  expect(document.activeElement).toBe(heading);
});
