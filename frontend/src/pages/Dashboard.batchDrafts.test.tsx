/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import Dashboard from "./Dashboard";
import {
  listMySubmissions,
  listSubmissions,
  type Submission,
} from "@/services/submissions";
import {
  deleteSubmissionBatch,
  listSubmissionBatches,
  type SubmissionBatchSummary,
} from "@/services/submissionBatches";

const mockUser: {
  id: number;
  role: string;
  is_superuser?: boolean;
  assigned_collections?: Array<{ id: number; name: string }>;
} = {
  id: 1,
  role: "contributor",
  is_superuser: false,
  assigned_collections: [],
};

const mockToast = jest.fn();

jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/components/BulkReviewBar", () => ({ BulkReviewBar: () => null }));
jest.mock("@/components/PendingLoginRequestsCard", () => ({
  PendingLoginRequestsCard: () => null,
}));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => mockUser }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }) }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/hooks/useFilterOptions", () => ({
  useFilterOptions: () => ({
    colorOptions: [],
    shapeOptions: [],
    stateOptions: [],
    isLoading: false,
    error: null,
    refetch: jest.fn(),
  }),
}));
jest.mock("@/services/submissions", () => ({
  archiveSubmission: jest.fn(),
  listMySubmissions: jest.fn(),
  listSubmissions: jest.fn(),
  restoreSubmission: jest.fn(),
}));
jest.mock("@/services/submissionBatches", () => ({
  deleteSubmissionBatch: jest.fn(),
  listSubmissionBatches: jest.fn(),
}));
jest.mock("@/services/markings", () => ({
  normalizeImageUrl: (value: string | null | undefined) => value || null,
  getRecycleBinMarkings: jest.fn().mockResolvedValue({ results: [], count: 0 }),
  restoreMarking: jest.fn(),
}));
jest.mock("@/services/covers", () => ({
  getRecycleBinCovers: jest.fn().mockResolvedValue({ results: [], count: 0 }),
}));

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
  mockUser.id = 1;
  mockUser.role = "contributor";
  mockUser.is_superuser = false;
  mockUser.assigned_collections = [];
  (listMySubmissions as jest.Mock).mockResolvedValue({ items: [], incomplete: false });
  (listSubmissionBatches as jest.Mock).mockResolvedValue([]);
  (listSubmissions as jest.Mock).mockResolvedValue({ items: [], count: 0 });
  (deleteSubmissionBatch as jest.Mock).mockResolvedValue(undefined);
});

function makeSubmission(overrides: Partial<Submission> = {}): Submission {
  return {
    id: 10,
    batchId: null,
    batchItemCount: null,
    batchLinks: [],
    collectionId: 1,
    contributorId: 1,
    status: "pending",
    contributorUsername: "alice",
    reviewNotes: null,
    createdAt: "2026-10-02T10:00:00Z",
    updatedAt: "2026-10-02T10:00:00Z",
    submittedData: {
      submission_kind: "marking",
      type: "TOWNMARK",
      state: "VA",
      town: "Richmond",
      inscription_txt: "RICHMOND VA",
    },
    townDisplay: "Richmond",
    stateDisplay: "VA",
    typeDisplay: "TOWNMARK",
    shapeDisplay: "Circle",
    colorDisplay: "Red",
    markingId: null,
    coverId: null,
    sourceMarkingImage: null,
    editBaseline: null,
    countyIntent: null,
    ...overrides,
  };
}

function makeDraftBatch(overrides: Partial<SubmissionBatchSummary> = {}): SubmissionBatchSummary {
  return {
    id: 7,
    contributorId: 1,
    contributorUsername: "alice",
    status: "draft",
    notes: "Virginia townmarks",
    coverCount: 2,
    markingCount: 1,
    linkCount: 2,
    createdAt: "2026-10-01T10:00:00Z",
    updatedAt: "2026-10-02T10:00:00Z",
    ...overrides,
  };
}

function ContributeProbe() {
  const loc = useLocation();
  return <div data-testid="contribute-route">{`${loc.pathname}${loc.search}`}</div>;
}

function renderDashboard(initialUrl = "/dashboard") {
  return render(
    <MemoryRouter initialEntries={[initialUrl]}>
      <Routes>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/contribute" element={<ContributeProbe />} />
        <Route path="/submission/:id" element={<div>Submission detail</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("Dashboard batch drafts and Editor batch filter", () => {
  it("renders Draft Batch cards, navigates to /contribute?batch=N on Continue, and removes via confirmation Dialog", async () => {
    (listSubmissionBatches as jest.Mock).mockResolvedValue([
      makeDraftBatch({ id: 7, coverCount: 2, markingCount: 1, linkCount: 2 }),
      makeDraftBatch({ id: 8, coverCount: 1, markingCount: 0, linkCount: 1, notes: "" }),
    ]);

    renderDashboard("/dashboard");

    expect(await screen.findByText("Draft Batch #7")).toBeTruthy();
    expect(screen.getByText("2 Covers, 1 Marking, 2 links")).toBeTruthy();
    expect(screen.getByText("Virginia townmarks")).toBeTruthy();
    expect(screen.getByText("Draft Batch #8")).toBeTruthy();
    expect(screen.getByText("1 Cover, 0 Markings, 1 link")).toBeTruthy();

    // Cancel in confirmation dialog leaves batch untouched.
    const draftSection = screen.getByRole("region", { name: "Draft Batches" });
    const removeButtons = within(draftSection).getAllByRole("button", { name: "Remove" });
    fireEvent.click(removeButtons[0]);

    const cancelDialog = await screen.findByRole("dialog");
    expect(within(cancelDialog).getByText("Remove draft batch?")).toBeTruthy();
    expect(
      within(cancelDialog).getByText(/This removes Draft Batch #7 and its unsent draft entries/),
    ).toBeTruthy();
    fireEvent.click(within(cancelDialog).getByRole("button", { name: "Cancel" }));
    expect(deleteSubmissionBatch).not.toHaveBeenCalled();

    // Confirming Remove calls deleteSubmissionBatch and removes the card.
    fireEvent.click(removeButtons[0]);
    const confirmDialog = await screen.findByRole("dialog");
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(deleteSubmissionBatch).toHaveBeenCalledWith(7));
    await waitFor(() => expect(screen.queryByText("Draft Batch #7")).toBeNull());

    // Continue navigates to /contribute?batch=8.
    const continueBtn = within(draftSection).getByRole("button", { name: "Continue" });
    fireEvent.click(continueBtn);
    const probe = await screen.findByTestId("contribute-route");
    expect(probe.textContent).toBe("/contribute?batch=8");
  });

  it("shows Batch #N badge on submitted batch children and includes draft batches in the Drafts count tile", async () => {
    (listSubmissionBatches as jest.Mock).mockResolvedValue([
      makeDraftBatch({ id: 7 }),
      makeDraftBatch({ id: 8 }),
    ]);
    (listMySubmissions as jest.Mock).mockResolvedValue({
      items: [
        makeSubmission({
          id: 101,
          status: "pending",
          batchId: 19,
          batchItemCount: 3,
          townDisplay: "Norfolk",
        }),
        makeSubmission({
          id: 102,
          status: "draft",
          batchId: null,
          townDisplay: "Alexandria",
        }),
      ],
      incomplete: false,
    });

    renderDashboard("/dashboard");

    // 2 draft batches + 1 standalone draft submission = 3 drafts.
    expect(await screen.findByRole("link", { name: "3 drafts" })).toBeTruthy();
    expect(screen.getByText("Batch #19 (3)")).toBeTruthy();
    expect(listMySubmissions).toHaveBeenCalledWith({ excludeBatchDrafts: true });
    expect(listSubmissionBatches).toHaveBeenCalledWith({ status: "draft" });
  });

  it("renders clickable Batch #N pill in Editor Review Queue, filters to batch N, and clears filter", async () => {
    mockUser.role = "editor";
    mockUser.assigned_collections = [{ id: 1, name: "Virginia" }];

    const batchChild = makeSubmission({
      id: 201,
      status: "pending",
      batchId: 14,
      batchItemCount: 2,
      townDisplay: "Petersburg",
      stateDisplay: "VA",
    });

    (listSubmissions as jest.Mock).mockImplementation((params) => {
      if (params?.pageSize === 1) {
        return Promise.resolve({ items: [], count: 1 });
      }
      return Promise.resolve({ items: [batchChild], count: 1 });
    });

    renderDashboard("/dashboard?tab=editor");

    const batchPill = await screen.findByRole("button", {
      name: "Filter queue to Batch #14",
    });
    expect(batchPill.textContent).toContain("Batch #14 (2)");

    fireEvent.click(batchPill);

    await waitFor(() => {
      expect(listSubmissions).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "editor", batch: 14 }),
      );
    });
    expect(await screen.findByText("Filtered to Batch #14")).toBeTruthy();

    const clearBtn = screen.getByRole("button", { name: "Clear batch filter" });
    fireEvent.click(clearBtn);

    await waitFor(() => {
      expect(screen.queryByText("Filtered to Batch #14")).toBeNull();
    });
    await waitFor(() => {
      const editorCalls = (listSubmissions as jest.Mock).mock.calls
        .map((c) => c[0])
        .filter((p) => p?.mode === "editor" && p?.pageSize !== 1);
      const lastCall = editorCalls[editorCalls.length - 1];
      expect(lastCall.batch).toBeUndefined();
    });
  });

  it("initializes Editor Review Queue filtered to batch 12 from /dashboard?tab=editor&batch=12", async () => {
    mockUser.role = "editor";
    mockUser.assigned_collections = [{ id: 1, name: "Virginia" }];

    (listSubmissions as jest.Mock).mockResolvedValue({ items: [], count: 0 });

    renderDashboard("/dashboard?tab=editor&batch=12");

    await waitFor(() => {
      expect(listSubmissions).toHaveBeenCalledWith(
        expect.objectContaining({ mode: "editor", batch: 12 }),
      );
    });
    expect(await screen.findByText("Filtered to Batch #12")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear batch filter" })).toBeTruthy();
  });
});
