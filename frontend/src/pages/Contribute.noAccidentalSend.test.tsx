/** @jest-environment jsdom */
// The Marking form is sent only on purpose: Enter in a one-line box must not
// send it (a browser clicks the form's Submit button for that key), and two
// clicks on a send button make one request.
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { TestRouter } from "@/test/TestRouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import Contribute from "./Contribute";
import { createSubmission, deleteOwnSubmission, getSubmission } from "@/services/submissions";
import { UNCERTAIN_WRITE_CODE } from "@/lib/uncertainWrite";

const mockToast = jest.fn();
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
  getSubmission: jest.fn(), createSubmission: jest.fn(), deleteOwnSubmission: jest.fn(),
  listSubmissions: jest.fn().mockResolvedValue({ items: [] }),
}));
jest.mock("@/services/referenceWorks", () => ({
  ...jest.requireActual("@/services/referenceWorks"), getReferenceWorks: jest.fn().mockResolvedValue([]),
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

// A draft with the fields a save needs, so a send reaches the server call.
async function resumeDraft() {
  (getSubmission as jest.Mock).mockResolvedValue({ id: 1, status: "draft", submittedData: {
    state: "VA", type: "TOWNMARK", submission_kind: "marking", parent_marking_id: 7,
  } });
  render(<TooltipProvider><TestRouter initialEntries={["/contribute?edit=1"]}><Routes>
    <Route path="/contribute" element={<Contribute />} />
    <Route path="/dashboard" element={<div>Dashboard</div>} />
  </Routes></TestRouter></TooltipProvider>);
  return screen.findByRole("button", { name: /save as draft/i }, { timeout: 5000 });
}

it("does not send the form when Enter is pressed in a one-line box", async () => {
  const user = userEvent.setup();
  await resumeDraft();
  const width = screen.getByLabelText("Width in millimetres") as HTMLInputElement;
  await user.type(width, "31{Enter}");

  expect(width.value).toBe("31");
  // Neither a request nor the "fix these fields" pass of a real Submit.
  expect(createSubmission).not.toHaveBeenCalled();
  expect(mockToast).not.toHaveBeenCalled();
  expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
});

it("still makes a new line when Enter is pressed in a longer box", async () => {
  const user = userEvent.setup();
  await resumeDraft();
  const comment = screen.getByLabelText(/comment for editor/i) as HTMLTextAreaElement;
  await user.type(comment, "one{Enter}two");
  expect(comment.value).toBe("one\ntwo");
  expect(createSubmission).not.toHaveBeenCalled();
});

it("makes one request when Save as Draft is clicked twice", async () => {
  let finish: (value: { id: number }) => void = () => {};
  (createSubmission as jest.Mock).mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  const draft = await resumeDraft();
  // Both clicks land before the page has redrawn the button as busy.
  act(() => {
    draft.click();
    draft.click();
  });
  await waitFor(() => expect(createSubmission).toHaveBeenCalled());
  await act(async () => { finish({ id: 1 }); });
  expect(createSubmission).toHaveBeenCalledTimes(1);
});

it("does not invite a second send when the first one got no answer", async () => {
  (createSubmission as jest.Mock).mockRejectedValue(Object.assign(new Error("no answer"), { code: UNCERTAIN_WRITE_CODE }));
  const user = userEvent.setup();
  await user.click(await resumeDraft());
  await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Check before sending again" })));
  expect(String(mockToast.mock.calls[0][0].description)).toMatch(/My Submissions/);
});

// Deleting the draft writes to the same draft a send does, so the two share
// the lock. Both clicks land before the page has redrawn anything as busy.
it("does not delete the draft while a send is going", async () => {
  const confirm = jest.spyOn(window, "confirm").mockReturnValue(true);
  (createSubmission as jest.Mock).mockImplementation(() => new Promise(() => {}));
  const draft = await resumeDraft();
  const remove = screen.getByRole("button", { name: /delete draft/i });

  act(() => {
    draft.click();
    remove.click();
  });
  await waitFor(() => expect(createSubmission).toHaveBeenCalledTimes(1));
  expect(confirm).not.toHaveBeenCalled();
  expect(deleteOwnSubmission).not.toHaveBeenCalled();
  confirm.mockRestore();
});

it("does not send while the draft is being deleted", async () => {
  const confirm = jest.spyOn(window, "confirm").mockReturnValue(true);
  (deleteOwnSubmission as jest.Mock).mockImplementation(() => new Promise(() => {}));
  const draft = await resumeDraft();
  const remove = screen.getByRole("button", { name: /delete draft/i });

  act(() => {
    remove.click();
    draft.click();
  });
  await waitFor(() => expect(deleteOwnSubmission).toHaveBeenCalledTimes(1));
  expect(createSubmission).not.toHaveBeenCalled();
  // The Submit button does not claim a send is going.
  expect(screen.queryByRole("button", { name: "Submitting..." })).toBeNull();
  confirm.mockRestore();
});
