/** @jest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";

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
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => STAGE_WIDTH });
  Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", { configurable: true, get: () => NATURAL.width });
  Object.defineProperty(HTMLImageElement.prototype, "naturalHeight", { configurable: true, get: () => NATURAL.height });
});

afterAll(() => {
  restore(HTMLElement.prototype, "clientWidth", originalClientWidth);
  restore(HTMLImageElement.prototype, "naturalWidth", originalNaturalWidth);
  restore(HTMLImageElement.prototype, "naturalHeight", originalNaturalHeight);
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
