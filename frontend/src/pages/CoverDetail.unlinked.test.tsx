/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import CoverDetailPage from "./CoverDetail";
import { useAuth } from "@/hooks/useAuth";
import { getCoverMarkingsByCover } from "@/services/markings";
import { getCoverById } from "@/services/covers";

jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/hooks/useAuth", () => ({ useAuth: jest.fn() }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/components/entry-detail/EntryImageGalleryCard", () => ({
  EntryImageGalleryCard: () => <h2>Cover image gallery</h2>,
}));
jest.mock("@/components/entry-detail/EntryAssociatedThumbnailsCard", () => ({
  EntryAssociatedThumbnailsCard: () => null,
}));
jest.mock("@/components/entry-detail/EntryRecordHistoryCard", () => ({
  EntryRecordHistoryCard: () => null,
}));
jest.mock("@/components/entry-detail/EntryCitationsCard", () => ({
  EntryCitationsCard: () => null,
}));
jest.mock("@/components/entry-detail/CoverRecordDetailFields", () => ({
  CoverRecordDetailFields: () => null,
}));
jest.mock("@/components/entry-detail/AssociatedMarkingPreviewCard", () => ({
  AssociatedMarkingPreviewCard: () => null,
}));
jest.mock("@/components/AdminEditLink", () => ({ AdminEditLink: () => null }));
jest.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => (open ? <div>{children}</div> : null),
  DialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogDescription: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DialogFooter: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
jest.mock("@/services/markings", () => ({
  getCoverChangelog: jest.fn().mockResolvedValue({ id: 55, events: [], versions: [] }),
  getImagesForSubject: jest.fn().mockResolvedValue([]),
  getCoverMarkingsByCover: jest.fn(),
  loadAssociatedMarkingsForCover: jest.fn().mockResolvedValue([]),
  getMarkingsPage: jest.fn(),
  getMarkingListImageUrl: () => null,
  normalizeImageUrl: (value: string) => value,
}));
jest.mock("@/services/covers", () => ({
  getCoverById: jest.fn(),
  createCoverMarking: jest.fn(),
}));
jest.mock("@/services/referenceWorks", () => ({
  getReferenceWorks: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/citations", () => ({
  listCitationsForSubject: jest.fn().mockResolvedValue([]),
}));

function LocationEcho() {
  const location = useLocation();
  return <div data-testid="location-echo">{location.pathname + location.search}</div>;
}

function openUnlinkedCover() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/covers/55"]}>
        <Routes>
          <Route path="/covers/:coverId" element={<CoverDetailPage />} />
          <Route path="/covers/:coverId/edit" element={<LocationEcho />} />
          <Route path="/contribute" element={<LocationEcho />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("CoverDetail unlinked actions", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useAuth as jest.Mock).mockReturnValue({
      id: 12,
      username: "contributor-1",
      role: "contributor",
    });
    (getCoverById as jest.Mock).mockResolvedValue({
      id: 55,
      code: "ASCC6-VA-C0055",
      type: "FLS",
      isRemoved: false,
      datesSeen: [],
      isInstitutional: null,
      images: [],
    });
    (getCoverMarkingsByCover as jest.Mock).mockResolvedValue({
      links: [],
      error: null,
    });
  });

  it("shows Submit Edit to Cover and Create Similar Cover for an unlinked Cover", async () => {
    openUnlinkedCover();

    expect(await screen.findByRole("button", { name: "Submit Edit to Cover" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Create Similar Cover" })).toBeTruthy();
  });

  it("navigates to /covers/55/edit when clicking Submit Edit to Cover", async () => {
    openUnlinkedCover();

    fireEvent.click(await screen.findByRole("button", { name: "Submit Edit to Cover" }));

    await waitFor(() => {
      expect(screen.getByTestId("location-echo").textContent).toBe("/covers/55/edit");
    });
  });

  it("navigates to /contribute?copyCover=55 when clicking Create Similar Cover", async () => {
    openUnlinkedCover();

    fireEvent.click(await screen.findByRole("button", { name: "Create Similar Cover" }));

    await waitFor(() => {
      expect(screen.getByTestId("location-echo").textContent).toBe("/contribute?copyCover=55");
    });
  });
});
