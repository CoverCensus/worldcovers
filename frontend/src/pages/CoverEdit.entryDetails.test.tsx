/** @jest-environment jsdom */
// Trello T137 on the Cover form: the picture box is a drop box with a real
// button, required fields are announced, and the date boxes are one named group.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { TestRouter } from "@/test/TestRouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import CoverEdit from "./CoverEdit";
import { createSubmission, getSubmission } from "@/services/submissions";
import { routingStateFromMarkingRecord } from "@/services/markings";

jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ id: 1, role: "contributor" }) }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
// Unmocked, the hook asks the real /site/ and leaves the test run hanging.
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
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
});

async function openCover(path = "/record/7/cover/new") {
  const view = render(<TooltipProvider><TestRouter initialEntries={[path]}><Routes>
    <Route path="/record/:id/cover/new" element={<CoverEdit />} />
  </Routes></TestRouter></TooltipProvider>);
  await screen.findByRole("button", { name: /save as draft/i });
  return view;
}

it("opens the file picker from a real button, not from a click anywhere in the box", async () => {
  const { container } = await openCover();
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  const pick = jest.spyOn(input, "click").mockImplementation(() => {});
  const button = screen.getByRole("button", { name: "Choose pictures" });
  expect(document.getElementById("cover-images-hint")?.textContent).toMatch(/PNG or JPG, up to 100MB each/);

  fireEvent.click(button);
  expect(pick).toHaveBeenCalledTimes(1);
  fireEvent.click(button.parentElement?.parentElement as HTMLElement);
  expect(pick).toHaveBeenCalledTimes(1);

  // With a picture in, the same button adds more.
  fireEvent.change(input, { target: { files: [new File(["png"], "front.png", { type: "image/png" })] } });
  expect(await screen.findByRole("button", { name: "Add more pictures" })).toBeTruthy();
});

it("announces the required fields and names the date boxes as one group", async () => {
  await openCover();
  expect(document.getElementById("cover-type")?.getAttribute("aria-required")).toBe("true");
  expect(document.getElementById("cover-required-fields-note")?.textContent).toMatch(/are required/);
  const group = screen.getByRole("group", { name: /^Date/ });
  expect(group.querySelector("#cover-date-year")).toBeTruthy();
});

// A Cover always goes as form data, with or without a picture, so the bar
// must follow the files, not the body's type.
it("asks for no upload progress, and shows no bar, when the send has no new picture", async () => {
  (createSubmission as jest.Mock).mockImplementation(() => new Promise(() => {}));
  await openCover();
  fireEvent.click(screen.getByRole("button", { name: /save as draft/i }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalledTimes(1));
  expect((createSubmission as jest.Mock).mock.calls[0]).toHaveLength(1);
  expect(screen.queryByRole("progressbar")).toBeNull();
});

it("asks for upload progress when a new picture is in the send", async () => {
  (createSubmission as jest.Mock).mockImplementation(() => new Promise(() => {}));
  const { container } = await openCover();
  fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, {
    target: { files: [new File(["png"], "front.png", { type: "image/png" })] },
  });
  await screen.findByRole("button", { name: "Add more pictures" });
  fireEvent.click(screen.getByRole("button", { name: /save as draft/i }));
  await waitFor(() => expect(createSubmission).toHaveBeenCalledTimes(1));
  expect((createSubmission as jest.Mock).mock.calls[0][1]).toEqual({ onUploadProgress: expect.any(Function) });
});

it("lists a missing picture at the top, and its link puts focus on the picture button", async () => {
  // A draft with its type and date filled, so the picture is the first thing missing.
  (getSubmission as jest.Mock).mockResolvedValue({ id: 3, status: "draft", submittedData: {
    state: "VA", type: "FC", submission_kind: "cover", parent_marking_id: 7, cover_date_year: "1852",
  } });
  await openCover("/record/7/cover/new?edit=3");
  await waitFor(() => expect((document.getElementById("cover-date-year") as HTMLInputElement).value).toBe("1852"));
  fireEvent.click(screen.getByRole("button", { name: /^submit/i }));

  const button = document.getElementById("cover-images-button") as HTMLButtonElement;
  await waitFor(() => expect(button.getAttribute("aria-invalid")).toBe("true"));
  // Trello T136: the list of problems takes focus; its link goes to the button, which can take focus.
  const summary = await screen.findByTestId("form-error-summary");
  await waitFor(() => expect(document.activeElement).toBe(summary));
  fireEvent.click(summary.querySelector('a[href="#cover-images-button"]') as HTMLAnchorElement);
  await waitFor(() => expect(document.activeElement).toBe(button));
  expect(createSubmission).not.toHaveBeenCalled();
});

it("sends a missing date's link to the month control, not to a hidden input", async () => {
  // Trello T136: the date group's first input is the hidden half of the "Date unknown" checkbox.
  await openCover();
  fireEvent.click(screen.getByRole("button", { name: /^submit/i }));
  const summary = await screen.findByTestId("form-error-summary");
  fireEvent.click(summary.querySelector('a[href="#cover-date"]') as HTMLAnchorElement);
  await waitFor(() => expect(document.activeElement?.id).toBe("cover-date-month"));
});
