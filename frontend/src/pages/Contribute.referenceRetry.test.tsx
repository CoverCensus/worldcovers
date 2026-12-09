/** @jest-environment jsdom */
// A failed load of the Reference Works list must not trap a half-filled
// Marking form: it offers Retry in place, and it blocks saving only when the
// entry actually cites a Reference Work.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { TestRouter } from "@/test/TestRouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import Contribute from "./Contribute";
import { createSubmission, getSubmission } from "@/services/submissions";
import { getReferenceWorks } from "@/services/referenceWorks";

const mockToast = jest.fn();
// Unmocked, this hook asks the real API which site it is on, and the open request keeps Jest alive.
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ id: 1, role: "contributor" }) }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }) }));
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
jest.mock("@/services/referenceWorks", () => ({
  ...jest.requireActual("@/services/referenceWorks"), getReferenceWorks: jest.fn(),
}));
jest.mock("@/services/citations", () => ({ listCitationsForSubject: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/markings", () => ({
  ...jest.requireActual("@/services/markings"),
  getMarkingByIdRaw: jest.fn(),
  routingStateFromMarkingRecord: () => "VA",
  getMarkingById: jest.fn().mockResolvedValue({ id: 7, state: "Virginia", stateAbbrev: "VA" }),
  getMarkingCovers: jest.fn().mockResolvedValue({ covers: [] }),
  getImagesForSubject: jest.fn().mockResolvedValue([]),
  normalizeImageUrl: (value: string) => value,
}));

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.matchMedia = () =>
    ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
  global.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver;
  Element.prototype.scrollIntoView = jest.fn();
});

beforeEach(() => {
  jest.clearAllMocks();
});

const work = { id: 5, title: "Virginia Postal History", author: "", publisher: "", publicationYear: null };

// A draft with the fields a save needs, so Save as Draft reaches the server call.
function resumeDraft(referenceWorkIds: number[] = []) {
  (getSubmission as jest.Mock).mockResolvedValue({ id: 1, status: "draft", submittedData: {
    state: "VA", type: "TOWNMARK", submission_kind: "marking", parent_marking_id: 7,
    reference_work_ids: referenceWorkIds,
  } });
  (createSubmission as jest.Mock).mockResolvedValue({ id: 1 });
  return render(<TooltipProvider><TestRouter initialEntries={["/contribute?edit=1"]}><Routes>
    <Route path="/contribute" element={<Contribute />} />
    <Route path="/dashboard" element={<div>Dashboard</div>} />
  </Routes></TestRouter></TooltipProvider>);
}

it("offers Retry after a failed load, and still saves an entry with no citation", async () => {
  (getReferenceWorks as jest.Mock).mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue([work]);
  const user = userEvent.setup();
  resumeDraft();
  await screen.findByRole("button", { name: /save as draft/i }, { timeout: 5000 });
  const retry = await screen.findByRole("button", { name: "Retry" });
  expect(screen.getByText(/You can still save an entry that cites no Reference Work/)).toBeTruthy();

  await user.click(retry);
  await waitFor(() => expect(screen.queryByRole("button", { name: "Retry" })).toBeNull());
  expect(getReferenceWorks).toHaveBeenCalledTimes(2);
  // Retry is gone, so keyboard focus moves to the list it was for.
  expect(document.activeElement?.textContent).toContain("Select reference works");
});

it("saves a draft that cites nothing while the list is still failing", async () => {
  (getReferenceWorks as jest.Mock).mockRejectedValue(new Error("Network Error"));
  const user = userEvent.setup();
  resumeDraft();
  await screen.findByRole("button", { name: "Retry" }, { timeout: 5000 });
  await user.click(screen.getByRole("button", { name: /save as draft/i }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalled());
});

it("does not save an entry whose citations could not be loaded", async () => {
  (getReferenceWorks as jest.Mock).mockRejectedValue(new Error("Network Error"));
  const user = userEvent.setup();
  resumeDraft([5]);
  await screen.findByRole("button", { name: "Retry" }, { timeout: 5000 });
  expect(screen.getByText(/cannot be saved until its Reference Works have loaded/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /save as draft/i }));
  // Said in the summary at the top of the form, as a link to Reference Works (Trello T136).
  const problem = await screen.findByRole("link", { name: /^Citations are not ready\./ });
  expect(problem.getAttribute("href")).toBe("#marking-reference-works");
  expect(createSubmission).not.toHaveBeenCalled();

  // The line is worked out from the form as it is now: once Retry loads the works it leaves,
  // without waiting for another send.
  (getReferenceWorks as jest.Mock).mockResolvedValue([{ ...work, id: 5 }]);
  await user.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByRole("link", { name: /^Citations are not ready\./ })).toBeNull());
  expect(screen.queryByTestId("form-error-summary")).toBeNull();
});

it("says so, without offering Retry, when a cited Reference Work is no longer in the list", async () => {
  (getReferenceWorks as jest.Mock).mockResolvedValue([work]);
  const user = userEvent.setup();
  resumeDraft([99]);
  const missing = /A Reference Work cited by this entry is no longer in the list of Reference Works/;
  expect(await screen.findByText(missing, undefined, { timeout: 5000 })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();

  await user.click(screen.getByRole("button", { name: /save as draft/i }));
  const summary = (await screen.findByTestId("form-error-summary")).textContent ?? "";
  expect(summary).toContain("Citations are not ready");
  expect(summary).toMatch(missing);
  expect(summary).not.toContain("Retry");
  expect(createSubmission).not.toHaveBeenCalled();
});
