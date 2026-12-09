/** @jest-environment jsdom */
// Trello T145 -- "Add a picture" from a Marking that has none: the Marking
// edit form showing only the picture step. Its request is a Marking edit that
// restates what the server requires, as the listing holds it, and names no
// other field, so approval (which merges) changes nothing but the pictures.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { TestRouter } from "@/test/TestRouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import Contribute from "./Contribute";
import {
  approveSubmittedEntry, createSubmission, findOwnWaitingMarkingChange, getSubmission, listSubmissions,
} from "@/services/submissions";
import { getMarkingByIdRaw } from "@/services/markings";
import { getReferenceWorks } from "@/services/referenceWorks";

// Unmocked, this hook asks the real API which site it is on, and the open request keeps Jest alive.
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
let mockRole = "contributor";
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ id: 1, role: mockRole }) }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock("@/services/colors", () => ({ getColors: jest.fn().mockResolvedValue([{ id: 1, name: "Black", value: "#000" }]) }));
jest.mock("@/services/similarEntries", () => ({ getSimilarMarkings: jest.fn().mockResolvedValue({ rows: [], matchCount: 0, relatedCount: 0 }) }));
jest.mock("@/services/shapes", () => ({ getShapes: jest.fn().mockResolvedValue([{ id: 2, name: "C - Circle" }]) }));
jest.mock("@/services/postOffices", () => ({ getPostOffices: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/regions", () => ({ getRegions: jest.fn().mockResolvedValue([{ value: "VA", label: "Virginia" }]) }));
jest.mock("@/services/letterings", () => ({ getLetterings: jest.fn().mockResolvedValue([{ id: 3, name: "Normal" }]) }));
jest.mock("@/constants/markingEnums", () => ({ getDateFormats: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/submissions", () => ({
  getSubmission: jest.fn(), createSubmission: jest.fn(),
  getDirectCatalogCodeSuggestion: jest.fn().mockResolvedValue({ catalogCode: "VA-7" }),
  listSubmissions: jest.fn(),
  findOwnWaitingMarkingChange: jest.fn(),
  approveSubmittedEntry: jest.fn(),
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
  getImagesForSubject: jest.fn().mockResolvedValue([]),
  normalizeImageUrl: (value: string) => value,
}));
// jsdom cannot decode pictures; the shape and resolution hints are covered elsewhere.
jest.mock("@/lib/imageShape", () => ({
  ...jest.requireActual("@/lib/imageShape"),
  measureImageFile: jest.fn().mockResolvedValue(null),
  looksLikeWrongKind: () => false,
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

// A handstamped Townmark with no picture. It holds values the whole form
// would rewrite if it sent them back: no impression (the form reads that as
// "Normal"), a rate and a date format on a Townmark (the form sends "" for a
// box it does not show), and a citation detail the form would reword.
const listing = {
  id: 7, state: "VA", town: "Richmond", type: "TOWNMARK", is_manuscript: false,
  inscription_txt: "RICHMOND Va.", shape_name: "C - Circle", lettering: 3, color_name: "Red",
  impression: null, rate_val: "5.00", date_fmt: "MD", width: "28.00", height: "28.00",
  desc: "Double circle", code: "VA-RIC-1", images: [],
  citations: [{ reference_work: 11, citation_detail: "Fig. 3" }],
};
// Everything the short form may send. Nothing else may appear in its request.
const RESTATED = {
  edit_marking_id: "7", state: "VA", town: "Richmond", type: "TOWNMARK",
  inscription_txt: "RICHMOND Va.", is_manuscript: "false",
};
const PICTURE = {
  marking_image: "file:richmond.png", marking_image_tags: JSON.stringify(["photograph"]),
  image_order: JSON.stringify(["__new__"]),
};
const ADD_PICTURE = "/edit/7?mode=suggestion&add=picture";
const noWaitingChange = { submission: null, complete: true };

beforeEach(() => {
  mockRole = "contributor";
  jest.clearAllMocks();
  (getMarkingByIdRaw as jest.Mock).mockResolvedValue(listing);
  (listSubmissions as jest.Mock).mockResolvedValue({ items: [] });
  (getReferenceWorks as jest.Mock).mockResolvedValue([{ id: 11, title: "ASCC", code: "ASCC1", edition: "" }]);
  (findOwnWaitingMarkingChange as jest.Mock).mockResolvedValue(noWaitingChange);
  (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 55, markingId: null, coverId: null, raw: {} });
  (approveSubmittedEntry as jest.Mock).mockResolvedValue({
    status: "approved", result: { markingId: 7, coverId: null, pendingCoverSubmissionId: null, raw: {} },
  });
});

function open(path: string, contributeRoute = <div>After the send</div>) {
  return render(<TooltipProvider><TestRouter initialEntries={[path]}><Routes>
    <Route path="/edit/:id" element={<Contribute />} />
    <Route path="/contribute" element={contributeRoute} />
    <Route path="/submission/:id" element={<div>After the send</div>} />
    <Route path="/record/:id" element={<div>After the send</div>} />
  </Routes></TestRouter></TooltipProvider>);
}

const shortFormHeading = () => screen.findByRole("heading", { level: 1, name: "Add a picture to Richmond, Virginia" });
const wholeFormDraftButton = () => screen.findByRole("button", { name: /save as draft/i });
const notice = () => screen.getByTestId("add-picture-notice");

async function choosePicture() {
  const scan = new File(["scan"], "richmond.png", { type: "image/png" });
  fireEvent.change(document.getElementById("marking-images-input") as HTMLInputElement, { target: { files: [scan] } });
  await screen.findByAltText(/ image 1$/);
}

/** What the one send carried, with the picture named by its file. */
function sentFields(): Record<string, string> {
  expect(createSubmission).toHaveBeenCalledTimes(1);
  const form = (createSubmission as jest.Mock).mock.calls[0][0] as FormData;
  expect(form instanceof FormData).toBe(true);
  return Object.fromEntries(
    Array.from(form.entries()).map(([key, value]) => [key, value instanceof File ? `file:${value.name}` : value]),
  );
}

it("shows the listing, the picture step, a note and Submit, and none of the other fields", async () => {
  open(ADD_PICTURE);
  await shortFormHeading();

  const named = within(screen.getByTestId("add-picture-listing"));
  expect(named.getByText("Townmark")).toBeTruthy();
  expect(named.getByText("RICHMOND Va.")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Choose pictures" })).toBeTruthy();
  expect(screen.getByLabelText("Comment for editor")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Submit picture for review" })).toBeTruthy();

  for (const hiddenFieldId of ["marking-type", "state", "town", "inscription-text", "shape"]) {
    expect(document.getElementById(hiddenFieldId)).toBeNull();
  }
  expect(screen.queryByRole("button", { name: /save as draft/i })).toBeNull();
  expect(screen.queryByTestId("add-picture-notice")).toBeNull();
});

it("sends only what the server requires, as the listing holds it, with the picture and the note", async () => {
  // The cited works cannot be loaded: no concern of a request that sends no citation.
  (getReferenceWorks as jest.Mock).mockRejectedValue(new Error("Failed to load reference works"));
  open(ADD_PICTURE);
  await shortFormHeading();
  await choosePicture();
  fireEvent.change(screen.getByLabelText("Caption (optional)"), { target: { value: " On a cover to Boston " } });
  fireEvent.change(screen.getByLabelText("Comment for editor"), { target: { value: "From my collection" } });
  fireEvent.click(screen.getByRole("button", { name: "Submit picture for review" }));
  await screen.findByText("After the send");

  // Exactly these keys. In particular no impression, rate_val, date_fmt, width_mm, height_mm,
  // color, desc, shape, lettering or reference_work key: a key that is absent is kept on approval.
  expect(sentFields()).toEqual({
    ...RESTATED,
    ...PICTURE,
    marking_image_descriptions: JSON.stringify(["On a cover to Boston"]),
    contributor_comment: "From my collection",
    comment_for_editor: "From my collection",
  });
});

it("sends the same short request, with the listing's own code, when an editor chooses Submit & Approve", async () => {
  mockRole = "editor";
  open(ADD_PICTURE);
  await shortFormHeading();
  expect(screen.getByRole("button", { name: "Submit for Review" })).toBeTruthy();
  await choosePicture();
  fireEvent.click(screen.getByRole("button", { name: "Submit & Approve" }));
  await screen.findByText("After the send");

  // The code is restated because approval gives the Marking the code its
  // submission carries, or a NEW one when it carries none.
  expect(sentFields()).toEqual({ ...RESTATED, catalog_code: "VA-RIC-1", ...PICTURE });
  expect(approveSubmittedEntry).toHaveBeenCalledWith(55);
});

it("shows the whole form to an editor when the listing has no code, since approving would assign one", async () => {
  mockRole = "editor";
  (getMarkingByIdRaw as jest.Mock).mockResolvedValue({ ...listing, code: "" });
  open(ADD_PICTURE);
  await wholeFormDraftButton();

  expect(notice().textContent).toContain("What is missing: a Catalog Marking code.");
});

it("asks for a picture beside the button and in the summary, and sends nothing without one", async () => {
  open(ADD_PICTURE);
  await shortFormHeading();
  fireEvent.click(screen.getByRole("button", { name: "Submit picture for review" }));

  const summary = await screen.findByRole("alert");
  const message = "Choose at least one picture to send";
  expect(within(summary).getByRole("link", { name: message }).getAttribute("href")).toBe("#marking-images-button");
  const picker = screen.getByRole("button", { name: "Choose pictures" });
  expect(picker.getAttribute("aria-invalid")).toBe("true");
  const beside = document.getElementById(picker.getAttribute("aria-describedby")!.split(" ")[2]);
  expect(beside?.textContent).toBe(message);
  expect(createSubmission).not.toHaveBeenCalled();
  // Still the short form: the problem is one it shows.
  expect(screen.queryByTestId("add-picture-notice")).toBeNull();
});

it("shows the whole form, naming what is missing, when the listing lacks a value every edit must restate", async () => {
  (getMarkingByIdRaw as jest.Mock).mockResolvedValue({ ...listing, inscription_txt: "", is_manuscript: null });
  open(ADD_PICTURE);
  await wholeFormDraftButton();

  expect(notice().textContent).toContain("missing something every submission needs");
  expect(notice().textContent).toContain("What is missing: the text on the marking; Manuscript (yes or no).");
  expect(document.getElementById("inscription-text")).not.toBeNull();
  expect(screen.getByRole("heading", { level: 1, name: "Submit Edit to Existing Marking" })).toBeTruthy();
});

it.each([
  ["a handstamp with no shape", { shape_name: "" }],
  ["a Ratemark with no rate value", { type: "RATEMARK", rate_val: null }],
])("keeps the short form for %s: the whole form's rule is about a field this one does not send", async (_name, gap) => {
  (getMarkingByIdRaw as jest.Mock).mockResolvedValue({ ...listing, ...gap });
  open(ADD_PICTURE);
  await shortFormHeading();
  await choosePicture();
  fireEvent.click(screen.getByRole("button", { name: "Submit picture for review" }));
  await screen.findByText("After the send");

  expect(Object.keys(sentFields()).sort()).toEqual(Object.keys({ ...RESTATED, ...PICTURE }).sort());
});

it("switches to the whole form, saying why, when the server refuses the send over a field it does not show", async () => {
  (createSubmission as jest.Mock).mockRejectedValue(
    Object.assign(new Error("Enter the town as it is spelled on the marking."), {
      status: 400, fieldErrors: { town: "Enter the town as it is spelled on the marking." },
    }),
  );
  open(ADD_PICTURE);
  await shortFormHeading();
  await choosePicture();
  fireEvent.click(screen.getByRole("button", { name: "Submit picture for review" }));

  await wholeFormDraftButton();
  expect(notice().textContent).toContain("The submission was not sent, because something else on this listing needs attention");
  // The server's message is beside the field that is now on the page, and the picture is kept.
  expect(within(screen.getByRole("alert")).getByRole("link", { name: /Enter the town/ }).getAttribute("href")).toBe("#town");
  expect(document.getElementById("town")).not.toBeNull();
  expect(screen.getByAltText(/ image 1$/)).toBeTruthy();
});

it("waits for the check, then shows the whole form when the person has a change waiting for the listing", async () => {
  let answer!: (value: unknown) => void;
  (findOwnWaitingMarkingChange as jest.Mock).mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
  open(ADD_PICTURE);
  await waitFor(() => expect(getMarkingByIdRaw).toHaveBeenCalled());
  await screen.findByText("Loading record...");
  await waitFor(() => expect(findOwnWaitingMarkingChange).toHaveBeenCalledWith(7, expect.anything()));
  // Neither form yet: no flash of the wrong one.
  expect(screen.queryByRole("button", { name: "Choose pictures" })).toBeNull();

  answer({ submission: { id: 31, status: "pending" }, complete: true });
  await wholeFormDraftButton();
  expect(notice().textContent).toContain("You already have a change waiting for this listing");
  expect(within(notice()).getByRole("link").getAttribute("href")).toBe("/contribute?edit=31");
});

it("shows the whole form, saying so, when the check cannot be made", async () => {
  (findOwnWaitingMarkingChange as jest.Mock).mockRejectedValue(new Error("Network Error"));
  open(ADD_PICTURE);
  await wholeFormDraftButton();

  expect(notice().textContent).toContain("We could not check whether you already have a change waiting");
});

it("shows the whole form with a note when the listing already has a picture", async () => {
  (getMarkingByIdRaw as jest.Mock).mockResolvedValue({
    ...listing, images: [{ image_url: "https://hellowoco.app/media/va/current.jpg", is_tracing: false }],
  });
  open(ADD_PICTURE);
  await wholeFormDraftButton();

  expect(notice().textContent).toContain("This listing already has a picture");
});

it("switches to the whole form on request and keeps the picture already chosen", async () => {
  open(ADD_PICTURE);
  await shortFormHeading();
  await choosePicture();
  fireEvent.click(screen.getByRole("button", { name: "Edit the whole listing instead" }));

  await wholeFormDraftButton();
  expect(document.getElementById("town")).not.toBeNull();
  expect(screen.getByAltText(/ image 1$/)).toBeTruthy();
  expect(notice().textContent).toContain("This is the whole form for this listing");
  // The pressed button is gone; the sentence in its place has focus.
  expect(document.activeElement).toBe(notice());
});

it("does not carry the short form's picture rule over to the whole form", async () => {
  open(ADD_PICTURE);
  await shortFormHeading();
  fireEvent.click(screen.getByRole("button", { name: "Submit picture for review" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Edit the whole listing instead" }));

  await wholeFormDraftButton();
  // An edit on the whole form may add no picture, so nothing is left to report.
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
});

it("opens the person's own draft for the listing instead, saying why", async () => {
  (listSubmissions as jest.Mock).mockResolvedValue({ items: [{ id: 9, submittedData: { edit_marking_id: 7 } }] });
  (getSubmission as jest.Mock).mockResolvedValue({ id: 9, status: "draft", submittedData: {
    state: "VA", town: "Richmond", type: "TOWNMARK", submission_kind: "marking",
    is_manuscript: true, inscription_txt: "RICHMOND Va.", edit_marking_id: 7,
  } });
  open(ADD_PICTURE, <Contribute />);

  expect((await screen.findByTestId("add-picture-notice")).textContent).toContain(
    "You already have a draft for this listing, so it is open here",
  );
  expect(getSubmission).toHaveBeenCalledWith(9);
  await wholeFormDraftButton();
});
