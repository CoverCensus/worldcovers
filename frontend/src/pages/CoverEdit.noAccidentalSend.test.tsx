/** @jest-environment jsdom */
// The Cover form is sent only on purpose: Enter in a one-line box must not
// send it, and a second click while the first send is still looking up where
// the Cover belongs must not send it again.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { TestRouter } from "@/test/TestRouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import CoverEdit from "./CoverEdit";
import { createSubmission } from "@/services/submissions";
import { resolveMarkingRoutingState, routingStateFromMarkingRecord } from "@/services/markings";
import { REQUEST_MESSAGES } from "@/lib/requestMessage";
import { UNCERTAIN_WRITE_CODE } from "@/lib/uncertainWrite";

const mockToast = jest.fn();
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ id: 1, role: "contributor" }) }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }) }));
jest.mock("@/services/submissions", () => ({ getSubmission: jest.fn(), createSubmission: jest.fn() }));
jest.mock("@/services/referenceWorks", () => ({
  ...jest.requireActual("@/services/referenceWorks"), getReferenceWorks: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/citations", () => ({ listCitationsForSubject: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/covers", () => ({ getCoverById: jest.fn() }));
jest.mock("@/services/markings", () => ({
  ...jest.requireActual("@/services/markings"),
  getMarkingCovers: jest.fn().mockResolvedValue({ covers: [] }),
  routingStateFromMarkingRecord: jest.fn(),
  resolveMarkingRoutingState: jest.fn(),
  getMarkingById: jest.fn().mockResolvedValue({ id: 7, state: "Virginia", stateAbbrev: "VA", town: "Richmond" }),
  getImagesForSubject: jest.fn().mockResolvedValue([]),
  normalizeImageUrl: (value: string) => value,
}));
// jsdom cannot decode pictures; the shape and resolution hints are covered elsewhere.
jest.mock("@/lib/imageShape", () => ({ looksLikeWrongKind: () => false, measureImageFile: jest.fn().mockResolvedValue(null) }));
jest.mock("@/lib/imageResolution", () => ({ isBelowPreferredImageDpi: () => false, measureImageDpi: jest.fn().mockResolvedValue(null) }));

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = jest.fn();
  URL.createObjectURL = () => "blob:preview";
  URL.revokeObjectURL = () => {};
});

beforeEach(() => {
  jest.clearAllMocks();
  (routingStateFromMarkingRecord as jest.Mock).mockReturnValue("VA");
  (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 3 });
});

async function openCover() {
  const view = render(<TooltipProvider><TestRouter initialEntries={["/record/7/cover/new"]}><Routes>
    <Route path="/record/:id/cover/new" element={<CoverEdit />} />
    <Route path="/record/:id" element={<div>Marking page</div>} />
  </Routes></TestRouter></TooltipProvider>);
  const draft = await screen.findByRole("button", { name: /save as draft/i });
  return { ...view, draft };
}

it("does not send the form when Enter is pressed in a caption", async () => {
  const user = userEvent.setup();
  const { container } = await openCover();
  fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
    target: { files: [new File(["png"], "front.png", { type: "image/png" })] },
  });
  const caption = (await screen.findByLabelText("Caption (optional)")) as HTMLInputElement;
  await user.type(caption, "Front{Enter}");

  expect(caption.value).toBe("Front");
  // Neither a request nor the "fix these fields" pass of a real Submit.
  expect(createSubmission).not.toHaveBeenCalled();
  expect(mockToast).not.toHaveBeenCalled();
  expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
});

it("sends once when a second click comes while the first is still being prepared", async () => {
  // The marking's state is not known yet, so the send first asks the server
  // for it; the buttons used to stay live during that wait.
  (routingStateFromMarkingRecord as jest.Mock).mockReturnValue("");
  let answer: (state: string) => void = () => {};
  (resolveMarkingRoutingState as jest.Mock).mockImplementation(
    () => new Promise<string>((resolve) => { answer = resolve; }),
  );
  const { draft } = await openCover();
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Front of envelope" } });

  fireEvent.click(draft);
  await waitFor(() => expect(resolveMarkingRoutingState).toHaveBeenCalled());
  fireEvent.click(draft);
  await act(async () => { answer("VA"); });

  await waitFor(() => expect(createSubmission).toHaveBeenCalled());
  expect(createSubmission).toHaveBeenCalledTimes(1);
  expect(resolveMarkingRoutingState).toHaveBeenCalledTimes(1);
});

it("says so when preparing the send fails, and lets the person try again", async () => {
  (routingStateFromMarkingRecord as jest.Mock).mockReturnValue("");
  (resolveMarkingRoutingState as jest.Mock).mockRejectedValueOnce(new Error(REQUEST_MESSAGES.noConnection)).mockResolvedValue("VA");
  const { draft } = await openCover();
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Front of envelope" } });

  fireEvent.click(draft);
  // In the summary at the top of the form (Trello T136); a toast was the only place before.
  const failed = (await screen.findByTestId("form-error-summary")).textContent ?? "";
  expect(failed).toContain("Could not save draft");
  // The reason the failed call gave is shown as it is; the stub borrows the
  // shared client's no-connection sentence (Trello T139).
  expect(failed).toContain(REQUEST_MESSAGES.noConnection);
  expect(createSubmission).not.toHaveBeenCalled();

  await waitFor(() => expect((draft as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(draft);
  await waitFor(() => expect(createSubmission).toHaveBeenCalledTimes(1));
});

it("does not invite a second send when the first one got no answer", async () => {
  (createSubmission as jest.Mock).mockRejectedValue(Object.assign(new Error("no answer"), { code: UNCERTAIN_WRITE_CODE }));
  const { draft } = await openCover();
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Front of envelope" } });
  fireEvent.click(draft);
  // The words the person is shown, at the top of the form: where to look, and no "try again".
  const shown = (await screen.findByTestId("form-error-summary")).textContent ?? "";
  expect(shown).toContain("Check before sending again");
  expect(shown).toMatch(/may or may not have been sent/);
  expect(shown).toMatch(/My Submissions/);
  expect(shown).not.toMatch(/try again|could not/i);
});

it("puts what the server said about a field beside that field and in the list at the top", async () => {
  // Trello T136. The shared client keeps the server's per-field messages on the rejected error.
  (createSubmission as jest.Mock).mockRejectedValue(
    Object.assign(new Error("Choose one of the listed Cover types."), {
      status: 400, fieldErrors: { type: "Choose one of the listed Cover types." },
    }),
  );
  const { draft } = await openCover();
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Front of envelope" } });
  fireEvent.click(draft);

  const summary = await screen.findByTestId("form-error-summary");
  await waitFor(() => expect(document.activeElement).toBe(summary));
  const link = screen.getByRole("link", { name: "Choose one of the listed Cover types." });
  expect(link.getAttribute("href")).toBe("#cover-type");
  expect(document.getElementById("cover-type-error")?.textContent).toBe("Choose one of the listed Cover types.");
});

it("shows the working label on Save as Draft when that is what was pressed, and leaves Submit its name", async () => {
  // Trello T136: any send used to turn the Submit button to "Saving...".
  (createSubmission as jest.Mock).mockImplementation(() => new Promise(() => {}));
  const { draft } = await openCover();
  fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Front of envelope" } });
  fireEvent.click(draft);
  const saving = await screen.findByRole("button", { name: "Saving draft..." });
  expect(saving).toBe(draft);
  expect(screen.getByRole("button", { name: "Submit Cover" }).hasAttribute("disabled")).toBe(true);
  expect(screen.queryByRole("button", { name: "Saving..." })).toBeNull();
});
