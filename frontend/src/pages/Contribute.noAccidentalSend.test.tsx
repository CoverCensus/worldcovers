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
  // In the summary at the top of the form, which stays until dismissed (Trello T136).
  const shown = (await screen.findByTestId("form-error-summary")).textContent ?? "";
  expect(shown).toContain("Check before sending again");
  expect(shown).toMatch(/My Submissions/);
});

// Deleting the draft writes to the same draft a send does, so the two share
// the lock. Both clicks land before the page has redrawn anything as busy.
it("does not even ask about deleting the draft while a send is going", async () => {
  (createSubmission as jest.Mock).mockImplementation(() => new Promise(() => {}));
  const draft = await resumeDraft();
  const remove = screen.getByRole("button", { name: "Delete Draft" });

  act(() => {
    draft.click();
    remove.click();
  });
  await waitFor(() => expect(createSubmission).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(deleteOwnSubmission).not.toHaveBeenCalled();
});

it("does not send while the draft is being deleted", async () => {
  (deleteOwnSubmission as jest.Mock).mockImplementation(() => new Promise(() => {}));
  const user = userEvent.setup();
  const draft = await resumeDraft();
  await user.click(screen.getByRole("button", { name: "Delete Draft" }));
  // The question's own button: a verb and its object, not "OK".
  await user.click(await screen.findByRole("button", { name: "Delete draft" }));
  await waitFor(() => expect(deleteOwnSubmission).toHaveBeenCalledTimes(1));

  act(() => {
    draft.click();
  });
  expect(createSubmission).not.toHaveBeenCalled();
  // The Submit button does not claim a send is going.
  expect(screen.queryByRole("button", { name: "Submitting..." })).toBeNull();
});

it("puts what the server said about a field beside that field and in the list at the top", async () => {
  // Trello T136. The shared client keeps the server's per-field messages on the rejected error.
  (createSubmission as jest.Mock).mockRejectedValue(
    Object.assign(new Error("Enter the town as it is spelled on the marking."), {
      status: 400, fieldErrors: { town: "Enter the town as it is spelled on the marking." },
    }),
  );
  const user = userEvent.setup();
  await user.click(await resumeDraft());

  const summary = await screen.findByTestId("form-error-summary");
  await waitFor(() => expect(document.activeElement).toBe(summary));
  const link = screen.getByRole("link", { name: "Enter the town as it is spelled on the marking." });
  expect(link.getAttribute("href")).toBe("#town");
  expect(document.getElementById("town-error")?.textContent).toBe("Enter the town as it is spelled on the marking.");
  expect(document.getElementById("town")?.getAttribute("aria-invalid")).toBe("true");
});

it("says a failed send at the top of the form when it is about no field", async () => {
  (createSubmission as jest.Mock).mockRejectedValue(Object.assign(new Error("Draft not found or not editable."), { status: 400 }));
  const user = userEvent.setup();
  await user.click(await resumeDraft());
  const summary = await screen.findByTestId("form-error-summary");
  expect(summary.textContent).toContain("The draft was not saved. Draft not found or not editable.");
  // It stays until dismissed; a toast is not the only place, or any place.
  expect(mockToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: "destructive" }));
  await user.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByTestId("form-error-summary")).toBeNull();
});

it("shows the working label on Save as Draft when that is what was pressed, and leaves Submit its name", async () => {
  // Trello T136: Save as Draft used to turn the Submit button to "Submitting...".
  (createSubmission as jest.Mock).mockImplementation(() => new Promise(() => {}));
  const draft = await resumeDraft();
  const submitName = (screen.getByRole("button", { name: /^submit/i }) as HTMLButtonElement).textContent;
  act(() => {
    draft.click();
  });
  const saving = await screen.findByRole("button", { name: "Saving draft..." });
  expect(saving).toBe(draft);
  expect(screen.queryByRole("button", { name: "Submitting..." })).toBeNull();
  // The pressed button stays focusable while it works, and says it is busy.
  expect(saving.hasAttribute("disabled")).toBe(false);
  expect(saving.getAttribute("aria-busy")).toBe("true");
  expect(screen.getByRole("button", { name: submitName as string }).hasAttribute("disabled")).toBe(true);
});

it("shows the server's citation message against Reference Works, and never a raw field name", async () => {
  (createSubmission as jest.Mock).mockRejectedValue(
    Object.assign(new Error("Use a list of Citation details."), {
      status: 400,
      fieldErrors: { reference_work_details: "Use a list of Citation details.", mystery_field: "That value is not allowed." },
    }),
  );
  const user = userEvent.setup();
  await user.click(await resumeDraft());

  const link = await screen.findByRole("link", { name: "Reference Works: Use a list of Citation details." });
  expect(link.getAttribute("href")).toBe("#marking-reference-works");
  const shown = screen.getByTestId("form-error-summary").textContent ?? "";
  expect(shown).toContain("That value is not allowed.");
  expect(shown).not.toMatch(/reference_work_details|mystery_field/);
});

it("shows the working label on Delete Draft while it deletes, and leaves Submit its name", async () => {
  // Trello T136: delete holds the send lock, but it is not a send, so Submit must not say "Submitting...".
  (deleteOwnSubmission as jest.Mock).mockImplementation(() => new Promise(() => {}));
  const user = userEvent.setup();
  await resumeDraft();
  const submitName = (screen.getByRole("button", { name: /^submit/i }) as HTMLButtonElement).textContent as string;
  await user.click(screen.getByRole("button", { name: "Delete Draft" }));
  await user.click(await screen.findByRole("button", { name: "Delete draft" }));

  const deleting = await screen.findByRole("button", { name: "Deleting..." });
  expect(deleting.getAttribute("aria-busy")).toBe("true");
  expect(deleting.hasAttribute("disabled")).toBe(false);
  expect(screen.getByRole("button", { name: submitName }).hasAttribute("disabled")).toBe(true);
  expect(screen.queryByRole("button", { name: "Submitting..." })).toBeNull();
});
