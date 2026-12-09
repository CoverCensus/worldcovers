/** @jest-environment jsdom */
// Cards C6, C7 and C8 on the Marking form: optional fields folded under "Add
// more detail" for contributors only, the editor's note on a returned
// submission, and a "Sent" page after Submit.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { TestRouter } from "@/test/TestRouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import Contribute from "./Contribute";
import { createSubmission, getSubmission } from "@/services/submissions";
import { getColors } from "@/services/colors";

const mockUser = { id: 1, role: "contributor" };
let mockSignedOut = false;
// Unmocked, this hook asks the real API which site it is on, and the open request keeps Jest alive.
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => (mockSignedOut ? null : mockUser) }));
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
jest.mock("@/services/referenceWorks", () => ({
  ...jest.requireActual("@/services/referenceWorks"), getReferenceWorks: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/citations", () => ({ listCitationsForSubject: jest.fn().mockResolvedValue([]) }));

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = jest.fn();
});
beforeEach(() => {
  jest.clearAllMocks();
  mockUser.role = "contributor";
  mockSignedOut = false;
});

function open(path: string) {
  return render(<TooltipProvider><TestRouter initialEntries={[path]}><Routes>
    <Route path="/contribute" element={<Contribute />} />
  </Routes></TestRouter></TooltipProvider>);
}

// A draft that passes every required-field check, with nothing in the folded section.
function resumeDraft(extra: Record<string, unknown> = {}, status = "draft", reviewNotes: string | null = null) {
  (getSubmission as jest.Mock).mockResolvedValue({ id: 3, status, reviewNotes, submittedData: {
    state: "VA", town: "Richmond", type: "TOWNMARK", inscription_txt: "RICHMOND",
    is_manuscript: true, no_marking_image: true, submission_kind: "marking", ...extra,
  } });
  return open("/contribute?edit=3");
}

const byId = (id: string) => document.getElementById(id) as HTMLElement;
const moreDetail = () => document.getElementById("more-detail") as HTMLDetailsElement;

it("C8: a contributor sees the picture first and the optional fields folded; required fields never fold", async () => {
  open("/contribute");
  await screen.findByRole("button", { name: /save as draft/i }, { timeout: 5000 });

  expect(moreDetail().open).toBe(false);
  expect(screen.getByText("Add more detail").closest("summary")).toBeTruthy();
  for (const optional of ["width-mm", "color", "description", "contributor-comment"]) {
    expect(moreDetail().contains(byId(optional))).toBe(true);
  }
  for (const required of ["marking-images-zone", "marking-type", "state", "town", "inscription-text", "shape"]) {
    expect(moreDetail().contains(byId(required))).toBe(false);
  }
  // The picture comes before the first other field.
  expect(byId("marking-images-zone").compareDocumentPosition(byId("marking-type")) & Node.DOCUMENT_POSITION_FOLLOWING)
    .toBeTruthy();
});

it("C8: an editor sees the form unchanged, with nothing folded", async () => {
  mockUser.role = "editor";
  open("/contribute");
  await screen.findByRole("button", { name: /save as draft/i }, { timeout: 5000 });
  expect(moreDetail()).toBeNull();
  expect(byId("marking-type").compareDocumentPosition(byId("marking-images-zone")) & Node.DOCUMENT_POSITION_FOLLOWING)
    .toBeTruthy();
});

it("C8: an error in a folded field opens the section, and its line in the summary goes to the field, keeping what was typed", async () => {
  const user = userEvent.setup();
  // Width without height: a size error inside the folded section.
  resumeDraft({ is_manuscript: false, shape: "Oval", width_mm: "34" });
  await screen.findByRole("button", { name: /save as draft/i }, { timeout: 5000 });
  // The draft's size opened the section by itself; close it as a person would.
  await waitFor(() => expect(moreDetail().open).toBe(true));
  await user.click(screen.getByText("Add more detail"));
  await waitFor(() => expect(moreDetail().open).toBe(false));

  await user.click(screen.getByRole("button", { name: /submit new marking/i }));
  await waitFor(() => expect(moreDetail().open).toBe(true));
  // Trello T136: focus goes to the list of problems at the top; each line is a link to its field.
  const summary = await screen.findByTestId("form-error-summary");
  await waitFor(() => expect(document.activeElement).toBe(summary));
  const sizeLink = Array.from(summary.querySelectorAll("a")).find((a) => /^#(width|height)-mm$/.test(a.getAttribute("href") ?? ""));
  await user.click(sizeLink as HTMLAnchorElement);
  await waitFor(() => expect(document.activeElement?.id).toMatch(/^(width|height)-mm$/));
  expect((byId("width-mm") as HTMLInputElement).value).toBe("34");
  expect(createSubmission).not.toHaveBeenCalled();
});

it("C7: a returned submission shows the editor's note above the first field", async () => {
  resumeDraft({}, "needs_revision", "Please add the year the marking was used.");
  const note = await screen.findByText("Please add the year the marking was used.", undefined, { timeout: 5000 });
  expect(screen.getByText("Editor requested changes")).toBeTruthy();
  expect(note.compareDocumentPosition(byId("marking-images-zone")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("C6: Submit shows what was sent, what happens next and where to follow it, without a leave prompt", async () => {
  (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 3 });
  const user = userEvent.setup();
  resumeDraft();
  await screen.findByRole("button", { name: /save as draft/i }, { timeout: 5000 });
  await user.type(byId("inscription-text"), " PAID");
  await user.click(screen.getByRole("button", { name: /submit new marking/i }));

  expect(await screen.findByRole("heading", { level: 1, name: "Sent for review" })).toBeTruthy();
  expect(screen.getByText(/Townmark "RICHMOND PAID", Richmond, Virginia/)).toBeTruthy();
  expect(screen.getByText(/An editor for Virginia checks it/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "View this submission" }).getAttribute("href")).toBe("/submission/3");
  expect(screen.getByRole("link", { name: "Go to My Submissions" })).toBeTruthy();
  expect(screen.queryByRole("alertdialog")).toBeNull();

  // "Submit another" opens a fresh, empty form.
  await user.click(screen.getByRole("link", { name: "Submit another Marking" }));
  await screen.findByRole("button", { name: /save as draft/i }, { timeout: 5000 });
  expect((byId("inscription-text") as HTMLTextAreaElement).value).toBe("");
});

it("C8: a contributor's colour is not filled in by itself; nothing is sent unless they choose one", async () => {
  (getColors as jest.Mock).mockResolvedValue([{ id: 5, name: "Black", value: "" }, { id: 6, name: "Red", value: "" }]);
  (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 3 });
  const user = userEvent.setup();
  resumeDraft();
  await screen.findByRole("button", { name: /save as draft/i }, { timeout: 5000 });
  await waitFor(() => expect(getColors).toHaveBeenCalled());
  expect(byId("color").textContent).toBe("Not specified");

  await user.click(screen.getByRole("button", { name: /submit new marking/i }));
  await screen.findByRole("heading", { level: 1, name: "Sent for review" });
  const body = (createSubmission as jest.Mock).mock.calls[0][0];
  expect(body.color).toBe("");
  expect(body.color_id).toBeUndefined();
});

it("ties a field's error to the field, so a screen reader hears it on focus", async () => {
  const user = userEvent.setup();
  resumeDraft({ town: "" });
  await screen.findByRole("button", { name: /save as draft/i }, { timeout: 5000 });
  expect(byId("town").getAttribute("aria-invalid")).toBeNull();

  await user.click(screen.getByRole("button", { name: /submit new marking/i }));
  await waitFor(() => expect(byId("town").getAttribute("aria-invalid")).toBe("true"));
  const describedBy = byId("town").getAttribute("aria-describedby")!.split(" ");
  expect(describedBy).toContain("town-error");
  // Every id it names is on the page.
  for (const id of describedBy) expect(document.getElementById(id)).toBeTruthy();
  expect(byId("town-error").textContent).toBe("Town/City is required");
});

// T142: the form can outlive the session (the gate keeps it while a check is in
// flight). Its own sign-in prompt must say which page to come back to.
it("the form's own Sign in prompt hands the sign-in page this page as the destination", async () => {
  mockSignedOut = true;
  function SignInPage() {
    const from = (useLocation().state as { from?: { pathname?: string } } | null)?.from;
    return <p>Sign in page, from {from?.pathname}</p>;
  }
  const user = userEvent.setup();
  render(<TooltipProvider><TestRouter initialEntries={["/contribute"]}><Routes>
    <Route path="/contribute" element={<Contribute />} />
    <Route path="/auth" element={<SignInPage />} />
  </Routes></TestRouter></TooltipProvider>);

  await user.click(await screen.findByRole("button", { name: "Sign in" }, { timeout: 5000 }));

  expect(await screen.findByText("Sign in page, from /contribute")).toBeTruthy();
});
