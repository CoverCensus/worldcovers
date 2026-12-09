/** @jest-environment jsdom */
// Trello T137 -- small things on the Marking form that used to change or lose
// what a volunteer entered without saying so.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { TestRouter } from "@/test/TestRouter";
import { TooltipProvider } from "@/components/ui/tooltip";
import Contribute from "./Contribute";
import { createSubmission, deleteOwnSubmission, getSubmission } from "@/services/submissions";
import { getMarkingByIdRaw } from "@/services/markings";

const mockToast = jest.fn();
jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");
jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ id: 1, role: "contributor" }) }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: mockToast }) }));
// Unmocked, the hook asks the real /site/ and leaves the test run hanging.
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => null }));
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
jest.mock("@/services/colors", () => ({ getColors: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/similarEntries", () => ({ getSimilarMarkings: jest.fn().mockResolvedValue({ rows: [], matchCount: 0, relatedCount: 0 }) }));
jest.mock("@/services/shapes", () => ({ getShapes: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/postOffices", () => ({ getPostOffices: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/regions", () => ({ getRegions: jest.fn().mockResolvedValue([{ value: "VA", label: "Virginia" }]) }));
jest.mock("@/services/letterings", () => ({ getLetterings: jest.fn().mockResolvedValue([]) }));
jest.mock("@/constants/markingEnums", () => ({ getDateFormats: jest.fn().mockResolvedValue([]) }));
jest.mock("@/services/submissions", () => ({
  getSubmission: jest.fn(), createSubmission: jest.fn(), deleteOwnSubmission: jest.fn(),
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
  window.matchMedia = () =>
    ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;
  global.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver;
  Element.prototype.scrollIntoView = jest.fn();
  global.URL.createObjectURL = jest.fn(() => "blob:preview");
  global.URL.revokeObjectURL = jest.fn();
});

beforeEach(() => {
  jest.clearAllMocks();
});

function open(path: string, route: string) {
  return render(<TooltipProvider><TestRouter initialEntries={[path]}><Routes>
    <Route path={route} element={<Contribute />} />
    <Route path="/dashboard" element={<div>Dashboard</div>} />
  </Routes></TestRouter></TooltipProvider>);
}

async function resumeDraft() {
  (getSubmission as jest.Mock).mockResolvedValue({ id: 1, status: "draft", submittedData: {
    state: "VA", type: "TOWNMARK", submission_kind: "marking", parent_marking_id: 7,
  } });
  open("/contribute?edit=1", "/contribute");
  return screen.findByRole("button", { name: /save as draft/i }, { timeout: 5000 });
}

/** The town a send carried, whichever body shape it used. */
function sentTown(): unknown {
  const body = (createSubmission as jest.Mock).mock.calls[0][0] as FormData | Record<string, unknown>;
  return body instanceof FormData ? body.get("town") : body.town;
}

describe("Town/City", () => {
  it("says which character it left out, and keeps what it kept before", async () => {
    const user = userEvent.setup();
    await resumeDraft();
    const town = document.getElementById("town") as HTMLInputElement;
    await user.type(town, "St. Louis");

    expect(town.value).toBe("St Louis");
    const note = document.getElementById("town-dropped") as HTMLElement;
    expect(note.getAttribute("aria-live")).toBe("polite");
    expect(note.textContent).toMatch(/Left out: period \(\.\)/);
    expect(town.getAttribute("aria-describedby")).toContain("town-dropped");
  });

  it("clears the line the next time the box is used", async () => {
    const user = userEvent.setup();
    await resumeDraft();
    const town = document.getElementById("town") as HTMLInputElement;
    await user.type(town, "St.");
    await user.tab();
    expect(document.getElementById("town-dropped")?.textContent).toMatch(/Left out/);
    await user.click(town);
    expect(document.getElementById("town-dropped")?.textContent).toBe("");
    expect(town.getAttribute("aria-describedby")).not.toContain("town-dropped");
  });

  it("shows a stored name as it is stored and sends it back unchanged", async () => {
    (getMarkingByIdRaw as jest.Mock).mockResolvedValue({
      id: 7, state: "VA", town: "St. Louis", type: "TOWNMARK", images: [], citations: [],
    });
    (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 5, markingId: null, coverId: null, raw: {} });
    open("/edit/7", "/edit/:id");
    const save = await screen.findByRole("button", { name: /save as draft/i });
    const town = document.getElementById("town") as HTMLInputElement;
    await waitFor(() => expect(town.value).toBe("St. Louis"));
    // No line: nothing was typed, so nothing was left out.
    expect(document.getElementById("town-dropped")?.textContent).toBe("");

    fireEvent.click(save);
    await waitFor(() => expect(createSubmission).toHaveBeenCalledTimes(1));
    expect(sentTown()).toBe("St. Louis");
  });
});

describe("labels", () => {
  it("marks the required fields for assistive technology and explains the star", async () => {
    await resumeDraft();
    for (const id of ["marking-type", "state", "town", "inscription-text"]) {
      expect(document.getElementById(id)?.getAttribute("aria-required")).toBe("true");
    }
    expect(document.getElementById("required-fields-note")?.textContent).toMatch(/are required/);
  });

});

describe("Delete Draft", () => {
  it("asks in words, and keeps the draft when the answer is no", async () => {
    const user = userEvent.setup();
    await resumeDraft();
    const opener = screen.getByRole("button", { name: "Delete Draft" });
    await user.click(opener);
    const question = await screen.findByRole("alertdialog", { name: "Delete this draft?" });
    expect(question.textContent).toMatch(/cannot be undone/);
    const keep = screen.getByRole("button", { name: "Keep draft" });
    await waitFor(() => expect(document.activeElement).toBe(keep));

    await user.click(keep);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(deleteOwnSubmission).not.toHaveBeenCalled();
    // Focus is back where the question was asked from.
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("deletes once when the answer is yes, however fast it is given", async () => {
    (deleteOwnSubmission as jest.Mock).mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    await resumeDraft();
    await user.click(screen.getByRole("button", { name: "Delete Draft" }));
    const yes = await screen.findByRole("button", { name: "Delete draft" });
    fireEvent.click(yes);
    fireEvent.click(yes);
    await waitFor(() => expect(deleteOwnSubmission).toHaveBeenCalledTimes(1));
    expect(deleteOwnSubmission).toHaveBeenCalledWith(1);
  });
});

describe("pictures", () => {
  it("opens the file picker from a real button, and says what is accepted", async () => {
    await resumeDraft();
    const input = document.getElementById("marking-images-input") as HTMLInputElement;
    const pick = jest.spyOn(input, "click").mockImplementation(() => {});
    const button = screen.getByRole("button", { name: "Choose pictures" });
    expect(button.tagName).toBe("BUTTON");
    const described = (button.getAttribute("aria-describedby") ?? "").split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expect(described).toMatch(/PNG or JPG, up to 100MB each/);

    fireEvent.click(button);
    expect(pick).toHaveBeenCalledTimes(1);
    // The box around it is no longer one big button: a click in a gap does nothing.
    const zone = document.getElementById("marking-images-zone") as HTMLElement;
    expect(zone.getAttribute("role")).toBeNull();
    fireEvent.click(zone);
    expect(pick).toHaveBeenCalledTimes(1);
  });

  it("shows how far a send has got, and clears it when the send ends", async () => {
    let report: (percent: number) => void = () => {};
    let finish: (value: unknown) => void = () => {};
    (createSubmission as jest.Mock).mockImplementation((_body, options) => {
      report = options.onUploadProgress;
      return new Promise((resolve) => { finish = resolve; });
    });
    const save = await resumeDraft();
    fireEvent.change(document.getElementById("marking-images-input") as HTMLInputElement, {
      target: { files: [new File(["png"], "strike.png", { type: "image/png" })] },
    });
    await screen.findByRole("button", { name: "Add more pictures" });
    fireEvent.click(save);
    await waitFor(() => expect(createSubmission).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("progressbar")).toBeNull();

    act(() => report(40));
    expect((screen.getByRole("progressbar", { name: "Sending pictures" }) as HTMLProgressElement).value).toBe(40);

    await act(async () => { finish({ submissionId: 1, markingId: null, coverId: null, raw: {} }); });
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
  });
});

it("asks for no progress on a send without pictures", async () => {
  (createSubmission as jest.Mock).mockResolvedValue({ submissionId: 1, markingId: null, coverId: null, raw: {} });
  fireEvent.click(await resumeDraft());
  await waitFor(() => expect(createSubmission).toHaveBeenCalledTimes(1));
  expect((createSubmission as jest.Mock).mock.calls[0]).toHaveLength(1);
});

describe("size boxes", () => {
  it("reads a comma as the decimal point, and refuses what it would have to guess", async () => {
    const user = userEvent.setup();
    await resumeDraft();
    const width = screen.getByLabelText("Width in millimetres") as HTMLInputElement;
    await user.type(width, "34,5");
    expect(width.value).toBe("34.5");

    // A second separator: the box keeps what it had and says how to write it.
    await user.type(width, ",");
    expect(width.value).toBe("34.5");
    expect(document.getElementById("width-mm-error")?.textContent).toMatch(/point as the decimal mark/);
    expect(width.getAttribute("aria-invalid")).toBe("true");

    await user.type(width, "{Backspace}");
    expect(width.value).toBe("34.");
    expect(width.getAttribute("aria-invalid")).toBeNull();
  });
});

it("names a picture that was not added, with the reason, under the picture button", async () => {
  // Trello T136: this was a toast that vanished after five seconds.
  await resumeDraft();
  fireEvent.change(document.getElementById("marking-images-input") as HTMLInputElement, {
    target: { files: [new File(["pdf"], "letter.pdf", { type: "application/pdf" })] },
  });
  const alert = await screen.findByText(/Not added, because only PNG or JPG pictures can be used: letter\.pdf\./);
  expect(alert.getAttribute("role")).toBe("alert");
  expect(mockToast).not.toHaveBeenCalled();
});
