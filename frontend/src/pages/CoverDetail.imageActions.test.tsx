/** @jest-environment jsdom */
/**
 * Workspace issues.md #180 / Trello T37 -- the cover screen must keep
 * "Move to marking" on screen for an editor and disable it with a reason when
 * the cover has no associated Marking, instead of hiding it (issues.md 166).
 *
 * Mocks follow CoverDetail.linking.test.tsx, minus its stub of the thumbnails
 * card: this test needs the real card to see the control.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import CoverDetailPage from "./CoverDetail";
import { useAuth } from "@/hooks/useAuth";
import {
  deleteImage, getCoverChangelog, getCoverMarkingsByCover, getImagesForSubject, loadAssociatedMarkingsForCover,
  rotateImage, updateImageCaption,
} from "@/services/markings";

jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/hooks/useAuth", () => ({ useAuth: jest.fn() }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
// Unlike the linking test, render the hero slot and both columns: the thumbnails
// card lives in the hero slot (it was in the left column before the PoC layout).
jest.mock("@/components/entry-detail/EntryDetailLayout", () => ({
  EntryDetailLayout: ({ hero, leftColumn, rightColumn }: { hero?: React.ReactNode; leftColumn: React.ReactNode; rightColumn: React.ReactNode }) => (
    <div>{hero}{leftColumn}{rightColumn}</div>
  ),
}));
jest.mock("@/components/entry-detail/EntryImageGalleryCard", () => ({ EntryImageGalleryCard: () => null }));
jest.mock("@/components/entry-detail/EntryRecordHistoryCard", () => ({ EntryRecordHistoryCard: () => null }));
jest.mock("@/components/entry-detail/EntryCitationsCard", () => ({ EntryCitationsCard: () => null }));
jest.mock("@/components/entry-detail/CoverRecordDetailFields", () => ({ CoverRecordDetailFields: () => null }));
jest.mock("@/components/entry-detail/AssociatedMarkingPreviewCard", () => ({ AssociatedMarkingPreviewCard: () => null }));
jest.mock("@/components/AdminEditLink", () => ({ AdminEditLink: () => null }));
jest.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => open ? <div>{children}</div> : null,
  DialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogFooter: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock("@/services/markings", () => ({
  getCoverChangelog: jest.fn().mockResolvedValue({ id: 7, events: [], versions: [] }),
  updateImageCaption: jest.fn().mockResolvedValue({ ok: true }),
  rotateImage: jest.fn().mockResolvedValue({ ok: true }),
  deleteImage: jest.fn().mockResolvedValue({ ok: true }),
  getImagesForSubject: jest.fn().mockResolvedValue([
    {
      imageId: 10916,
      subjectType: "COVER",
      subjectId: 7,
      imageUrl: "/media/fl/scan.jpg",
      imageView: "FRONT",
      originalFilename: "scan.jpg",
      storageFilename: "fl/scan.jpg",
      imageDescription: "",
      isTracing: false,
      displayOrder: 0,
      imageWidth: 800,
      imageHeight: 500,
    },
  ]),
  getCoverMarkingsByCover: jest.fn(),
  loadAssociatedMarkingsForCover: jest.fn(),
  getMarkingsPage: jest.fn().mockResolvedValue({ results: [], count: 0, next: null }),
  getMarkingListImageUrl: () => null,
  normalizeImageUrl: (value: string) => value,
}));
jest.mock("@/services/covers", () => ({
  getCoverById: jest.fn().mockResolvedValue({
    id: 7, code: "ASCC6-FL-C1143", isRemoved: false,
    datesSeen: [], isInstitutional: null, images: [],
  }),
  createCoverMarking: jest.fn(),
}));
jest.mock("@/services/referenceWorks", () => ({ getReferenceWorks: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/citations", () => ({ listCitationsForSubject: jest.fn().mockResolvedValue([]) }));

const links = getCoverMarkingsByCover as jest.Mock;
const markings = loadAssociatedMarkingsForCover as jest.Mock;
const auth = useAuth as jest.Mock;

const approvedLink = { id: 2, coverId: 7, markingId: 42, isBackstamp: false, reviewStatus: "approved", reviewNotes: null };
const marking = {
  id: 42, code: "ASCC6-FL-M42", type: "TOWNMARK", town: "Benton", state: "Florida", stateAbbrev: "FL",
  postOfficeName: "Benton", inscriptionTxt: "BENTON", shapeName: "Circle", colorName: "Black", images: [],
};

function openPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/covers/7"]}>
        <Routes><Route path="/covers/:coverId" element={<CoverDetailPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Cover page image actions", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    auth.mockReturnValue({ role: "editor", user: { id: 1 } });
  });

  it("keeps Move to marking visible and disabled with a reason when no Marking is linked", async () => {
    links.mockResolvedValue({ links: [], error: null });
    markings.mockResolvedValue([]);
    openPage();
    const move = await screen.findByRole("button", { name: /^Move to marking/ });
    expect(move.hasAttribute("disabled")).toBe(true);
    // Two reasons now mention it (move and crop); check the move one.
    expect(screen.getByText(/no associated Marking to move/)).toBeTruthy();
  });

  it("enables Move to marking once a Marking is linked", async () => {
    links.mockResolvedValue({ links: [approvedLink], error: null });
    markings.mockResolvedValue([{ link: approvedLink, marking, defaultImageUrl: null }]);
    openPage();
    // The association load resolves after first paint; wait for the enabled state.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Move to marking/ }).hasAttribute("disabled")).toBe(false),
    );
    expect(screen.queryByText(/no associated Marking to move/)).toBeNull();
  });

  // Trello T37 / workspace issues.md #182: crop from the cover into an
  // associated Marking that has no image.
  it("enables Crop into marking when an associated Marking has no image", async () => {
    links.mockResolvedValue({ links: [approvedLink], error: null });
    markings.mockResolvedValue([{ link: approvedLink, marking, defaultImageUrl: null }]);
    openPage();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Crop into marking/ }).hasAttribute("disabled")).toBe(false),
    );
  });

  it("keeps Crop into marking visible and disabled when every Marking already has an image", async () => {
    links.mockResolvedValue({ links: [approvedLink], error: null });
    markings.mockResolvedValue([
      { link: approvedLink, marking: { ...marking, images: [{ imageId: 1 }] }, defaultImageUrl: "/m.jpg" },
    ]);
    openPage();
    const crop = await screen.findByRole("button", { name: /^Crop into marking/ });
    await waitFor(() => expect(screen.getByText(/already has an image/)).toBeTruthy());
    expect(crop.hasAttribute("disabled")).toBe(true);
  });

  // Trello T87: an editor recaptions a saved image; the Cover's own history reloads.
  it("saves an edited caption and reloads the Cover's own history", async () => {
    links.mockResolvedValue({ links: [], error: null });
    markings.mockResolvedValue([]);
    openPage();
    await waitFor(() => expect(getCoverChangelog).toHaveBeenCalledWith(7));
    fireEvent.click(await screen.findByRole("button", { name: /^Edit caption/ }));
    fireEvent.change(screen.getByLabelText("Caption"), { target: { value: " Front of the cover " } });
    fireEvent.click(screen.getByRole("button", { name: "Save caption" }));
    await waitFor(() => expect(updateImageCaption).toHaveBeenCalledWith(10916, "Front of the cover"));
    await waitFor(() => expect(getCoverChangelog).toHaveBeenCalledTimes(2));
  });

  // Trello T66, extended to Covers (Ian, 2026-10-19): the turn is logged on the Cover.
  it("rotates a saved Cover image and reloads the Cover's own history", async () => {
    links.mockResolvedValue({ links: [], error: null });
    markings.mockResolvedValue([]);
    openPage();
    await waitFor(() => expect(getCoverChangelog).toHaveBeenCalledWith(7));
    fireEvent.click(await screen.findByRole("button", { name: /^Turn/ }));
    fireEvent.load(screen.getByAltText("Image to rotate"));
    fireEvent.click(screen.getByRole("button", { name: /Turn 90° right/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save rotation" }));
    await waitFor(() => expect(rotateImage).toHaveBeenCalledWith(10916, 90));
    await waitFor(() => expect(getCoverChangelog).toHaveBeenCalledTimes(2));
    expect(getImagesForSubject).toHaveBeenLastCalledWith({ subjectType: "COVER", subjectId: 7 });
    expect((getImagesForSubject as jest.Mock).mock.calls.length).toBeGreaterThan(1);
  });

  // Trello T137: a permanent delete asks in words, not with the browser's OK / Cancel.
  it("asks before deleting a picture, and deletes only on the worded yes", async () => {
    links.mockResolvedValue({ links: [], error: null });
    markings.mockResolvedValue([]);
    openPage();
    fireEvent.click(await screen.findByRole("button", { name: /^Delete/ }));
    const question = await screen.findByRole("alertdialog", { name: "Delete picture 1 from this Cover?" });
    expect(question.textContent).toMatch(/"scan.jpg" is removed from this Cover/);

    fireEvent.click(screen.getByRole("button", { name: "Keep picture" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(deleteImage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /^Delete/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete picture" }));
    await waitFor(() => expect(deleteImage).toHaveBeenCalledWith(10916));
    expect(deleteImage).toHaveBeenCalledTimes(1);
  });
});
