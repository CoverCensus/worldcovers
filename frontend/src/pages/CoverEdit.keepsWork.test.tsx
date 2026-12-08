/** @jest-environment jsdom */
// The Cover form asks before unsaved input is lost, like the Marking form
// (hooks/useUnsavedChangesGuard), and names the page in its one H1.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, Route, Routes } from "react-router-dom";
import { TestRouter } from "@/test/TestRouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import CoverEdit from "./CoverEdit";
import { createSubmission } from "@/services/submissions";

jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ id: 1, role: "contributor" }) }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock("@/services/submissions", () => ({ getSubmission: jest.fn(), createSubmission: jest.fn() }));
jest.mock("@/services/referenceWorks", () => ({
  ...jest.requireActual("@/services/referenceWorks"), getReferenceWorks: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/citations", () => ({ listCitationsForSubject: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/covers", () => ({ getCoverById: jest.fn() }));
jest.mock("@/services/markings", () => ({
  ...jest.requireActual("@/services/markings"),
  getMarkingCovers: jest.fn().mockResolvedValue({ covers: [] }),
  routingStateFromMarkingRecord: () => "VA",
  getMarkingById: jest.fn().mockResolvedValue({ id: 7, state: "Virginia", stateAbbrev: "VA", town: "Richmond" }),
  getImagesForSubject: jest.fn().mockResolvedValue([]),
  normalizeImageUrl: (value: string) => value,
}));

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.scrollIntoView = jest.fn();
});

function openNewCover() {
  render(<TooltipProvider><TestRouter initialEntries={["/record/7/cover/new"]}><Routes>
    <Route path="/record/:id/cover/new" element={<><Link to="/search">Leave by a link</Link><CoverEdit /></>} />
    <Route path="/search" element={<div>Catalog</div>} />
    <Route path="/record/:id" element={<div>Marking page</div>} />
  </Routes></TestRouter></TooltipProvider>);
}

it("names the page in its only H1", async () => {
  openNewCover();
  const h1 = await screen.findByRole("heading", { level: 1 });
  expect(h1.textContent).toBe("Submit new cover");
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(screen.queryAllByRole("heading", { level: 3 })).toHaveLength(0);
});

it("leaves an untouched form without asking", async () => {
  const user = userEvent.setup();
  openNewCover();
  await user.click(await screen.findByRole("link", { name: "Leave by a link" }));
  expect(await screen.findByText("Catalog")).toBeTruthy();
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("asks before leaving with input, and keeps the input on Stay", async () => {
  const user = userEvent.setup();
  openNewCover();
  await user.type(await screen.findByLabelText("Description"), "Front of envelope");
  await user.click(screen.getByRole("link", { name: "Leave by a link" }));
  expect(await screen.findByRole("alertdialog", { name: "Leave this page?" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Stay on this page" }));
  expect((screen.getByLabelText("Description") as HTMLTextAreaElement).value).toBe("Front of envelope");
});

it("does not ask after Save as Draft succeeds", async () => {
  (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 3 });
  const user = userEvent.setup();
  openNewCover();
  await user.type(await screen.findByLabelText("Description"), "Front of envelope");
  await user.click(screen.getByRole("button", { name: /save as draft/i }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalled());
  expect(await screen.findByText("Marking page")).toBeTruthy();
  expect(screen.queryByRole("alertdialog")).toBeNull();
});
