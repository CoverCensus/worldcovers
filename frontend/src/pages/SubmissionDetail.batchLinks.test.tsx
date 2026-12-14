/** @jest-environment jsdom */
import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuth } from "@/hooks/useAuth";
import { decideSubmission, getSubmission, mapApiItemToSubmission } from "@/services/submissions";
import SubmissionDetail from "./SubmissionDetail";

const mockToast = jest.fn();

jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/hooks/useAuth", () => ({ useAuth: jest.fn() }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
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
jest.mock("@/services/letterings", () => ({
  getLetterings: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/constants/markingEnums", () => ({
  getDateFormats: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/referenceWorks", () => ({
  getReferenceWorks: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/submissionBatches", () => ({
  getSubmissionBatch: jest.fn().mockResolvedValue({ submissions: [], links: [] }),
}));
jest.mock("@/services/submissions", () => ({
  ...jest.requireActual("@/services/submissions"),
  getSubmission: jest.fn(),
  decideSubmission: jest.fn(),
  getDirectCatalogCodeSuggestion: jest.fn().mockResolvedValue({ catalogCode: "APMC-VT-M0001" }),
}));

function LocationEcho() {
  const location = useLocation();
  return <div data-testid="location-echo">{location.pathname + location.search}</div>;
}

function makeBatchMarkingSubmission() {
  return mapApiItemToSubmission({
    id: 610,
    batch_id: 24,
    batch_item_count: 2,
    collection: 100,
    contributor: 99,
    contributor_username: "contributor-1",
    status: "pending",
    submitted_data: {
      submission_kind: "marking",
      type: "TOWNMARK",
      state: "VT",
      town: "Burlington",
      inscription_txt: "BURLINGTON VT.",
      description: "Circular town marking in red ink",
    },
    batch_links: [
      {
        id: 10,
        batch_id: 24,
        cover_submission_id: null,
        cover_id: 88,
        marking_submission_id: 610,
        marking_id: null,
        is_backstamp: false,
        placement: "",
        cover_marking_id: null,
        cover_summary: {
          kind: "cover",
          id: 88,
          status: "published",
          collection_id: 100,
          type: "FLS",
          label: "Folded Letter Sheet - 1848",
          date_label: "1848",
          is_edit: false,
          target_cover_id: null,
          thumbnail_url: null,
          can_review: false,
        },
        marking_summary: null,
      },
      {
        id: 11,
        batch_id: 24,
        cover_submission_id: 611,
        cover_id: null,
        marking_submission_id: 610,
        marking_id: null,
        is_backstamp: true,
        placement: "reverse",
        cover_marking_id: null,
        cover_summary: {
          kind: "submission",
          id: 611,
          status: "pending",
          collection_id: 100,
          type: "ENV",
          label: "Envelope - 1852",
          date_label: "1852",
          is_edit: false,
          target_cover_id: null,
          thumbnail_url: null,
          can_review: true,
        },
        marking_summary: null,
      },
    ],
  });
}

function renderPage(initialEntry = "/submission/610") {
  return render(
    <TooltipProvider>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/submission/:id" element={<SubmissionDetail />} />
          <Route path="/covers/:coverId" element={<LocationEcho />} />
          <Route path="/dashboard" element={<LocationEcho />} />
          <Route path="*" element={<LocationEcho />} />
        </Routes>
      </MemoryRouter>
    </TooltipProvider>,
  );
}

describe("SubmissionDetail batch links", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useAuth as jest.Mock).mockReturnValue({
      id: 48,
      username: "test-editor",
      role: "editor",
      assigned_collections: [
        { id: 100, name: "Vermont", region: { id: 200, name: "Vermont", abbrev: "VT" } },
      ],
    });
  });

  it("renders Batch badge and BatchLinksCard listing published and sibling Covers", async () => {
    (getSubmission as jest.Mock).mockResolvedValue(makeBatchMarkingSubmission());
    renderPage();

    const card = await screen.findByTestId("batch-links-card");
    const badges = screen.getAllByText("Batch #24");
    expect(badges.length).toBeGreaterThanOrEqual(2);

    const cardScope = within(card);
    expect(cardScope.getByText("Associated Covers (2)")).toBeTruthy();

    const publishedLink = cardScope.getByRole("link", { name: "Folded Letter Sheet - 1848" });
    expect(publishedLink.getAttribute("href")).toBe("/covers/88");
    expect(cardScope.getByRole("link", { name: "View Cover" }).getAttribute("href")).toBe("/covers/88");
    expect(cardScope.getByText("Published")).toBeTruthy();

    const siblingLink = cardScope.getByRole("link", { name: "Envelope - 1852" });
    expect(siblingLink.getAttribute("href")).toBe("/submission/611");
    expect(cardScope.getByRole("link", { name: "View Submission" }).getAttribute("href")).toBe("/submission/611");
    expect(cardScope.getByText("Pending")).toBeTruthy();
    expect(cardScope.getByText("Backstamp")).toBeTruthy();
  });

  it("shows warning toast with View Cover action when rejection leaves a Cover unlinked", async () => {
    (getSubmission as jest.Mock).mockResolvedValue(makeBatchMarkingSubmission());
    (decideSubmission as jest.Mock).mockResolvedValue({
      markingId: null,
      coverId: null,
      pendingCoverSubmissionId: null,
      unlinkedCoverIds: [88],
      warning: "Cover #88 has no linked Markings.",
      raw: {},
    });

    renderPage();

    await screen.findByTestId("batch-links-card");
    fireEvent.change(screen.getByLabelText("Comment"), {
      target: { value: "Duplicate of an existing catalog marking." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));

    await waitFor(() => {
      expect(decideSubmission).toHaveBeenCalledWith(610, "reject", {
        reviewNotes: "Duplicate of an existing catalog marking.",
      });
    });
    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Rejected",
          description: "Cover #88 has no linked Markings.",
          variant: "destructive",
        }),
      );
    });

    const toastArg = mockToast.mock.calls[0][0] as { action?: ReactNode };
    expect(toastArg.action).toBeTruthy();

    const { getByRole } = render(<>{toastArg.action}</>);
    const viewCoverButton = getByRole("button", { name: "View Cover" });
    fireEvent.click(viewCoverButton);

    await waitFor(() => {
      expect(screen.getByTestId("location-echo").textContent).toBe("/covers/88");
    });
  });

  it("still renders legacy PendingCoverCard when pending_cover is present without batchLinks", async () => {
    (getSubmission as jest.Mock).mockResolvedValue(
      mapApiItemToSubmission({
        id: 620,
        collection: 100,
        contributor: 48,
        status: "pending",
        submitted_data: {
          submission_kind: "marking",
          type: "TOWNMARK",
          state: "VT",
          town: "Montpelier",
          inscription_txt: "MONTPELIER VT",
          description: "Circular town marking",
          pending_cover: {
            type: "ENV",
            cover_date_year: "1851",
            description: "Legacy attached cover",
            image_metas: [{ storage_filename: "vt/legacy-cover.png" }],
          },
        },
      }),
    );

    renderPage("/submission/620");

    const pendingCoverCard = await screen.findByTestId("pending-cover-card");
    expect(within(pendingCoverCard).getByText("Legacy attached cover")).toBeTruthy();
    expect(screen.queryByTestId("batch-links-card")).toBeNull();
  });
});
