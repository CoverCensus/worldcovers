/** @jest-environment jsdom */
// Trello T92 -- on a Marking edit, a whole-cover upload becomes a Cover draft
// for the published Marking and leaves the edit.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { TestRouter } from "@/test/TestRouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import Contribute from "./Contribute";
import { createSubmission } from "@/services/submissions";
import { getMarkingByIdRaw } from "@/services/markings";
import { REQUEST_MESSAGES } from "@/lib/requestMessage";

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
  getDirectCatalogCodeSuggestion: jest.fn().mockResolvedValue({ catalogCode: "VA-7" }),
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
// jsdom cannot decode images; every upload reads as a whole cover.
jest.mock("@/lib/imageShape", () => ({
  ...jest.requireActual("@/lib/imageShape"),
  measureImageFile: jest.fn().mockResolvedValue({ width: 2400, height: 1400 }),
  looksLikeWrongKind: () => true,
}));
jest.mock("@/lib/imageResolution", () => ({
  measureImageDpi: jest.fn().mockResolvedValue(null),
  isBelowPreferredImageDpi: () => false,
}));

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  global.URL.createObjectURL = jest.fn(() => "blob:preview");
  global.URL.revokeObjectURL = jest.fn();
  Element.prototype.scrollIntoView = jest.fn();
});
beforeEach(() => {
  jest.clearAllMocks();
  (getMarkingByIdRaw as jest.Mock).mockResolvedValue({
    id: 7, state: "VA", town: "Richmond", type: "TOWNMARK", images: [], citations: [],
  });
});

function open(path: string, route: string) {
  return render(<TooltipProvider><TestRouter initialEntries={[path]}><Routes>
    <Route path={route} element={<Contribute />} />
    <Route path="/record/:id/cover/new" element={<div>Cover editor</div>} />
  </Routes></TestRouter></TooltipProvider>);
}

const offer = /Make this a Cover for this Marking/;

async function uploadWholeCover() {
  const scan = new File(["cover"], "whole-cover.png", { type: "image/png" });
  const input = document.getElementById("marking-images-input") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [scan] } });
  await screen.findByAltText(/ image 1$/);
  await screen.findByText(/may show a whole Cover/);
}

// Trello T110: the tile offers the picked file at full size in a new tab.
it("offers the picked file at full size from its tile", async () => {
  open("/edit/7", "/edit/:id");
  await screen.findByRole("button", { name: /save as draft/i });
  await uploadWholeCover();
  const link = screen.getByRole("link", { name: "Open full size" });
  expect(link.getAttribute("href")).toBe("blob:preview");
  expect(link.getAttribute("target")).toBe("_blank");
});

it("turns the upload into a Cover draft for the Marking and drops it from the edit", async () => {
  let finishCreate!: (value: unknown) => void;
  (createSubmission as jest.Mock).mockImplementation(() => new Promise((resolve) => { finishCreate = resolve; }));
  open("/edit/7", "/edit/:id");
  await screen.findByRole("button", { name: /save as draft/i });
  await uploadWholeCover();
  expect(screen.getByText(/becomes a Cover draft you finish and submit separately/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Caption (optional)"), { target: { value: " Whole cover " } });

  fireEvent.click(screen.getByRole("button", { name: offer }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalledTimes(1));
  // While the request is in flight the offer is disabled and announced busy,
  // so a second click cannot create a second draft.
  const busy = screen.getByRole("button", { name: offer }) as HTMLButtonElement;
  expect(busy.disabled).toBe(true);
  expect(busy.getAttribute("aria-busy")).toBe("true");
  finishCreate({ submissionId: 55, markingId: null, coverId: null, raw: {} });
  const payload = (createSubmission as jest.Mock).mock.calls[0][0] as FormData;
  expect(payload instanceof FormData).toBe(true);
  expect(payload.get("submission_kind")).toBe("cover");
  expect(payload.get("save_as_draft")).toBe("true");
  expect(payload.get("state")).toBe("VA");
  expect(payload.get("parent_marking_id")).toBe("7");
  expect(payload.get("marking_id")).toBe("7");
  expect(payload.getAll("cover_image").map((f) => (f as File).name)).toEqual(["whole-cover.png"]);
  expect(JSON.parse(String(payload.get("cover_image_tags")))).toEqual(["photograph"]);
  // The tile's caption travels with the image into the Cover draft.
  expect(JSON.parse(String(payload.get("cover_image_descriptions")))).toEqual(["Whole cover"]);
  expect(JSON.parse(String(payload.get("image_order")))).toEqual(["__new__"]);

  await waitFor(() => expect(screen.queryByAltText(/ image 1$/)).toBeNull());
  expect(screen.queryByText(/may show a whole Cover/)).toBeNull();
  const finish = await screen.findByRole("link", { name: /Finish the Cover draft/ });
  expect(finish.getAttribute("href")).toBe("/record/7/cover/new?edit=55");
  expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Cover draft saved" }));
});

it("keeps the upload on the edit when the draft cannot be saved", async () => {
  (createSubmission as jest.Mock).mockRejectedValue(new Error(REQUEST_MESSAGES.serverProblem));
  open("/edit/7", "/edit/:id");
  await screen.findByRole("button", { name: /save as draft/i });
  await uploadWholeCover();

  fireEvent.click(screen.getByRole("button", { name: offer }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalledTimes(1));
  // Beside the pictures, and it stays until dismissed (Trello T136); a toast was the only place before.
  const problem = await screen.findByTestId("draft-cover-problem");
  expect(problem.textContent).toContain("Could not save the Cover draft");
  // The reason is the shared client's plain sentence (Trello T139).
  expect(problem.textContent).toContain(REQUEST_MESSAGES.serverProblem);
  expect(screen.getByAltText(/ image 1$/)).toBeTruthy();
  expect(screen.getByText(/may show a whole Cover/)).toBeTruthy();
  expect(screen.queryByRole("link", { name: /Finish the Cover draft/ })).toBeNull();
});

it("does not call it a failure when the server never answered the draft save", async () => {
  // The marker the API client puts on a write that timed out or got a 502 or 504.
  (createSubmission as jest.Mock).mockRejectedValue(Object.assign(new Error("The server did not answer."), { code: "UNCERTAIN_WRITE" }));
  open("/edit/7", "/edit/:id");
  await screen.findByRole("button", { name: /save as draft/i });
  await uploadWholeCover();

  fireEvent.click(screen.getByRole("button", { name: offer }));
  const shown = (await screen.findByTestId("draft-cover-problem")).textContent ?? "";
  expect(shown).toContain("Check before trying again");
  expect(shown).toMatch(/may or may not have been saved/);
  expect(shown).toMatch(/Associated Covers/);
  expect(shown).not.toContain("Could not save the Cover draft");
  // The picture is still on the edit, to remove once the draft is found.
  expect(screen.getByAltText(/ image 1$/)).toBeTruthy();
});

it("does not offer the draft on a new Marking, where the Cover section applies", async () => {
  open("/contribute", "/contribute");
  await screen.findByRole("button", { name: /save as draft/i });
  await uploadWholeCover();
  expect(screen.queryByRole("button", { name: offer })).toBeNull();
  expect(screen.getByRole("button", { name: /Also submit it as the Cover/ })).toBeTruthy();
});
