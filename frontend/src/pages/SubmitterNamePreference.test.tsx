/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import SubmissionWorkflow from "./SubmissionWorkflow";
import { createSubmission, getSubmission } from "@/services/submissions";
import { getMarkingByIdRaw, getMarkingCovers } from "@/services/markings";
import { getCoverById } from "@/services/covers";

jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ id: 1, role: "contributor" }) }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock("@/services/colors", () => ({ getColors: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/similarEntries", () => ({ getSimilarMarkings: jest.fn().mockResolvedValue({ rows: [], matchCount: 0, relatedCount: 0 }) }));
jest.mock("@/services/shapes", () => ({ getShapes: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/postOffices", () => ({ getPostOffices: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/regions", () => ({ getRegions: jest.fn().mockResolvedValue([{ value: "VA", label: "Virginia" }]) }));
jest.mock("@/services/letterings", () => ({ getLetterings: jest.fn().mockResolvedValue([]) }));
jest.mock("@/constants/markingEnums", () => ({ getDateFormats: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/submissions", () => ({
  getSubmission: jest.fn(), createSubmission: jest.fn(),
  listSubmissions: jest.fn().mockResolvedValue({ items: [] }),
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
  getCoverMarkingsByCover: jest.fn().mockResolvedValue({ links: [], error: null }),
  routingStateFromMarkingRecord: () => "VA",
  getMarkingById: jest.fn().mockResolvedValue({ id: 7, state: "Virginia", stateAbbrev: "VA" }),
  getImagesForSubject: jest.fn().mockResolvedValue([]),
  normalizeImageUrl: (value: string) => value,
}));

const preferenceLabel = "Would you like your name to display as the submitter?";
const preservedMessage = "The original Contributor's public-name preference will stay unchanged.";
beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
beforeEach(() => {
  jest.clearAllMocks();
  (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 1 });
});

function openForm(path: string) {
  render(<TooltipProvider><MemoryRouter initialEntries={[path]}><Routes>
    <Route path="/contribute" element={<SubmissionWorkflow />} />
    <Route path="/edit/:id" element={<SubmissionWorkflow />} />
    <Route path="/markings/:id/covers/new" element={<SubmissionWorkflow />} />
    <Route path="/markings/:id/covers/:coverId/edit" element={<SubmissionWorkflow />} />
    <Route path="/dashboard" element={<div>Saved</div>} />
    <Route path="/record/:id" element={<div>Saved</div>} />
    <Route path="/record/:id/cover/:coverId" element={<div>Saved</div>} />
  </Routes></MemoryRouter></TooltipProvider>);
}

it.each([
  ["Marking", false, false], ["Marking", false, true],
  ["Marking", true, false], ["Marking", true, true],
  ["Cover", false, false], ["Cover", false, true],
  ["Cover", true, false], ["Cover", true, true],
])("%s edit: creator=%s, resumed draft=%s", async (kind, isCreator, resumed) => {
  (getMarkingByIdRaw as jest.Mock).mockResolvedValue({
    id: 7, state: "VA", town: "Richmond", type: "TOWNMARK", is_manuscript: true,
    images: [], citations: [], display_submitter_name: false, can_change_submitter_name: isCreator,
  });
  const cover = {
    id: 9, type: "FC", datesSeen: [], description: "Ready",
    displaySubmitterName: false, canChangeSubmitterName: isCreator,
  };
  (getMarkingCovers as jest.Mock).mockResolvedValue({ covers: [{ id: 1, coverDetails: cover }] });
  (getCoverById as jest.Mock).mockResolvedValue(cover);
  (getSubmission as jest.Mock).mockResolvedValue({ id: 1, status: "draft", submittedData: {
    state: "VA", town: "Richmond", type: kind === "Cover" ? "FC" : "TOWNMARK",
    submission_kind: kind === "Cover" ? "cover" : "marking",
    parent_marking_id: 7, is_manuscript: true, description: "Ready",
    ...(kind === "Cover" ? { edit_cover_id: 9 } : { edit_marking_id: 7 }),
    // An old draft can still carry the other Contributor's checkbox value.
    display_submitter_name: false,
  } });
  const path = kind === "Cover"
    ? resumed ? "/markings/7/covers/new?edit=1" : "/markings/7/covers/9/edit"
    : resumed ? "/contribute?edit=1" : "/edit/7";
  openForm(path);
  if (isCreator) {
    const group = await screen.findByRole("group", { name: preferenceLabel });
    const yesRadio = within(group).getByRole("radio", { name: "Yes" }) as HTMLInputElement;
    const noRadio = within(group).getByRole("radio", { name: "No" }) as HTMLInputElement;
    expect(noRadio.checked).toBe(true);
    expect(yesRadio.checked).toBe(false);
    fireEvent.click(yesRadio);
  } else {
    await screen.findByText(preservedMessage);
    expect(screen.queryByRole("group", { name: preferenceLabel })).toBeNull();
  }
  fireEvent.click(await screen.findByRole("button", { name: /save draft/i }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalled());
  const payload = (createSubmission as jest.Mock).mock.calls[0][0];
  if (payload instanceof FormData) {
    expect(payload.get("display_submitter_name")).toBe(isCreator ? "true" : null);
  } else {
    expect(payload.display_submitter_name).toBe(isCreator ? true : undefined);
  }
});

it.each(["Marking", "Cover"])("keeps opt-in on new %s drafts", async (kind) => {
  (getMarkingCovers as jest.Mock).mockResolvedValue({ covers: [] });
  (getSubmission as jest.Mock).mockResolvedValue({ id: 1, status: "draft", submittedData: {
    state: "VA", town: "Richmond", type: kind === "Cover" ? "FC" : "TOWNMARK",
    submission_kind: kind === "Cover" ? "cover" : "marking", parent_marking_id: 7,
  } });
  openForm(kind === "Cover" ? "/markings/7/covers/new?edit=1" : "/contribute?edit=1");
  const group = await screen.findByRole("group", { name: preferenceLabel });
  fireEvent.click(within(group).getByRole("radio", { name: "Yes" }));
  fireEvent.click(await screen.findByRole("button", { name: /save draft/i }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalled());
  const payload = (createSubmission as jest.Mock).mock.calls[0][0];
  expect(payload instanceof FormData ? payload.get("display_submitter_name") : payload.display_submitter_name)
    .toBe(payload instanceof FormData ? "true" : true);
});

it.each(["Marking", "Cover"])("defaults to No on fresh new %s form and allows opting in with Yes", async (kind) => {
  (getMarkingCovers as jest.Mock).mockResolvedValue({ covers: [] });
  openForm(kind === "Cover" ? "/contribute" : "/contribute?step=markings");
  const group = await screen.findByRole("group", { name: preferenceLabel });
  const yesRadio = within(group).getByRole("radio", { name: "Yes" }) as HTMLInputElement;
  const noRadio = within(group).getByRole("radio", { name: "No" }) as HTMLInputElement;
  expect(yesRadio.checked).toBe(false);
  expect(noRadio.checked).toBe(true);

  fireEvent.click(yesRadio);
  expect(yesRadio.checked).toBe(true);
  fireEvent.click(await screen.findByRole("button", { name: /save draft/i }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalled());
  const payload = (createSubmission as jest.Mock).mock.calls[0][0];
  expect(payload instanceof FormData ? payload.get("display_submitter_name") : payload.display_submitter_name)
    .toBe(payload instanceof FormData ? "true" : true);
});
