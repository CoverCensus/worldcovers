/** @jest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import { ImageZoomDialog } from "./ImageZoomDialog";

describe("ImageZoomDialog", () => {
  it("shows nothing while no image is chosen", () => {
    render(<ImageZoomDialog image={null} onClose={() => {}} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens at Fit, steps up to the largest size and back to Fit", () => {
    render(<ImageZoomDialog image={{ src: "/m.jpg", alt: "Huntsville marking" }} onClose={() => {}} />);
    expect(screen.getByRole("img", { name: "Huntsville marking" })).toBeTruthy();
    const zoomIn = screen.getByRole("button", { name: "Zoom in" }) as HTMLButtonElement;
    const zoomOut = screen.getByRole("button", { name: "Zoom out" }) as HTMLButtonElement;
    expect(zoomOut.disabled).toBe(true);

    fireEvent.click(zoomIn);
    expect(screen.getByText("1.5x")).toBeTruthy();
    expect((screen.getByRole("img", { name: "Huntsville marking" }) as HTMLImageElement).style.width).toBe("150%");

    for (let i = 0; i < 5; i += 1) fireEvent.click(zoomIn);
    expect(screen.getByText("4x")).toBeTruthy();
    expect(zoomIn.disabled).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Fit" }));
    expect(zoomOut.disabled).toBe(true);
  });

  it("tells the page when it is closed", () => {
    const onClose = jest.fn();
    render(<ImageZoomDialog image={{ src: "/m.jpg", alt: "Huntsville marking" }} onClose={onClose} />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
