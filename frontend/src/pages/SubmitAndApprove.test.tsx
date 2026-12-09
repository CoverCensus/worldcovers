/** @jest-environment jsdom */
/**
 * Editor-only "Submit & Approve" on the Marking form (Contribute.tsx) and the
 * Cover form (CoverEdit.tsx). Editors also see "Submit for Review" in place of
 * the mode-specific submit label; contributors see neither change.
 *
 * Run from frontend/: npx jest src/pages/SubmitAndApprove.test.tsx
 * Expected exit code 0. Mock setup mirrors SubmitterNamePreference.test.tsx.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import type { ComponentProps } from "react";
import { TestRouter } from "@/test/TestRouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import Contribute from "./Contribute";
import CoverEdit from "./CoverEdit";
import { approveSubmittedEntry, createSubmission, getSubmission } from "@/services/submissions";
import { getMarkingByIdRaw, getMarkingCovers } from "@/services/markings";
import { getCoverById } from "@/services/covers";

const mockUser = { id: 1, role: "editor" };
// Unmocked, this hook asks the real API which site it is on, and the open request keeps Jest alive.
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => mockUser }));
const mockToast = jest.fn();
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }) }));
jest.mock("@/services/colors", () => ({ getColors: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/similarEntries", () => ({ getSimilarMarkings: jest.fn().mockResolvedValue({ rows: [], matchCount: 0, relatedCount: 0 }) }));
jest.mock("@/services/shapes", () => ({ getShapes: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/postOffices", () => ({ getPostOffices: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/regions", () => ({ getRegions: jest.fn().mockResolvedValue([{ value: "VA", label: "Virginia" }]) }));
jest.mock("@/services/letterings", () => ({ getLetterings: jest.fn().mockResolvedValue([]) }));
jest.mock("@/constants/markingEnums", () => ({ getDateFormats: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/submissions", () => ({
  getSubmission: jest.fn(), createSubmission: jest.fn(), approveSubmittedEntry: jest.fn(),
  listSubmissions: jest.fn().mockResolvedValue({ items: [] }),
  getDirectCatalogCodeSuggestion: jest.fn().mockResolvedValue({ catalogCode: "VA-7" }),
}));
jest.mock("@/services/referenceWorks", () => ({
  ...jest.requireActual("@/services/referenceWorks"), getReferenceWorks: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/citations", () => ({ listCitationsForSubject: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/covers", () => ({ getCoverById: jest.fn() }));
jest.mock("@/services/markings", () => ({
  ...jest.requireActual("@/services/markings"),
  getMarkingByIdRaw: jest.fn(), getMarkingCovers: jest.fn(),
  routingStateFromMarkingRecord: () => "VA",
  getMarkingById: jest.fn().mockResolvedValue({ id: 7, state: "Virginia", stateAbbrev: "VA" }),
  getImagesForSubject: jest.fn().mockResolvedValue([]),
  normalizeImageUrl: (value: string) => value,
}));

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // Failed validation scrolls to the first error; jsdom has no scrollIntoView.
  Element.prototype.scrollIntoView = jest.fn();
});

beforeEach(() => {
  jest.clearAllMocks();
  mockUser.role = "editor";
  (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 3 });
  (getSubmission as jest.Mock).mockResolvedValue(null);
  (getMarkingByIdRaw as jest.Mock).mockResolvedValue({
    id: 7, state: "VA", town: "Richmond", type: "TOWNMARK", is_manuscript: true,
    inscription_txt: "Richmond Va", images: [], citations: [], display_submitter_name: false, can_change_submitter_name: true,
  });
  const cover = {
    id: 9, type: "FC", datesSeen: [], description: "Ready",
    displaySubmitterName: false, canChangeSubmitterName: true,
  };
  (getMarkingCovers as jest.Mock).mockResolvedValue({ covers: [{ id: 1, coverDetails: cover }] });
  (getCoverById as jest.Mock).mockResolvedValue(cover);
});

function SubmissionPage() {
  const { pathname, search } = useLocation();
  return <div>Submission page {pathname + search}</div>;
}

type Entry = NonNullable<ComponentProps<typeof TestRouter>["initialEntries"]>[number];

function openForm(path: Entry) {
  render(<TooltipProvider><TestRouter initialEntries={[path]}><Routes>
    <Route path="/edit/:id" element={<Contribute />} />
    <Route path="/markings/:id/covers/:coverId/edit" element={<CoverEdit />} />
    <Route path="/dashboard" element={<div>Dashboard page</div>} />
    <Route path="/record/:id" element={<div>Record page</div>} />
    <Route path="/record/:id/cover/:coverId" element={<div>Cover page</div>} />
    <Route path="/submission/:id" element={<SubmissionPage />} />
  </Routes></TestRouter></TooltipProvider>);
}

// The cover fixture has no images and no date; full submit requires an image
// or the no-image box, and a date or the Date unknown box.
async function confirmNoCoverImage() {
  fireEvent.click(await screen.findByRole("checkbox", { name: "No image is available to upload" }));
  fireEvent.click(screen.getByLabelText("Date unknown"));
}

const forms = [
  ["Marking", "/edit/7", "Submit Edit to Existing Marking"],
  ["Cover", "/markings/7/covers/9/edit", "Submit changes for review"],
] as const;

it.each(forms)("%s form: contributors keep the old label and get no approve button", async (_kind, path, oldLabel) => {
  mockUser.role = "contributor";
  openForm(path);
  // T144: the send is the one burgundy main action; Cancel Editing beside it is outline.
  const send = await screen.findByRole("button", { name: oldLabel });
  expect(send.className).toContain("bg-primary");
  expect(send.className).not.toMatch(/bg-(green|emerald)-/);
  expect(screen.getByRole("button", { name: "Cancel Editing" }).className).not.toContain("bg-primary");
  expect(screen.queryByRole("button", { name: "Submit & Approve" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Submit for Review" })).toBeNull();
});

it.each(forms)("%s form: editors see Submit for Review and Submit & Approve", async (_kind, path, oldLabel) => {
  openForm(path);
  const submitForReview = await screen.findByRole("button", { name: "Submit for Review" });
  expect(submitForReview).toBeTruthy();
  // T144: the plain send is the burgundy main action here too; the approval keeps its green,
  // pressed as well (the default Button's active:bg-primary would otherwise show through).
  expect(submitForReview.className).toContain("bg-primary");
  expect(submitForReview.className).not.toMatch(/bg-(yellow|green)-/);
  const approve = screen.getByRole("button", { name: "Submit & Approve" });
  expect(approve.className).toContain("bg-green-800");
  expect(approve.className).toContain("active:bg-green-950");
  expect(screen.queryByRole("button", { name: oldLabel })).toBeNull();
});

it("Marking form: Submit & Approve approves the new submission and opens the record", async () => {
  (approveSubmittedEntry as jest.Mock).mockResolvedValue({
    status: "approved",
    result: { markingId: 7, coverId: null, pendingCoverSubmissionId: null, raw: {} },
  });
  openForm("/edit/7");
  fireEvent.click(await screen.findByRole("button", { name: "Submit & Approve" }));
  expect(await screen.findByText("Record page")).toBeTruthy();
  expect(createSubmission).toHaveBeenCalledTimes(1);
  expect(approveSubmittedEntry).toHaveBeenCalledWith(3);
});

it("Cover form: Submit & Approve approves the new submission and opens the cover", async () => {
  (approveSubmittedEntry as jest.Mock).mockResolvedValue({
    status: "approved",
    result: { markingId: null, coverId: 9, pendingCoverSubmissionId: null, raw: {} },
  });
  openForm("/markings/7/covers/9/edit");
  await confirmNoCoverImage();
  fireEvent.click(await screen.findByRole("button", { name: "Submit & Approve" }));
  expect(await screen.findByText("Cover page")).toBeTruthy();
  expect(approveSubmittedEntry).toHaveBeenCalledWith(3);
});

it("Submit for Review does not approve", async () => {
  openForm("/markings/7/covers/9/edit");
  await confirmNoCoverImage();
  fireEvent.click(await screen.findByRole("button", { name: "Submit for Review" }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalledTimes(1));
  expect(approveSubmittedEntry).not.toHaveBeenCalled();
});

it("Cover form: a refused approval leaves the submission in the queue", async () => {
  (approveSubmittedEntry as jest.Mock).mockResolvedValue({ status: "not_approved", error: "No permission." });
  openForm("/markings/7/covers/9/edit");
  await confirmNoCoverImage();
  fireEvent.click(await screen.findByRole("button", { name: "Submit & Approve" }));
  expect(await screen.findByText("Dashboard page")).toBeTruthy();
  expect(createSubmission).toHaveBeenCalledTimes(1);
});

it("Cover form: an approval the server never answered is not reported as refused", async () => {
  mockToast.mockClear();
  (approveSubmittedEntry as jest.Mock).mockResolvedValue({ status: "not_approved", error: "The server did not answer.", uncertain: true });
  openForm("/markings/7/covers/9/edit");
  await confirmNoCoverImage();
  fireEvent.click(await screen.findByRole("button", { name: "Submit & Approve" }));
  expect(await screen.findByText("Dashboard page")).toBeTruthy();
  expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({
    title: "Submitted; approval not confirmed",
    description: expect.stringMatching(/may or may not have gone through.*review queue/),
  }));
  expect(mockToast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Submitted, but not approved" }));
});

// docs/issues.md #175: the Sent page (card C6) is for contributors. An editor's
// edit started from the catalog still lands on the review screen with a way back.
it("Marking form: an editor's Submit for Review from the catalog opens the review with a return to the catalog", async () => {
  openForm({ pathname: "/edit/7", state: { fromSearch: true } });
  fireEvent.click(await screen.findByRole("button", { name: "Submit for Review" }));
  expect(await screen.findByText("Submission page /submission/3?from=%2Fsearch")).toBeTruthy();
  expect(approveSubmittedEntry).not.toHaveBeenCalled();
});
