/** @jest-environment jsdom */
/**
 * Editor-only "Submit & Approve" in the unified SubmissionWorkflow Review step
 * for Marking and Cover edits. Editors also see "Submit for Review" in place of
 * the mode-specific submit label; contributors see neither change.
 *
 * Run from frontend/: npx jest src/pages/SubmitAndApprove.test.tsx
 * Expected exit code 0. Mock setup mirrors SubmitterNamePreference.test.tsx.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import SubmissionWorkflow from "./SubmissionWorkflow";
import { approveSubmittedEntry, createSubmission, getSubmission } from "@/services/submissions";
import { submitSubmissionBatch } from "@/services/submissionBatches";
import { getMarkingByIdRaw, getMarkingCovers } from "@/services/markings";
import { getCoverById } from "@/services/covers";

const mockUser = { id: 1, role: "editor" };
jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => mockUser }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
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
jest.mock("@/services/submissionBatches", () => ({
  createSubmissionBatch: jest.fn().mockResolvedValue({ id: 100, status: "draft", notes: "", submissions: [], links: [] }),
  updateSubmissionBatch: jest.fn().mockResolvedValue({ id: 100, status: "draft", notes: "", submissions: [], links: [] }),
  getSubmissionBatch: jest.fn(),
  submitSubmissionBatch: jest.fn(),
}));
jest.mock("@/services/referenceWorks", () => ({
  ...jest.requireActual("@/services/referenceWorks"), getReferenceWorks: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/citations", () => ({ listCitationsForSubject: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/covers", () => ({ getCoverById: jest.fn() }));
jest.mock("@/services/markings", () => ({
  ...jest.requireActual("@/services/markings"),
  getMarkingByIdRaw: jest.fn(), getMarkingCovers: jest.fn(),
  getCoverMarkingsByCover: jest.fn().mockResolvedValue({
    links: [{ id: 1, coverId: 9, markingId: 7, isBackstamp: false, placement: "" }],
    error: null,
  }),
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

function openForm(path: string) {
  render(<TooltipProvider><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/edit/:id" element={<SubmissionWorkflow />} />
    <Route path="/markings/:id/covers/:coverId/edit" element={<SubmissionWorkflow />} />
    <Route path="/dashboard" element={<div>Dashboard page</div>} />
    <Route path="/record/:id" element={<div>Record page</div>} />
    <Route path="/record/:id/cover/:coverId" element={<div>Cover page</div>} />
    <Route path="/submission/:id" element={<div>Submission page</div>} />
  </Routes></MemoryRouter></TooltipProvider>);
}

async function openReviewStep() {
  fireEvent.click(await screen.findByRole("button", { name: /3\. Review/i }));
}

// The cover fixture has no images and no date; full submit requires an image
// or the no-image box, and a date or the Date unknown box.
async function confirmNoCoverImage() {
  fireEvent.click(await screen.findByRole("checkbox", { name: "No image is available to upload" }));
  fireEvent.click(screen.getByLabelText("Date unknown"));
}

const forms = [
  ["Marking", "/edit/7", "Submit Edit to Existing Marking"],
  ["Cover", "/markings/7/covers/9/edit", "Submit Edit to Cover"],
] as const;

it.each(forms)("%s form: contributors keep the old label and get no approve button", async (_kind, path, oldLabel) => {
  mockUser.role = "contributor";
  openForm(path);
  await openReviewStep();
  expect(await screen.findByRole("button", { name: oldLabel })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Submit & Approve" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Submit for Review" })).toBeNull();
});

it.each(forms)("%s form: editors see Submit for Review and Submit & Approve", async (_kind, path, oldLabel) => {
  openForm(path);
  await openReviewStep();
  const submitForReview = await screen.findByRole("button", { name: "Submit for Review" });
  expect(submitForReview).toBeTruthy();
  expect(submitForReview.className).toContain("bg-yellow-500");
  expect(screen.getByRole("button", { name: "Submit & Approve" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: oldLabel })).toBeNull();
});

it("Marking form: Submit & Approve approves the new submission and opens the record", async () => {
  (submitSubmissionBatch as jest.Mock).mockResolvedValue({
    batchId: 100, status: "submitted", submissionIds: [3],
    markingSubmissionIds: [3], coverSubmissionIds: [], batch: null,
  });
  (approveSubmittedEntry as jest.Mock).mockResolvedValue({
    status: "approved",
    result: { markingId: 7, coverId: null, pendingCoverSubmissionId: null, raw: {} },
  });
  openForm("/edit/7");
  await openReviewStep();
  fireEvent.click(await screen.findByRole("button", { name: "Submit & Approve" }));
  expect(await screen.findByText("Record page")).toBeTruthy();
  expect(createSubmission).toHaveBeenCalledTimes(1);
  expect(approveSubmittedEntry).toHaveBeenCalledWith(3);
});

it("Cover form: Submit & Approve approves the new submission and opens the cover", async () => {
  (submitSubmissionBatch as jest.Mock).mockResolvedValue({
    batchId: 100, status: "submitted", submissionIds: [3],
    markingSubmissionIds: [], coverSubmissionIds: [3], batch: null,
  });
  (approveSubmittedEntry as jest.Mock).mockResolvedValue({
    status: "approved",
    result: { markingId: null, coverId: 9, pendingCoverSubmissionId: null, raw: {} },
  });
  openForm("/markings/7/covers/9/edit");
  await confirmNoCoverImage();
  await openReviewStep();
  fireEvent.click(await screen.findByRole("button", { name: "Submit & Approve" }));
  expect(await screen.findByText("Cover page")).toBeTruthy();
  expect(approveSubmittedEntry).toHaveBeenCalledWith(3);
});

it("Submit for Review does not approve", async () => {
  (submitSubmissionBatch as jest.Mock).mockResolvedValue({
    batchId: 100, status: "submitted", submissionIds: [3],
    markingSubmissionIds: [], coverSubmissionIds: [3], batch: null,
  });
  openForm("/markings/7/covers/9/edit");
  await confirmNoCoverImage();
  await openReviewStep();
  fireEvent.click(await screen.findByRole("button", { name: "Submit for Review" }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalledTimes(1));
  expect(approveSubmittedEntry).not.toHaveBeenCalled();
});

it("Cover form: a refused approval leaves the submission in the queue", async () => {
  (submitSubmissionBatch as jest.Mock).mockResolvedValue({
    batchId: 100, status: "submitted", submissionIds: [3],
    markingSubmissionIds: [], coverSubmissionIds: [3], batch: null,
  });
  (approveSubmittedEntry as jest.Mock).mockResolvedValue({ status: "not_approved", error: "No permission." });
  openForm("/markings/7/covers/9/edit");
  await confirmNoCoverImage();
  await openReviewStep();
  fireEvent.click(await screen.findByRole("button", { name: "Submit & Approve" }));
  expect(await screen.findByText("Dashboard page")).toBeTruthy();
  expect(createSubmission).toHaveBeenCalledTimes(1);
});
