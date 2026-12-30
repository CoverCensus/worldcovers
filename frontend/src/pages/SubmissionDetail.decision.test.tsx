/** @jest-environment jsdom */
/**
 * Trello T136 on the review screen: the button that was pressed is the one
 * that says it is working; a failed decision is said beside the buttons and
 * stays; and the "comment saved" line shows only when a comment was written.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAuth } from "@/hooks/useAuth";
import { decideSubmission, getSubmission, mapApiItemToSubmission } from "@/services/submissions";
import SubmissionDetail from "./SubmissionDetail";

const mockToast = jest.fn();
jest.mock("@/hooks/useAuth", () => ({ useAuth: jest.fn() }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }) }));
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("embla-carousel-react", () => ({ __esModule: true, default: () => [jest.fn(), undefined] }));
jest.mock("@/services/letterings", () => ({ getLetterings: jest.fn().mockResolvedValue([]) }));
jest.mock("@/constants/markingEnums", () => ({ getDateFormats: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/referenceWorks", () => ({ getReferenceWorks: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/submissions", () => ({
  ...jest.requireActual("@/services/submissions"),
  getSubmission: jest.fn(),
  decideSubmission: jest.fn(),
  getDirectCatalogCodeSuggestion: jest.fn().mockResolvedValue({ catalogCode: "APMC-VT-M0001" }),
}));

const decide = decideSubmission as jest.Mock;
const button = (name: string) => screen.getByRole("button", { name });

async function openPendingSubmission() {
  (getSubmission as jest.Mock).mockResolvedValue(mapApiItemToSubmission({
    id: 4339, collection: 100, contributor: 12, status: "pending",
    submitted_data: { submission_kind: "marking", type: "TOWNMARK", state: "VT", town: "Burlington", desc: "Town marking" },
  }));
  render(<TooltipProvider><MemoryRouter initialEntries={["/submission/4339"]}>
    <Routes>
      <Route path="/submission/:id" element={<SubmissionDetail />} />
      <Route path="*" element={<div>Review queue</div>} />
    </Routes>
  </MemoryRouter></TooltipProvider>);
  await screen.findByText("Town marking");
}

beforeEach(() => {
  jest.clearAllMocks();
  (useAuth as jest.Mock).mockReturnValue({
    id: 48, username: "test-editor", role: "editor",
    assigned_collections: [{ id: 100, name: "Vermont", region: { id: 200, name: "Vermont", abbrev: "VT" } }],
  });
});

it("shows the working label on the button that was pressed, and leaves the others their names", async () => {
  decide.mockImplementation(() => new Promise(() => undefined));
  await openPendingSubmission();
  fireEvent.change(screen.getByLabelText("Comment"), { target: { value: "Not a townmark." } });

  const reject = button("Reject");
  reject.focus();
  fireEvent.click(reject);

  const rejecting = await screen.findByRole("button", { name: "Rejecting..." });
  // It stays focusable while it works (aria-disabled, not disabled), so focus is not
  // dropped and the new label is heard; a second press does nothing.
  expect(rejecting).toBe(reject);
  expect(rejecting.hasAttribute("disabled")).toBe(false);
  expect(rejecting.getAttribute("aria-disabled")).toBe("true");
  expect(rejecting.getAttribute("aria-busy")).toBe("true");
  expect(document.activeElement).toBe(rejecting);
  expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe("Rejecting...");
  fireEvent.click(rejecting);
  // Before, Reject turned the Approve button to "Submitting...".
  expect(button("Approve").hasAttribute("disabled")).toBe(true);
  expect(button("Return").hasAttribute("disabled")).toBe(true);
  expect(screen.queryByRole("button", { name: "Submitting..." })).toBeNull();
  expect(decide).toHaveBeenCalledTimes(1);
});

it("shows the status with the shared badge (T144)", async () => {
  await openPendingSubmission();
  expect(screen.getByText("Pending").className).toContain("text-blue-900");
});

it("asks for a comment beside the comment box, and puts focus there", async () => {
  await openPendingSubmission();
  fireEvent.click(button("Reject"));

  const box = screen.getByLabelText("Comment");
  expect(box.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById("submission-comment-error")?.textContent).toMatch(/comment is required/);
  expect(document.activeElement).toBe(box);
  expect(decide).not.toHaveBeenCalled();
});

it("says a decision that failed beside the buttons, not in a toast, and lets the editor try again", async () => {
  decide.mockRejectedValueOnce(new Error("Submission is not pending."));
  await openPendingSubmission();

  fireEvent.click(button("Approve"));

  const alert = await screen.findByText("The decision was not saved. Submission is not pending.");
  expect(alert.getAttribute("role")).toBe("alert");
  expect(mockToast).not.toHaveBeenCalled();
  await waitFor(() => expect(button("Approve").hasAttribute("disabled")).toBe(false));
});

it("says a comment was saved only when one was written", async () => {
  decide.mockResolvedValue({ markingId: 9 });
  await openPendingSubmission();
  fireEvent.click(button("Approve"));
  await screen.findByText("Review queue");
  expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Approved", description: undefined }));
});

it("says the comment was saved when there was one", async () => {
  decide.mockResolvedValue({ markingId: 9 });
  await openPendingSubmission();
  fireEvent.change(screen.getByLabelText("Comment"), { target: { value: "Good strike." } });
  fireEvent.click(button("Approve"));
  await screen.findByText("Review queue");
  expect(mockToast).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Approved", description: "Your comment was saved for the contributor." }),
  );
});
