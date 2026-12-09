/** @jest-environment jsdom */
// Trello T37 -- submit a new Marking and the Cover it came from in one go.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { TestRouter } from "@/test/TestRouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import Contribute from "./Contribute";
import { createSubmission, getSubmission } from "@/services/submissions";
import { getMarkingByIdRaw } from "@/services/markings";

// Unmocked, this hook asks the real API which site it is on, and the open request keeps Jest alive.
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ id: 1, role: "contributor" }) }));
const mockToast = jest.fn();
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
  ...jest.requireActual("@/services/referenceWorks"), getReferenceWorks: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/services/citations", () => ({ listCitationsForSubject: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/markings", () => ({
  ...jest.requireActual("@/services/markings"),
  getMarkingByIdRaw: jest.fn(),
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
  // jsdom has no object URLs; the section previews files with them.
  global.URL.createObjectURL = jest.fn(() => "blob:preview");
  global.URL.revokeObjectURL = jest.fn();
  Element.prototype.scrollIntoView = jest.fn();
  // What a Radix Select needs from the browser to open in jsdom.
  Element.prototype.hasPointerCapture = jest.fn().mockReturnValue(false);
  Element.prototype.setPointerCapture = jest.fn();
  Element.prototype.releasePointerCapture = jest.fn();
});
beforeEach(() => {
  jest.clearAllMocks();
  (createSubmission as jest.Mock).mockResolvedValue({ id: 1 });
});

function open(path: string, route: string) {
  return render(<TooltipProvider><TestRouter initialEntries={[path]}><Routes>
    <Route path={route} element={<Contribute />} />
    <Route path="/dashboard" element={<div>Saved</div>} />
  </Routes></TestRouter></TooltipProvider>);
}

const toggleName = /Also submit the Cover this marking is on/;

it("stages the Cover inside the Marking draft: fields as JSON, scan as pending_cover_image", async () => {
  // A resumed draft already carries the state a draft save needs.
  (getSubmission as jest.Mock).mockResolvedValue({ id: 1, status: "draft", submittedData: { state: "VA", submission_kind: "marking" } });
  open("/contribute?edit=1", "/contribute");
  const toggle = await screen.findByRole("checkbox", { name: toggleName }, { timeout: 5000 });
  await waitFor(() => expect(screen.getByRole("button", { name: /save as draft/i })).toBeTruthy());

  fireEvent.click(toggle);
  const scan = new File(["cover"], "whole-cover.png", { type: "image/png" });
  // The visible control is a real button now (Trello T136); the file input it opens is found by id.
  expect(screen.getByRole("button", { name: /Add cover image/i })).toBeTruthy();
  const input = document.getElementById("pending-cover-file-input") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [scan] } });
  fireEvent.change(screen.getByLabelText(/Cover description/i), { target: { value: "Richmond to Norfolk" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /Date unknown/i }));

  fireEvent.click(screen.getByRole("button", { name: /save as draft/i }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalled());
  const payload = (createSubmission as jest.Mock).mock.calls[0][0] as FormData;
  expect(payload instanceof FormData).toBe(true);
  const pc = JSON.parse(String(payload.get("pending_cover")));
  expect(pc).toMatchObject({ cover_date_unknown: true, description: "Richmond to Norfolk", type: "" });
  expect(payload.getAll("pending_cover_image").map((f) => (f as File).name)).toEqual(["whole-cover.png"]);
  expect(payload.get("drop_pending_cover")).toBeNull();
});

it("refuses a final submit whose Cover section is incomplete, before any request", async () => {
  open("/contribute", "/contribute");
  fireEvent.click(await screen.findByRole("checkbox", { name: toggleName }));
  // The marking's own required fields are empty too; both sets of errors show.
  fireEvent.click(screen.getByRole("button", { name: /^submit/i }));
  // Each problem shows twice: beside its field, and as a link in the summary at the top (Trello T136).
  await waitFor(() => expect(screen.getAllByText("Cover type is required")).toHaveLength(2));
  expect(screen.getAllByText("Add a cover date or mark it unknown")).toHaveLength(2);
  expect(screen.getAllByText("Add at least one cover image or confirm no image is available")).toHaveLength(2);
  expect(screen.getByRole("link", { name: "Cover type is required" }).getAttribute("href")).toBe("#pending-cover-type");
  expect(createSubmission).not.toHaveBeenCalled();
});

it("resumes a draft's Cover and drops it when the section is turned off", async () => {
  (getSubmission as jest.Mock).mockResolvedValue({ id: 1, status: "draft", submittedData: {
    state: "VA", submission_kind: "marking",
    pending_cover: {
      type: "ENV", cover_date_unknown: false, cover_date_year: "1851", cover_date_month: "", cover_date_day: "",
      is_institutional: false, is_backstamp: true, description: "Saved cover",
      image_metas: [{ storage_filename: "va/saved.png" }],
    },
  } });
  open("/contribute?edit=1", "/contribute");
  const toggle = await screen.findByRole("checkbox", { name: toggleName }, { timeout: 5000 });
  // Radix renders the checkbox as a button with aria-checked; "false" is truthy, so compare the string.
  await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
  expect(screen.getByDisplayValue("Saved cover")).toBeTruthy();
  expect(screen.getByAltText("Saved cover image")).toBeTruthy();

  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole("button", { name: /save as draft/i }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalled());
  const payload = (createSubmission as jest.Mock).mock.calls[0][0];
  const dropped = payload instanceof FormData ? payload.get("drop_pending_cover") : payload.drop_pending_cover;
  expect(String(dropped)).toBe("true");
});

it("has no Cover section on a Marking edit", async () => {
  (getMarkingByIdRaw as jest.Mock).mockResolvedValue({
    id: 7, state: "VA", town: "Richmond", type: "TOWNMARK", images: [], citations: [],
  });
  open("/edit/7", "/edit/:id");
  await screen.findByRole("button", { name: /save as draft/i });
  expect(screen.queryByRole("checkbox", { name: toggleName })).toBeNull();
});

it("drops a Cover-section problem from the list at the top once it is fixed, and all of them when the section is switched off", async () => {
  // Trello T136: these lines came from the last send only, so they outlived their fix.
  const user = userEvent.setup();
  open("/contribute", "/contribute");
  fireEvent.click(await screen.findByRole("checkbox", { name: toggleName }));
  fireEvent.click(screen.getByRole("button", { name: /^submit/i }));
  await screen.findByRole("link", { name: "Cover type is required" });
  // The picture line links to the button that opens the picker, which can take focus.
  expect(screen.getByRole("link", { name: /Add at least one cover image/ }).getAttribute("href"))
    .toBe("#pending-cover-images-button");
  expect(document.getElementById("pending-cover-images-button")?.tagName).toBe("BUTTON");

  await user.click(document.getElementById("pending-cover-type") as HTMLElement);
  await user.click((await screen.findAllByRole("option"))[0]);
  await waitFor(() => expect(screen.queryByRole("link", { name: "Cover type is required" })).toBeNull());
  expect(screen.queryByText("Cover type is required")).toBeNull();
  expect(screen.getByRole("link", { name: "Add a cover date or mark it unknown" })).toBeTruthy();

  fireEvent.click(screen.getByRole("checkbox", { name: toggleName }));
  await waitFor(() => expect(screen.queryByRole("link", { name: "Add a cover date or mark it unknown" })).toBeNull());
  expect(screen.queryByRole("link", { name: /Add at least one cover image/ })).toBeNull();
});
