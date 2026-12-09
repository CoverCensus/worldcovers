/** @jest-environment jsdom */
// Trello T137 -- a crop could only be started by dragging, and Save stayed
// grey until then. The dialog now opens with a box already drawn.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CropSelectionDialog } from "./CropSelectionDialog";

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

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
