/** @jest-environment jsdom */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { CropSelectionDialog } from "@/components/CropSelectionDialog";

// A whole-cover scan, wider than any dialog (the Dwight, Ark. Ter. cover that
// exposed this on woco.dev was 1812 x 1058).
const NATURAL = { width: 1812, height: 1058 };
// The room the dialog gives the image. jsdom lays nothing out, so say so here.
const STAGE_WIDTH = 720;

const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
const originalNaturalWidth = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "naturalWidth");
const originalNaturalHeight = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "naturalHeight");

function restore(target: object, name: string, descriptor: PropertyDescriptor | undefined) {
  if (descriptor) Object.defineProperty(target, name, descriptor);
  else delete (target as Record<string, unknown>)[name];
}

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

function renderDialog(props: { open: boolean; imageUrl: string | null }) {
  return (
    <CropSelectionDialog
      open={props.open}
      onOpenChange={() => {}}
      imageUrl={props.imageUrl}
      title="Crop Marking from Cover image"
      description="Drag a box around the marking."
      saveLabel="Add cropped Marking image"
      onSave={async () => null}
    />
  );
}

/** The box the selection is drawn over; it is sized to the scaled image. */
function loadImageAndGetBox() {
  const img = screen.getByAltText("Select the marking to crop");
  fireEvent.load(img);
  return img.parentElement as HTMLElement;
}

/** The whole image is on screen: as wide as the stage, height in proportion. */
function expectFitted(box: HTMLElement) {
  expect(parseFloat(box.style.width)).toBeCloseTo(STAGE_WIDTH, 3);
  expect(parseFloat(box.style.height)).toBeCloseTo((NATURAL.height * STAGE_WIDTH) / NATURAL.width, 3);
}

describe("CropSelectionDialog fits the image to the dialog", () => {
  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => STAGE_WIDTH });
    Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", { configurable: true, get: () => NATURAL.width });
    Object.defineProperty(HTMLImageElement.prototype, "naturalHeight", { configurable: true, get: () => NATURAL.height });
  });

  afterAll(() => {
    restore(HTMLElement.prototype, "clientWidth", originalClientWidth);
    restore(HTMLImageElement.prototype, "naturalWidth", originalNaturalWidth);
    restore(HTMLImageElement.prototype, "naturalHeight", originalNaturalHeight);
  });

  it("when it opens with the image already known (Markings step, crop from the Cover image)", () => {
    // Open and imageUrl are both set on the first render. The dialog body is
    // portalled and mounts one pass later, so a size read taken on that first
    // pass finds nothing; the image then stayed at natural size and its right
    // side was clipped with no way to scroll to it.
    render(renderDialog({ open: true, imageUrl: "blob:cover" }));

    expectFitted(loadImageAndGetBox());
  });

  it("when the image arrives after the dialog is open (crop an upload)", () => {
    const view = render(renderDialog({ open: true, imageUrl: null }));
    view.rerender(renderDialog({ open: true, imageUrl: "blob:upload" }));

    expectFitted(loadImageAndGetBox());
  });

  it("when it is closed and opened again", () => {
    const view = render(renderDialog({ open: true, imageUrl: "blob:cover" }));
    view.rerender(renderDialog({ open: false, imageUrl: "blob:cover" }));
    view.rerender(renderDialog({ open: true, imageUrl: "blob:cover" }));

    expectFitted(loadImageAndGetBox());
  });
});

// Trello T137 -- a crop could only be started by dragging, and Save stayed
// grey until then. The dialog now opens with a box already drawn.
function openDialog(onSave = jest.fn().mockResolvedValue(null)) {
  render(
    <CropSelectionDialog
      open
      onOpenChange={() => {}}
      imageUrl="blob:scan"
      title="Crop to the marking"
      description="Keep only the marking."
      saveLabel="Save crop"
      onSave={onSave}
    />,
  );
  const image = screen.getByAltText("Select the marking to crop") as HTMLImageElement;
  Object.defineProperty(image, "naturalWidth", { value: 1000 });
  Object.defineProperty(image, "naturalHeight", { value: 500 });
  fireEvent.load(image);
  return { onSave, image };
}

describe("CropSelectionDialog starting box", () => {
  it("opens with a centred box, so Save works without a drag", async () => {
    const { onSave, image } = openDialog();
    const save = screen.getByRole("button", { name: "Save crop" }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));

    fireEvent.click(save);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    // 60% of each side, centred, in the picture's own pixels.
    expect(onSave).toHaveBeenCalledWith({ x: 200, y: 100, width: 600, height: 300 }, image, 0);
  });

  it("gives the box to the keyboard and says how", async () => {
    openDialog();
    await waitFor(() => expect(document.querySelector(".ReactCrop__crop-selection")).toBeTruthy());
    const box = document.querySelector(".ReactCrop__crop-selection") as HTMLElement;
    expect(box.getAttribute("tabindex")).toBe("0");
    expect(screen.getByText(/use the arrow keys/)).toBeTruthy();
  });
});
