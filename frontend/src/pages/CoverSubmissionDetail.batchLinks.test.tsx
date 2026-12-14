/** @jest-environment jsdom */
import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuth } from "@/hooks/useAuth";
import { getSubmissionBatch } from "@/services/submissionBatches";
import {
  decideSubmission,
  getDirectCatalogCodeSuggestion,
  getSubmission,
  mapApiItemToSubmission,
} from "@/services/submissions";
import CoverSubmissionDetail from "./CoverSubmissionDetail";

const mockToast = jest.fn();

jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/hooks/useAuth", () => ({ useAuth: jest.fn() }));
jest.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));
jest.mock("@/components/ui/toast", () => ({
  ToastAction: ({
    children,
    onClick,
  }: {
    children: ReactNode;
    onClick?: () => void;
  }) => (
    <button type="button" onClick={onClick}>
      {children}
    </button>
  ),
}));
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("embla-carousel-react", () => ({
  __esModule: true,
  default: () => [jest.fn(), undefined],
}));
jest.mock("@/services/markings", () => ({
  ...jest.requireActual("@/services/markings"),
  getMarkingById: jest.fn().mockResolvedValue(null),
}));
jest.mock("@/services/referenceWorks", () => ({
  getReferenceWorks: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/submissionBatches", () => ({
  getSubmissionBatch: jest.fn(),
}));
jest.mock("@/services/submissions", () => ({
  ...jest.requireActual("@/services/submissions"),
  getSubmission: jest.fn(),
  decideSubmission: jest.fn(),
  getDirectCatalogCodeSuggestion: jest.fn(),
}));

function LocationEcho() {
  const location = useLocation();
  return <div data-testid="location-echo">{location.pathname + location.search}</div>;
}

function makeBatchCoverSubmission() {
  return mapApiItemToSubmission({
    id: 510,
    batch_id: 12,
    batch_item_count: 2,
    collection: 100,
    contributor: 99,
    contributor_username: "contributor-1",
    status: "pending",
    created_at: "2026-09-20T12:00:00Z",
    submitted_data: {
      submission_kind: "cover",
      type: "FLS",
      state: "MA",
      reference_work_ids: [7, 11],
      cover_date_year: "1847",
      description: "Folded letter sheet from Boston",
    },
    batch_links: [
      {
        id: 1,
        batch_id: 12,
        cover_submission_id: 510,
        cover_id: null,
        marking_submission_id: null,
        marking_id: 301,
        is_backstamp: false,
        placement: "upper right",
        cover_marking_id: null,
        cover_summary: null,
        marking_summary: {
          kind: "marking",
          id: 301,
          status: "published",
          collection_id: 100,
          type: "TOWNMARK",
          town: "Boston",
          state: "MA",
          inscription_txt: "BOSTON MS",
          label: "Boston, MA - BOSTON MS",
          is_edit: false,
          target_marking_id: null,
          thumbnail_url: null,
          can_review: false,
        },
      },
      {
        id: 2,
        batch_id: 12,
        cover_submission_id: 510,
        cover_id: null,
        marking_submission_id: 511,
        marking_id: null,
        is_backstamp: true,
        placement: "",
        cover_marking_id: null,
        cover_summary: null,
        marking_summary: {
          kind: "submission",
          id: 511,
          status: "pending",
          collection_id: 100,
          type: "AUXMARK",
          town: "Salem",
          state: "MA",
          inscription_txt: "FORWARDED",
          label: "Salem, MA - FORWARDED",
          is_edit: false,
          target_marking_id: null,
          thumbnail_url: null,
          can_review: true,
        },
      },
    ],
  });
}

function renderPage(initialEntry = "/submission/510") {
  return render(
    <TooltipProvider>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/submission/:id" element={<CoverSubmissionDetail />} />
          <Route path="/dashboard" element={<LocationEcho />} />
          <Route path="*" element={<LocationEcho />} />
        </Routes>
      </MemoryRouter>
    </TooltipProvider>,
  );
}

describe("CoverSubmissionDetail batch links", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useAuth as jest.Mock).mockReturnValue({
      id: 48,
      username: "test-editor",
      role: "editor",
      assigned_collections: [
        { id: 100, name: "Massachusetts", region: { id: 200, name: "Massachusetts", abbrev: "MA" } },
      ],
    });
    (getSubmission as jest.Mock).mockResolvedValue(makeBatchCoverSubmission());
    (getDirectCatalogCodeSuggestion as jest.Mock).mockResolvedValue({
      catalogCode: "ASCC-MA-C0042",
      prefix: "ASCC-MA-C",
      referenceCode: "ASCC",
      regionAbbrev: "MA",
      subjectType: "COVER",
    });
  });

  it("renders Batch badge and BatchLinksCard with published and sibling Marking links", async () => {
    renderPage();

    const card = await screen.findByTestId("batch-links-card");
    const badges = screen.getAllByText("Batch #12");
    expect(badges.length).toBeGreaterThanOrEqual(2);

    const cardScope = within(card);
    expect(cardScope.getByText("Associated Markings (2)")).toBeTruthy();

    const publishedLink = cardScope.getByRole("link", { name: "Boston, MA - BOSTON MS" });
    expect(publishedLink.getAttribute("href")).toBe("/record/301");
    expect(cardScope.getByRole("link", { name: "View Marking" }).getAttribute("href")).toBe("/record/301");
    expect(cardScope.getByText("Published")).toBeTruthy();

    const siblingLink = cardScope.getByRole("link", { name: "Salem, MA - FORWARDED" });
    expect(siblingLink.getAttribute("href")).toBe("/submission/511");
    expect(cardScope.getByRole("link", { name: "View Submission" }).getAttribute("href")).toBe("/submission/511");
    expect(cardScope.getByText("Pending")).toBeTruthy();
    expect(cardScope.getByText("Backstamp")).toBeTruthy();
  });

  it("keeps Approve enabled and shows non-blocking notice when a sibling Marking is pending", async () => {
    renderPage();

    const notice = await screen.findByTestId("pending-markings-notice");
    expect(notice.textContent).toContain("Some associated Markings are still pending review");

    const approveButton = screen.getByRole("button", { name: "Approve" });
    expect(approveButton.hasAttribute("disabled")).toBe(false);
  });

  it("requests catalog-code preview with state and referenceWorkIds when parentMarkingId is null", async () => {
    renderPage();

    await waitFor(() => {
      expect(getDirectCatalogCodeSuggestion).toHaveBeenCalledWith({
        subjectType: "COVER",
        state: "MA",
        referenceWorkIds: [7, 11],
      });
    });

    const codeInput = screen.getByLabelText("Catalog Cover code") as HTMLInputElement;
    await waitFor(() => expect(codeInput.value).toBe("ASCC-MA-C0042"));
  });

  it("fetches submission batch after approval and offers Next in batch toast action", async () => {
    (decideSubmission as jest.Mock).mockResolvedValue({
      markingId: null,
      coverId: 900,
      pendingCoverSubmissionId: null,
      unlinkedCoverIds: [],
      warning: null,
      raw: {},
    });
    (getSubmissionBatch as jest.Mock).mockResolvedValue({
      id: 12,
      contributorId: 99,
      contributorUsername: "contributor-1",
      status: "submitted",
      notes: "",
      coverCount: 1,
      markingCount: 1,
      linkCount: 2,
      createdAt: "2026-09-20T12:00:00Z",
      updatedAt: "2026-09-20T12:00:00Z",
      submissions: [
        {
          id: 510,
          batchId: 12,
          kind: "cover",
          status: "approved",
          collectionId: 100,
          markingId: null,
          coverId: 900,
          townDisplay: "",
          stateDisplay: "MA",
          typeDisplay: "FLS",
          canReview: true,
          submission: null,
        },
        {
          id: 511,
          batchId: 12,
          kind: "marking",
          status: "pending",
          collectionId: 100,
          markingId: null,
          coverId: null,
          townDisplay: "Salem",
          stateDisplay: "MA",
          typeDisplay: "AUXMARK",
          canReview: true,
          submission: null,
        },
      ],
      links: [],
    });

    renderPage();

    const codeInput = (await screen.findByLabelText("Catalog Cover code")) as HTMLInputElement;
    await waitFor(() => expect(codeInput.value).toBe("ASCC-MA-C0042"));

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(decideSubmission).toHaveBeenCalledWith(
        510,
        "approve",
        expect.objectContaining({ catalogCode: "ASCC-MA-C0042" }),
      );
    });
    await waitFor(() => {
      expect(getSubmissionBatch).toHaveBeenCalledWith(12);
    });
    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Approved" }),
      );
    });

    const toastArg = mockToast.mock.calls[0][0] as { action?: ReactNode };
    expect(toastArg.action).toBeTruthy();

    const { getByRole } = render(<>{toastArg.action}</>);
    const nextButton = getByRole("button", { name: "Next in batch" });
    expect(nextButton).toBeTruthy();

    fireEvent.click(nextButton);
    await waitFor(() => {
      expect(getSubmission).toHaveBeenCalledWith(511);
    });
  });
});
