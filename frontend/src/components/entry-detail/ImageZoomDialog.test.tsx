/** @jest-environment jsdom */
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { ImageZoomDialog, type ZoomImage } from "./ImageZoomDialog";

const one: ZoomImage[] = [{ src: "/m.jpg", alt: "Huntsville marking" }];
const three: ZoomImage[] = [
  { src: "/a.jpg", alt: "Townmark of BENTON, Alabama, picture 1 of 3" },
  { src: "/b.jpg", alt: "Townmark of BENTON, Alabama, picture 2 of 3" },
  { src: "/c.jpg", alt: "Townmark of BENTON, Alabama, picture 3 of 3" },
];

/** The dialog with the page's part of the job: holding which picture is open. */
function Zoom({ images, start = 0 }: { images: ZoomImage[]; start?: number }) {
  const [index, setIndex] = useState<number | null>(start);
  return <ImageZoomDialog images={images} index={index} onIndexChange={setIndex} onClose={() => setIndex(null)} />;
}

describe("ImageZoomDialog", () => {
  it("shows nothing while no image is chosen", () => {
    render(<ImageZoomDialog images={one} index={null} onIndexChange={() => {}} onClose={() => {}} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens at Fit, steps up to the largest size and back to Fit", () => {
    render(<Zoom images={one} />);
    expect(screen.getByRole("img", { name: "Huntsville marking" })).toBeTruthy();
    const zoomIn = screen.getByRole("button", { name: "Zoom in" }) as HTMLButtonElement;
    const zoomOut = screen.getByRole("button", { name: "Zoom out" }) as HTMLButtonElement;
    // aria-disabled, not disabled: the button keeps keyboard focus at the end of the range.
    expect(zoomOut.getAttribute("aria-disabled")).toBe("true");
    expect(zoomOut.disabled).toBe(false);

    fireEvent.click(zoomIn);
    expect(screen.getByText("1.5x")).toBeTruthy();
    expect((screen.getByRole("img", { name: "Huntsville marking" }) as HTMLImageElement).style.width).toBe("150%");

    for (let i = 0; i < 5; i += 1) fireEvent.click(zoomIn);
    expect(screen.getByText("4x")).toBeTruthy();
    expect(zoomIn.getAttribute("aria-disabled")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Fit" }));
    expect(zoomOut.getAttribute("aria-disabled")).toBe("true");
    // Pressing a button at its limit changes nothing.
    fireEvent.click(zoomOut);
    expect(screen.getByText("Fit", { selector: "span" })).toBeTruthy();
  });

  it("tells the page when it is closed", () => {
    const onClose = jest.fn();
    render(<ImageZoomDialog images={one} index={0} onIndexChange={() => {}} onClose={onClose} />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // Trello T135.
  it("offers no previous or next for a single picture, and links to the full-size file", () => {
    render(<Zoom images={one} />);
    expect(screen.queryByRole("button", { name: "Next picture" })).toBeNull();
    const link = screen.getByRole("link", { name: /Full-size file/ });
    expect(link.getAttribute("href")).toBe("/m.jpg");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  it("steps through the pictures with its buttons and stops at the ends without losing them", () => {
    render(<Zoom images={three} />);
    const previous = screen.getByRole("button", { name: "Previous picture" }) as HTMLButtonElement;
    const next = screen.getByRole("button", { name: "Next picture" }) as HTMLButtonElement;
    expect(screen.getByText("1 of 3")).toBeTruthy();
    expect(previous.getAttribute("aria-disabled")).toBe("true");
    expect(previous.disabled).toBe(false);

    fireEvent.click(next);
    fireEvent.click(next);
    expect(screen.getByRole("img", { name: "Townmark of BENTON, Alabama, picture 3 of 3" })).toBeTruthy();
    expect(next.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(next);
    expect(screen.getByText("3 of 3")).toBeTruthy();

    fireEvent.click(previous);
    expect(screen.getByRole("img", { name: "Townmark of BENTON, Alabama, picture 2 of 3" })).toBeTruthy();
  });

  it("steps with the arrow keys at Fit, and leaves them to the mat once zoomed in", () => {
    render(<Zoom images={three} />);
    const dialog = screen.getByRole("dialog");
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expect(screen.getByText("2 of 3")).toBeTruthy();
    fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    expect(screen.getByText("1 of 3")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.keyDown(dialog, { key: "ArrowRight" });
    expect(screen.getByText("1 of 3")).toBeTruthy();
    // A new picture starts again at Fit.
    fireEvent.click(screen.getByRole("button", { name: "Next picture" }));
    expect(screen.getByText("Fit", { selector: "span" })).toBeTruthy();
  });
});
