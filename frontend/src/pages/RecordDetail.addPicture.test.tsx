/** @jest-environment jsdom */
// Trello T145 -- a Marking with no picture offers "Add a picture", which opens
// the edit form in its picture-only mode; a Marking with a picture does not.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { fetchMarkingById } from "@/services/markings";
import EntryDetail from "./EntryDetail";

jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/components/AdminEditLink", () => ({ AdminEditLink: () => null }));
// Signed out: the offer is for everyone, and the form it opens asks for sign-in.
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
  loadAssociatedCoversForMarking: jest.fn().mockResolvedValue({ covers: [], error: null }),
}));

const { mapApiMarkingToRecord } = jest.requireActual("@/services/markings");
const listing = { id: 11, type: "TOWNMARK", town: "BENTON", state: "Alabama", inscription_txt: "BENTON", images: [] };
const offer = { name: "Add a picture" };
const SUBMIT_EDIT = "Submit Edit to Existing Marking";

function EditFormAddress() {
  const location = useLocation();
  return <p>Edit form at {location.pathname + location.search}</p>;
}

function openMarking(raw: Record<string, unknown>) {
  (fetchMarkingById as jest.Mock).mockResolvedValue(mapApiMarkingToRecord(raw));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}><TooltipProvider>
      <MemoryRouter initialEntries={["/record/11"]}>
        <Routes>
          <Route path="/record/:id" element={<EntryDetail />} />
          <Route path="/edit/:id" element={<EditFormAddress />} />
        </Routes>
      </MemoryRouter>
    </TooltipProvider></QueryClientProvider>,
  );
  return screen.findByRole("heading", { name: /^Associated Covers/ });
}

beforeEach(() => {
  sessionStorage.clear();
  jest.clearAllMocks();
});

it("offers Add a picture on a Marking with none, and opens the picture-only edit form", async () => {
  await openMarking(listing);

  expect(screen.getByAltText("No picture available")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", offer));
  expect(await screen.findByText("Edit form at /edit/11?mode=suggestion&add=picture")).toBeTruthy();
});

it("does not offer it on a Marking that has a picture", async () => {
  await openMarking({
    ...listing,
    images: [{ id: 5, image_url: "https://hellowoco.app/media/al/benton.jpg", subject_type: "MARKING", display_order: 0 }],
  });

  expect(screen.getByRole("button", { name: SUBMIT_EDIT })).toBeTruthy();
  expect(screen.queryByRole("button", offer)).toBeNull();
});

it("does not offer it on a removed Marking, where the edit button is hidden too", async () => {
  await openMarking({ ...listing, is_removed: true });

  expect(screen.queryByRole("button", { name: SUBMIT_EDIT })).toBeNull();
  expect(screen.queryByRole("button", offer)).toBeNull();
});
