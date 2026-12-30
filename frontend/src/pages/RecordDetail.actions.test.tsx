/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";

import RecordDetail from "./RecordDetail";
import { useAuth } from "@/hooks/useAuth";
import {
  fetchMarkingById,
  updateMarkingReviewed,
  type MarkingRecord,
} from "@/services/markings";

jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/hooks/useAuth", () => ({ useAuth: jest.fn() }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/hooks/useCatalogNeighbours", () => ({ useCatalogNeighbours: () => null }));
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/components/AdminEditLink", () => ({ AdminEditLink: () => null }));
jest.mock("@/components/MarkingFieldsDisplay", () => ({ MarkingFieldsDisplay: () => null }));
jest.mock("@/components/PostmastersCard", () => ({ PostmastersCard: () => null }));
jest.mock("@/components/VphcProvenanceCard", () => ({ VphcProvenanceCard: () => null }));
jest.mock("@/components/CropImageDialog", () => ({ CropImageDialog: () => null }));
jest.mock("@/components/RotateImageDialog", () => ({ RotateImageDialog: () => null }));
jest.mock("@/components/ImageCaptionDialog", () => ({ ImageCaptionDialog: () => null }));
jest.mock("@/components/entry-detail/EntryCitationsCard", () => ({ EntryCitationsCard: () => null }));
jest.mock("@/components/entry-detail/EntryRecordHistoryCard", () => ({ EntryRecordHistoryCard: () => null }));
jest.mock("@/components/entry-detail/RestoreVersionDialog", () => ({ RestoreVersionDialog: () => null }));
jest.mock("@/components/entry-detail/CatalogNeighbourNav", () => ({ CatalogNeighbourNav: () => null }));
jest.mock("@/components/entry-detail/ThumbnailImageActions", () => ({ ThumbnailImageActions: () => null }));
jest.mock("@/components/entry-detail/CoverFromImagePrompt", () => ({ CoverFromImagePrompt: () => null }));
jest.mock("@/components/ui/carousel", () => ({
  Carousel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CarouselContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CarouselItem: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CarouselNext: () => null,
  CarouselPrevious: () => null,
}));
jest.mock("@/services/postmasters", () => ({
  getTenuresForPostOffice: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/markings", () => ({
  ...jest.requireActual("@/services/markings"),
  fetchMarkingById: jest.fn(),
  getMarkingChangelog: jest.fn().mockResolvedValue({ id: 7, events: [], versions: [] }),
  getCoverSubmissionDraftsForMarking: jest.fn().mockResolvedValue([]),
  loadAssociatedCoversForMarking: jest.fn().mockResolvedValue({ covers: [], error: null }),
  updateMarkingReviewed: jest.fn().mockResolvedValue(true),
}));

function LocationEcho() {
  const location = useLocation();
  return <div data-testid="location-echo">{location.pathname + location.search}</div>;
}

function makeMarking(overrides: Partial<MarkingRecord> = {}): MarkingRecord {
  return {
    id: 7,
    code: "ASCC6-FL-M1001",
    type: "TOWNMARK",
    isManuscript: false,
    state: "Florida",
    stateAbbrev: "FL",
    stateFullName: "Florida",
    regions: [],
    crossListedPreStatehood: false,
    county: "",
    town: "Pensacola",
    postOfficeId: null,
    inscriptionTxt: "PENSACOLA",
    earliestSeen: "1772-07-01",
    earliestSeenGranularity: "DAY",
    earliestSeenCoverId: null,
    latestSeen: "1772-07-01",
    latestSeenGranularity: "DAY",
    latestSeenCoverId: null,
    datesSeen: [],
    shapeName: "SL - Straight Line",
    rateVal: null,
    dateFmt: "",
    impression: "",
    isIrreg: false,
    colorName: "Brown",
    colorHex: "#654321",
    letteringName: "",
    width: "56",
    height: "6",
    sizeDisplay: "56x6",
    desc: "",
    catalogTxt: "",
    submitterName: "",
    commentForEditor: "",
    editorFeedback: "",
    vphcProvenance: null,
    isReviewed: false,
    isRemoved: false,
    canRemove: false,
    images: [],
    mainImage: null,
    secondImage: null,
    citations: [],
    ...overrides,
  } as MarkingRecord;
}

function openMarking() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MemoryRouter initialEntries={["/record/7"]}>
          <Routes>
            <Route path="/record/:id" element={<RecordDetail />} />
            <Route path="/record/:id/cover/new" element={<LocationEcho />} />
            <Route path="/edit/:id" element={<LocationEcho />} />
            <Route path="/contribute" element={<LocationEcho />} />
            <Route path="/auth" element={<LocationEcho />} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe("RecordDetail top action bar", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (fetchMarkingById as jest.Mock).mockResolvedValue(makeMarking());
    (updateMarkingReviewed as jest.Mock).mockResolvedValue(true);
  });

  it("shows Submit New Cover, Submit Edit, and Create Similar in order in the top bar for a Contributor without the review control", async () => {
    (useAuth as jest.Mock).mockReturnValue({
      id: 12,
      username: "contributor-1",
      role: "contributor",
    });

    openMarking();

    const bar = await screen.findByTestId("marking-action-bar");
    const buttons = within(bar).getAllByRole("button");
    expect(buttons.map((btn) => btn.textContent?.trim())).toEqual([
      "Submit New Cover",
      "Submit Edit to This Marking",
      "Create Similar Marking",
    ]);
    // Actions moved up into the bar should not be duplicated elsewhere on the page.
    expect(screen.getAllByRole("button", { name: "Submit New Cover" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Submit Edit to This Marking" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Create Similar Marking" })).toHaveLength(1);
    expect(screen.queryByTestId("marking-review-control")).toBeNull();
  });

  it("shows the action buttons on the left and the review control on the right for an Editor", async () => {
    (useAuth as jest.Mock).mockReturnValue({
      id: 1,
      username: "editor-1",
      role: "editor",
    });

    openMarking();

    const bar = await screen.findByTestId("marking-action-bar");
    const reviewControl = within(bar).getByTestId("marking-review-control");
    expect(within(reviewControl).getByText("Marking listing not confirmed")).toBeTruthy();

    fireEvent.click(within(reviewControl).getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(updateMarkingReviewed).toHaveBeenCalledWith(7, true);
    });
    expect(await within(reviewControl).findByText("Marking confirmed")).toBeTruthy();
    expect(within(reviewControl).getByRole("button", { name: "Undo confirmation" })).toBeTruthy();
  });

  it("routes each action button to its submission flow", async () => {
    (useAuth as jest.Mock).mockReturnValue({
      id: 12,
      username: "contributor-1",
      role: "contributor",
    });

    const first = openMarking();
    fireEvent.click(await screen.findByRole("button", { name: "Submit New Cover" }));
    await waitFor(() => {
      expect(screen.getByTestId("location-echo").textContent).toBe("/record/7/cover/new");
    });
    first.unmount();

    const second = openMarking();
    fireEvent.click(await screen.findByRole("button", { name: "Submit Edit to This Marking" }));
    await waitFor(() => {
      expect(screen.getByTestId("location-echo").textContent).toBe("/edit/7?mode=suggestion");
    });
    second.unmount();

    openMarking();
    fireEvent.click(await screen.findByRole("button", { name: "Create Similar Marking" }));
    await waitFor(() => {
      expect(screen.getByTestId("location-echo").textContent).toBe("/contribute?copy=7");
    });
  });

  it("sends Guests clicking Submit New Cover to /auth", async () => {
    (useAuth as jest.Mock).mockReturnValue(null);

    openMarking();
    fireEvent.click(await screen.findByRole("button", { name: "Submit New Cover" }));

    await waitFor(() => {
      expect(screen.getByTestId("location-echo").textContent).toBe("/auth");
    });
  });

  it("hides the action bar and review control on a removed Marking", async () => {
    (useAuth as jest.Mock).mockReturnValue({
      id: 1,
      username: "editor-1",
      role: "editor",
    });
    (fetchMarkingById as jest.Mock).mockResolvedValue(makeMarking({ isRemoved: true }));

    openMarking();

    expect(await screen.findByText("This entry has been marked for removal.")).toBeTruthy();
    expect(screen.queryByTestId("marking-action-bar")).toBeNull();
    expect(screen.queryByTestId("marking-review-control")).toBeNull();
  });
});
