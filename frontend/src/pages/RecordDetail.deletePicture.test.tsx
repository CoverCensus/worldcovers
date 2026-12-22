/** @jest-environment jsdom */
/**
 * Trello T136 (carried from T137): deleting a picture on a Marking asks in the
 * page's own dialog with worded buttons. It was the last browser OK / Cancel box.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { deleteImage, fetchMarkingById } from "@/services/markings";
import EntryDetail from "./EntryDetail";

jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/components/AdminEditLink", () => ({ AdminEditLink: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ id: 3, username: "ed", role: "administrator", is_superuser: true }) }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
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
  getMarkingById: jest.fn().mockResolvedValue(null),
  getMarkingsPage: jest.fn().mockResolvedValue({ results: [], count: 0, next: null, previous: null }),
  getMarkingChangelog: jest.fn().mockResolvedValue(null),
  getCoverSubmissionDraftsForMarking: jest.fn().mockResolvedValue([]),
  loadAssociatedCoversForMarking: jest.fn().mockResolvedValue({ covers: [], error: null }),
  deleteImage: jest.fn(),
}));

const { mapApiMarkingToRecord } = jest.requireActual("@/services/markings");
const picture = (n: number) => ({
  image_id: n, subject_type: "MARKING", subject_id: 20, image_url: `/media/al/Marking-20-${n}.jpg`,
  original_filename: `Marking-20-${n}.jpg`, display_order: n - 1, image_width: 800, image_height: 600,
});

beforeAll(() => {
  window.confirm = jest.fn(() => {
    throw new Error("the browser's own confirm box must not be used");
  });
});

beforeEach(() => {
  jest.clearAllMocks();
  sessionStorage.clear();
  (fetchMarkingById as jest.Mock).mockResolvedValue(
    mapApiMarkingToRecord({
      id: 20, type: "TOWNMARK", town: "BENTON", state: "Alabama", inscription_txt: "BENTON",
      images: [picture(1), picture(2)],
    }),
  );
  (deleteImage as jest.Mock).mockResolvedValue({ ok: true });
});

it("asks before deleting a picture, with worded buttons and the safe one focused", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}><TooltipProvider>
      <MemoryRouter initialEntries={["/record/20"]}>
        <Routes><Route path="/record/:id" element={<EntryDetail />} /></Routes>
      </MemoryRouter>
    </TooltipProvider></QueryClientProvider>,
  );
  const deleteButtons = await screen.findAllByRole("button", { name: /^Delete/ });
  fireEvent.click(deleteButtons[0]);

  const dialog = await screen.findByRole("alertdialog", { name: "Delete picture 1 from this Marking?" });
  const keep = within(dialog).getByRole("button", { name: "Keep picture" });
  await waitFor(() => expect(document.activeElement).toBe(keep));
  fireEvent.click(keep);
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(deleteImage).not.toHaveBeenCalled();

  fireEvent.click(screen.getAllByRole("button", { name: /^Delete/ })[0]);
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete picture" }));
  await waitFor(() => expect(deleteImage).toHaveBeenCalledTimes(1));
  expect(deleteImage).toHaveBeenCalledWith(1);
  expect(window.confirm).not.toHaveBeenCalled();
});

it("says a picture that could not be deleted beside the pictures, where it stays", async () => {
  (deleteImage as jest.Mock).mockResolvedValue({ ok: false, message: "It is the last picture of an approved Marking." });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}><TooltipProvider>
      <MemoryRouter initialEntries={["/record/20"]}>
        <Routes><Route path="/record/:id" element={<EntryDetail />} /></Routes>
      </MemoryRouter>
    </TooltipProvider></QueryClientProvider>,
  );
  fireEvent.click((await screen.findAllByRole("button", { name: /^Delete/ }))[0]);
  fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete picture" }));

  const said = await screen.findByText("Picture 1 was not deleted. It is the last picture of an approved Marking.");
  expect(said.closest('[role="alert"]')).not.toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  await waitFor(() => expect(screen.queryByText(/was not deleted/)).toBeNull());
});
