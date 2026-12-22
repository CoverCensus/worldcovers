/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EntryImageGalleryCard } from "@/components/entry-detail/EntryImageGalleryCard";
import SubmissionWorkflow from "./SubmissionWorkflow";
import { createSubmission, getSubmission } from "@/services/submissions";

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
jest.mock("@/services/submissionBatches", () => ({
  createSubmissionBatch: jest.fn().mockResolvedValue({ id: 100, status: "draft", notes: "", submissions: [], links: [] }),
  updateSubmissionBatch: jest.fn().mockResolvedValue({ id: 100, status: "draft", notes: "", submissions: [], links: [] }),
  getSubmissionBatch: jest.fn(),
  submitSubmissionBatch: jest.fn(),
}));
jest.mock("@/services/covers", () => ({ getCoverById: jest.fn().mockResolvedValue(null) }));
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
  getMarkingByIdRaw: jest.fn().mockResolvedValue(null),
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
  URL.createObjectURL = () => "blob:preview";
  URL.revokeObjectURL = () => {};
});
beforeEach(() => {
  jest.clearAllMocks();
  (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 1 });
});

function resumeDraft(kind: "marking" | "cover", extra: Record<string, unknown> = {}) {
  (getSubmission as jest.Mock).mockResolvedValue({ id: 1, status: "draft", submittedData: {
    state: "VA", type: kind === "cover" ? "FC" : "TOWNMARK", submission_kind: kind,
    parent_marking_id: 7, ...extra,
  } });
  const [path, route] = kind === "cover"
    ? ["/markings/7/covers/new?edit=1", "/markings/:id/covers/new"]
    : ["/contribute?edit=1", "/contribute"];
  return render(<TooltipProvider><MemoryRouter initialEntries={[path]}><Routes>
    <Route path={route} element={<SubmissionWorkflow />} />
    <Route path="/dashboard" element={<div>Saved</div>} />
  </Routes></MemoryRouter></TooltipProvider>);
}

it.each(["marking", "cover"] as const)(
  "sends a %s upload's caption and keeps caption keys out of the drop zone",
  async (kind) => {
    const { container } = resumeDraft(kind);
    await screen.findByRole("button", { name: /save draft/i }, { timeout: 5000 });
    const picker = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(picker, {
      target: { files: [new File(["png"], "strike.png", { type: "image/png" })] },
    });

    const caption = await screen.findByLabelText("Caption (optional)");
    const pickerClick = jest.spyOn(picker, "click");
    fireEvent.keyDown(caption, { key: " " });
    fireEvent.keyDown(caption, { key: "Enter" });
    fireEvent.click(caption);
    expect(pickerClick).not.toHaveBeenCalled();

    fireEvent.change(caption, { target: { value: "Strike on the front " } });
    fireEvent.click(screen.getByRole("button", { name: /save draft/i }));
    await waitFor(() => expect(createSubmission).toHaveBeenCalled());
    const payload = (createSubmission as jest.Mock).mock.calls[0][0] as FormData;
    expect(JSON.parse(String(payload.get(`${kind}_image_descriptions`)))).toEqual(["Strike on the front"]);
  },
);

// Trello T66 on the Cover form: the turned file replaces the upload and keeps its caption.
it("sends the rotated copy of a Cover upload in its place", async () => {
  const { container } = resumeDraft("cover");
  await screen.findByRole("button", { name: /save draft/i }, { timeout: 5000 });
  fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
    target: { files: [new File(["png"], "strike.png", { type: "image/png" })] },
  });
  fireEvent.change(await screen.findByLabelText("Caption (optional)"), { target: { value: "Front" } });

  fireEvent.click(screen.getByRole("button", { name: "Rotate image" }));
  fireEvent.load(screen.getByAltText("Image to rotate"));
  fireEvent.click(screen.getByRole("button", { name: /Turn 90.*right/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save rotation" }));
  await waitFor(() => expect(screen.queryByAltText("Image to rotate")).toBeNull());

  fireEvent.click(screen.getByRole("button", { name: /save draft/i }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalled());
  const payload = (createSubmission as jest.Mock).mock.calls[0][0] as FormData;
  expect((payload.getAll("cover_image") as File[]).map((f) => f.name)).toEqual(["strike-rotated.png"]);
  expect(JSON.parse(String(payload.get("cover_image_descriptions")))).toEqual(["Front"]);
});

it("lets a resumed Marking draft change a saved image's caption and sends only that change", async () => {
  resumeDraft("marking", {
    marking_image_metas: [{ storage_filename: "va/mine.png", image_description: "Back of the cover" }],
  });
  const caption = await screen.findByDisplayValue("Back of the cover", {}, { timeout: 5000 });
  fireEvent.change(caption, { target: { value: "Front of the cover " } });
  fireEvent.click(screen.getByRole("button", { name: /save draft/i }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalled());
  const payload = (createSubmission as jest.Mock).mock.calls[0][0];
  const sent = payload instanceof FormData
    ? JSON.parse(String(payload.get("existing_image_descriptions")))
    : payload.existing_image_descriptions;
  expect(sent).toEqual({ "/media/va/mine.png": "Front of the cover" });
});

// Resumed Cover drafts caption both newly uploaded and previously saved images.
it("sends captions for saved and newly uploaded Cover draft images", async () => {
  const { container } = resumeDraft("cover", {
    cover_image_metas: [{ storage_filename: "va/cover.png", image_description: "Old" }],
  });
  const saved = await screen.findByDisplayValue("Old", {}, { timeout: 5000 });
  fireEvent.change(saved, { target: { value: "Back " } });
  fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
    target: { files: [new File(["png"], "front.png", { type: "image/png" })] },
  });
  const captions = await screen.findAllByLabelText("Caption (optional)");
  fireEvent.change(captions[1], { target: { value: " Front" } });

  fireEvent.click(screen.getByRole("button", { name: /save draft/i }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalled());
  const payload = (createSubmission as jest.Mock).mock.calls[0][0] as FormData;
  expect((payload.getAll("cover_image") as File[]).map((f) => f.name)).toEqual(["front.png"]);
  expect(JSON.parse(String(payload.get("cover_image_descriptions")))).toEqual(["Front"]);
  expect(JSON.parse(String(payload.get("existing_image_descriptions")))).toEqual({
    "/media/va/cover.png": "Back",
  });
});

it("captions only the gallery images that have a description", () => {
  const image = { isDefault: false, isTracing: false, imageId: null };
  const { container } = render(<TooltipProvider><EntryImageGalleryCard
    images={[
      { ...image, imageUrl: "/media/a.png", description: "Front", width: 800, height: 600 },
      { ...image, imageUrl: "/media/b.png", description: "" },
    ]}
    showSubjectBadge={false}
    carouselApi={undefined}
    setCarouselApi={() => {}}
    currentIndex={0}
  /></TooltipProvider>);
  expect(Array.from(container.querySelectorAll("figcaption"), (el) => el.textContent)).toEqual(["Front"]);
  // T129: the stored size reaches the <img>, which is what reserves its space before it loads.
  expect(container.querySelector('img[src="/media/a.png"]')?.getAttribute("width")).toBe("800");
});
