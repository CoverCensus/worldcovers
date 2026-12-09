/** @jest-environment jsdom */
// The Cover form must not throw work away or fail silently: it asks before
// "No image is available" removes pictures, it says why a picture was refused,
// and a failed load of the Reference Works list offers Retry without blocking
// a Cover that cites nothing.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { TestRouter } from "@/test/TestRouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import CoverEdit from "./CoverEdit";
import { createSubmission } from "@/services/submissions";
import { getReferenceWorks } from "@/services/referenceWorks";
import { getImagesForSubject, getMarkingCovers } from "@/services/markings";
import { listCitationsForSubject } from "@/services/citations";
import { MAX_IMAGE_SIZE_MB } from "@/lib/pickedImageFiles";

jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ id: 1, role: "contributor" }) }));
const mockToast = jest.fn();
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }) }));
jest.mock("@/services/submissions", () => ({ getSubmission: jest.fn(), createSubmission: jest.fn() }));
jest.mock("@/services/referenceWorks", () => ({
  ...jest.requireActual("@/services/referenceWorks"), getReferenceWorks: jest.fn(),
}));
jest.mock("@/services/citations", () => ({ listCitationsForSubject: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/covers", () => ({ getCoverById: jest.fn() }));
jest.mock("@/services/markings", () => ({
  ...jest.requireActual("@/services/markings"),
  getMarkingCovers: jest.fn(),
  routingStateFromMarkingRecord: () => "VA",
  getMarkingById: jest.fn().mockResolvedValue({ id: 7, state: "Virginia", stateAbbrev: "VA", town: "Richmond" }),
  getImagesForSubject: jest.fn(),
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
  (getReferenceWorks as jest.Mock).mockResolvedValue([]);
  (getMarkingCovers as jest.Mock).mockResolvedValue({ covers: [] });
  (getImagesForSubject as jest.Mock).mockResolvedValue([]);
  (listCitationsForSubject as jest.Mock).mockReset().mockResolvedValue([]);
});

/** Cover 9 on Marking 7: the Cover being edited, or the one Create Similar copies. */
const publishedCover = { covers: [{ id: 9, coverDetails: { id: 9, datesSeen: [] } }] };
// Said in the summary at the top of the form, as a link to the citations (Trello T136).
const blockedSave = async () =>
  expect((await screen.findByTestId("form-error-summary")).textContent).toContain("Citations are not ready");

function openCover(path = "/record/7/cover/new") {
  return render(<TooltipProvider><TestRouter initialEntries={[path]}><Routes>
    <Route path="/record/:id/cover/new" element={<CoverEdit />} />
    <Route path="/record/:id/cover/:coverId/edit" element={<CoverEdit />} />
    <Route path="/record/:id" element={<div>Marking page</div>} />
  </Routes></TestRouter></TooltipProvider>);
}

function pick(container: HTMLElement, files: File[]) {
  fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files } });
}

const png = (name: string) => new File(["png"], name, { type: "image/png" });
const noImage = () => screen.getByRole("checkbox", { name: "No image is available to upload" });

it("says why a picture was refused, and still adds the ones it can use", async () => {
  const { container } = openCover();
  await screen.findByRole("button", { name: /save as draft/i });
  const huge = png("huge.png");
  Object.defineProperty(huge, "size", { value: (MAX_IMAGE_SIZE_MB + 1) * 1024 * 1024 });
  pick(container, [new File(["pdf"], "letter.pdf", { type: "application/pdf" }), huge, png("front.png")]);

  const refused = await screen.findByText(/Not added, because only PNG or JPG pictures can be used: letter\.pdf\./);
  expect(refused.getAttribute("role")).toBe("alert");
  expect(refused.textContent).toContain(`at most ${MAX_IMAGE_SIZE_MB}MB: huge.png.`);
  expect(screen.getAllByLabelText("Caption (optional)")).toHaveLength(1);

  // The message goes once a later pick is accepted in full.
  pick(container, [png("back.png")]);
  await waitFor(() => expect(screen.queryByText(/Not added/)).toBeNull());

  // The same refusal twice is put in again each time, so it is announced each time.
  pick(container, [new File(["pdf"], "letter.pdf", { type: "application/pdf" })]);
  const first = await screen.findByText(/letter\.pdf/);
  pick(container, [new File(["pdf"], "letter.pdf", { type: "application/pdf" })]);
  await waitFor(() => expect(screen.getByText(/letter\.pdf/)).not.toBe(first));

  // It is about a past pick: it goes when the pictures are taken off the form.
  fireEvent.click(noImage());
  fireEvent.click(await screen.findByRole("button", { name: "Remove the pictures" }));
  expect(screen.queryByText(/Not added/)).toBeNull();
});

it("asks before 'No image is available' removes a picture, with keeping it as the default", async () => {
  const { container } = openCover();
  await screen.findByRole("button", { name: /save as draft/i });
  pick(container, [png("front.png")]);
  await screen.findByLabelText("Caption (optional)");

  fireEvent.click(noImage());
  expect(await screen.findByRole("alertdialog", { name: "Remove the picture from this form?" })).toBeTruthy();
  const keep = screen.getByRole("button", { name: "Keep the picture" });
  await waitFor(() => expect(document.activeElement).toBe(keep));
  fireEvent.click(keep);
  expect(screen.getByLabelText("Caption (optional)")).toBeTruthy();
  expect(noImage().getAttribute("aria-checked")).toBe("false");

  fireEvent.click(noImage());
  fireEvent.click(await screen.findByRole("button", { name: "Remove the picture" }));
  expect(screen.queryByLabelText("Caption (optional)")).toBeNull();
  expect(noImage().getAttribute("aria-checked")).toBe("true");
});

it("says that published pictures will come off the Cover when one is being edited", async () => {
  (getMarkingCovers as jest.Mock).mockResolvedValue({ covers: [{ coverDetails: { id: 9 } }] });
  (getImagesForSubject as jest.Mock).mockResolvedValue([
    { imageId: 1, imageUrl: "/media/a.jpg", subjectType: "COVER", imageDescription: "" },
    { imageId: 2, imageUrl: "/media/b.jpg", subjectType: "COVER", imageDescription: "" },
  ]);
  openCover("/record/7/cover/9/edit");
  await waitFor(() => expect(screen.getAllByRole("checkbox", { name: "Tracing" })).toHaveLength(2));

  fireEvent.click(noImage());
  const dialog = await screen.findByRole("alertdialog", { name: "Remove the 2 pictures from this form?" });
  expect(dialog.textContent).toContain("They are already on the published Cover, and they will be removed from the Cover when this change is approved.");
});

it("offers Retry when the Reference Works list fails, and keeps what was typed", async () => {
  (getReferenceWorks as jest.Mock).mockReset().mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue([]);
  (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 3 });
  const user = userEvent.setup();
  openCover();
  await user.type(await screen.findByLabelText("Description"), "Front of envelope");
  expect(await screen.findByText(/You can still save a Cover that cites no Reference Work/)).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Retry" })).toBeNull());
  expect(getReferenceWorks).toHaveBeenCalledTimes(2);
  expect((screen.getByLabelText("Description") as HTMLTextAreaElement).value).toBe("Front of envelope");
});

it("saves a draft that cites nothing while the Reference Works list is still failing", async () => {
  (getReferenceWorks as jest.Mock).mockReset().mockRejectedValue(new Error("Network Error"));
  (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 3 });
  const user = userEvent.setup();
  openCover();
  await user.type(await screen.findByLabelText("Description"), "Front of envelope");
  await screen.findByRole("button", { name: "Retry" });
  await user.click(screen.getByRole("button", { name: /save as draft/i }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalled());
});

it("saves an edited Cover once Retry has loaded its citations", async () => {
  (getMarkingCovers as jest.Mock).mockResolvedValue(publishedCover);
  (listCitationsForSubject as jest.Mock).mockReset().mockRejectedValueOnce(new Error("Network Error")).mockResolvedValue([]);
  (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 3 });
  const user = userEvent.setup();
  openCover("/record/7/cover/9/edit");
  expect(await screen.findByText(/This Cover cannot be saved until its Reference Works have loaded/)).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Retry" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Retry" })).toBeNull());
  await user.click(screen.getByRole("button", { name: /save as draft/i }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalled());
});

it("does not save a Create Similar copy whose citations could not be loaded", async () => {
  (getMarkingCovers as jest.Mock).mockResolvedValue(publishedCover);
  (listCitationsForSubject as jest.Mock).mockReset().mockRejectedValue(new Error("Network Error"));
  const user = userEvent.setup();
  openCover("/record/7/cover/new?copy=9");
  expect(await screen.findByText(/This Cover cannot be saved until its Reference Works have loaded/)).toBeTruthy();
  expect(screen.queryByText(/You can still save a Cover that cites no Reference Work/)).toBeNull();

  await user.click(screen.getByRole("button", { name: /save as draft/i }));
  await blockedSave();
  expect(createSubmission).not.toHaveBeenCalled();
});

it("says so, without offering Retry, when a cited Reference Work is no longer in the list", async () => {
  (getMarkingCovers as jest.Mock).mockResolvedValue(publishedCover);
  (listCitationsForSubject as jest.Mock).mockReset().mockResolvedValue([
    { referenceWorkId: 99, citationDetail: "", catalogNumber: "" },
  ]);
  const user = userEvent.setup();
  openCover("/record/7/cover/9/edit");
  const missing = /A Reference Work cited by this Cover is no longer in the list of Reference Works/;
  expect(await screen.findByText(missing)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();

  await user.click(screen.getByRole("button", { name: /save as draft/i }));
  const summary = (await screen.findByTestId("form-error-summary")).textContent ?? "";
  expect(summary).toContain("Citations are not ready");
  expect(summary).toMatch(missing);
  expect(summary).not.toContain("Retry");
  expect(createSubmission).not.toHaveBeenCalled();
});
