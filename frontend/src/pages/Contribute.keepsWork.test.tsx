/** @jest-environment jsdom */
// The Marking form must not silently throw work away: leaving with unsaved
// input asks first, "No image is available" asks before removing pictures, and
// Manuscript puts back what it cleared when it is unticked.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, Route, Routes } from "react-router-dom";
import { TestRouter } from "@/test/TestRouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import Contribute from "./Contribute";
import { createSubmission, getSubmission } from "@/services/submissions";

// Unmocked, this hook asks the real API which site it is on, and the open request keeps Jest alive.
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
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
jest.mock("@/services/referenceWorks", () => ({
  ...jest.requireActual("@/services/referenceWorks"), getReferenceWorks: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/citations", () => ({ listCitationsForSubject: jest.fn().mockResolvedValue([]) }));
// jsdom has no canvas; the turn itself is covered by rotateImageFile.test.ts.
jest.mock("@/lib/rotateImageFile", () => ({
  rotateImageFile: jest.fn(async () => new File(["png"], "strike-rotated.png", { type: "image/png" })),
}));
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
  // jsdom lacks these; the carousel library and cover previews call them.
  window.matchMedia = () =>
    ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
  global.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver;
  Element.prototype.scrollIntoView = jest.fn();
  URL.createObjectURL = () => "blob:preview";
  URL.revokeObjectURL = () => {};
});

function openNewMarking() {
  return render(<TooltipProvider><TestRouter initialEntries={["/contribute"]}><Routes>
    <Route path="/contribute" element={<Contribute />} />
    <Route path="/dashboard" element={<div>Dashboard</div>} />
  </Routes></TestRouter></TooltipProvider>);
}

it("asks before 'No image is available' removes a picture, and keeps it when told to", async () => {
  const { container } = openNewMarking();
  await screen.findByRole("button", { name: /save as draft/i }, { timeout: 5000 });
  fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
    target: { files: [new File(["png"], "strike.png", { type: "image/png" })] },
  });
  await screen.findByLabelText("Caption (optional)");
  const noImage = () => screen.getByRole("checkbox", { name: "No image is available to upload" });

  fireEvent.click(noImage());
  expect(await screen.findByRole("alertdialog", { name: "Remove the picture from this form?" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Keep the picture" }));
  expect(screen.getByLabelText("Caption (optional)")).toBeTruthy();
  expect(noImage().getAttribute("aria-checked")).toBe("false");

  fireEvent.click(noImage());
  fireEvent.click(await screen.findByRole("button", { name: "Remove the picture" }));
  expect(screen.queryByLabelText("Caption (optional)")).toBeNull();
  expect(noImage().getAttribute("aria-checked")).toBe("true");
});

it("puts the size back when Manuscript is ticked and then unticked", async () => {
  openNewMarking();
  await screen.findByRole("button", { name: /save as draft/i }, { timeout: 5000 });
  fireEvent.change(screen.getByLabelText("Width (mm)"), { target: { value: "34" } });
  fireEvent.change(screen.getByLabelText("Height (mm)"), { target: { value: "28" } });
  const manuscript = screen.getByRole("checkbox", { name: "Manuscript" });

  fireEvent.click(manuscript);
  expect(screen.queryByLabelText("Width (mm)")).toBeNull();

  fireEvent.click(manuscript);
  expect((screen.getByLabelText("Width (mm)") as HTMLInputElement).value).toBe("34");
  expect((screen.getByLabelText("Height (mm)") as HTMLInputElement).value).toBe("28");
});

it("asks before leaving the form once something has been entered", async () => {
  const user = userEvent.setup();
  openNewMarking();
  await screen.findByRole("button", { name: /save as draft/i }, { timeout: 5000 });
  await user.type(screen.getByLabelText("Width (mm)"), "34");

  await user.click(screen.getByRole("button", { name: "Back" }));
  expect(await screen.findByRole("alertdialog", { name: "Leave this page?" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Stay on this page" }));
  expect((screen.getByLabelText("Width (mm)") as HTMLInputElement).value).toBe("34");
});

// A draft with the fields a save needs, so Save as Draft reaches the server call.
function resumeDraft() {
  (getSubmission as jest.Mock).mockResolvedValue({ id: 1, status: "draft", submittedData: {
    state: "VA", type: "TOWNMARK", submission_kind: "marking", parent_marking_id: 7,
  } });
  return render(<TooltipProvider><TestRouter initialEntries={["/contribute?edit=1"]}><Routes>
    <Route path="/contribute" element={<><Link to="/dashboard">Leave by a link</Link><Contribute /></>} />
    <Route path="/dashboard" element={<div>Dashboard</div>} />
  </Routes></TestRouter></TooltipProvider>);
}

it("does not ask after Save as Draft succeeds", async () => {
  (createSubmission as jest.Mock).mockResolvedValue({ id: 1 });
  const user = userEvent.setup();
  resumeDraft();
  await screen.findByRole("button", { name: /save as draft/i }, { timeout: 5000 });
  await user.type(screen.getByLabelText("Width (mm)"), "34");
  await user.click(screen.getByRole("button", { name: /save as draft/i }));
  expect(await screen.findByText("Dashboard")).toBeTruthy();
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("still asks when Save as Draft failed and the person then leaves", async () => {
  (createSubmission as jest.Mock).mockRejectedValue(new Error("Server error"));
  const user = userEvent.setup();
  resumeDraft();
  await screen.findByRole("button", { name: /save as draft/i }, { timeout: 5000 });
  await user.type(screen.getByLabelText("Width (mm)"), "34");
  await user.click(screen.getByRole("button", { name: /save as draft/i }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalled());

  await user.click(screen.getByRole("link", { name: "Leave by a link" }));
  expect(await screen.findByRole("alertdialog", { name: "Leave this page?" })).toBeTruthy();
});
