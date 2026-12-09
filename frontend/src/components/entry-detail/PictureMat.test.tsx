/**
 * @jest-environment jsdom
 */
import "@testing-library/jest-dom";
import { fireEvent, render, screen } from "@testing-library/react";
import { PictureMat } from "./PictureMat";

describe("PictureMat (T129: the picture's space is reserved before it loads)", () => {
  it("gives the picture its stored size, so its box exists before the file arrives", () => {
    render(<PictureMat src="/media/a.jpg" alt="Front" width={2294} height={1165} />);
    const img = screen.getByAltText("Front");
    expect(img).toHaveAttribute("width", "2294");
    expect(img).toHaveAttribute("height", "1165");
    expect(img.parentElement).not.toHaveClass("aspect-[4/3]");
  });

  it("falls back to a fixed 4:3 mat when the stored size is unknown", () => {
    render(<PictureMat src="/media/b.jpg" alt="Old scan" width={0} height={0} />);
    const img = screen.getByAltText("Old scan");
    expect(img).not.toHaveAttribute("width");
    expect(img.parentElement).toHaveClass("aspect-[4/3]");
    expect(img).toHaveClass("object-scale-down");
  });

  it("fits the mat to the picture's own size once a picture of unknown size has loaded", () => {
    render(<PictureMat src="/media/c.jpg" alt="Portrait" width={0} height={0} />);
    const img = screen.getByAltText("Portrait") as HTMLImageElement;
    expect(img.parentElement).toHaveClass("aspect-[4/3]");

    Object.defineProperty(img, "naturalWidth", { value: 600, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: 900, configurable: true });
    fireEvent.load(img);

    expect(screen.getByAltText("Portrait")).toBe(img);
    expect(img).toHaveAttribute("width", "600");
    expect(img).toHaveAttribute("height", "900");
    expect(img).not.toHaveClass("object-scale-down");
    expect(img.parentElement).not.toHaveClass("aspect-[4/3]");
  });

  it("leaves the bundled placeholder at its own size and still draws the overlay", () => {
    render(
      <PictureMat src="/placeholder.svg" alt="No image" placeholder>
        <span>Tracing</span>
      </PictureMat>,
    );
    expect(screen.getByAltText("No image").parentElement).not.toHaveClass("aspect-[4/3]");
    expect(screen.getByText("Tracing")).toBeInTheDocument();
  });

  it("opens the zoom view on a click, without becoming a second keyboard stop (T135)", () => {
    const onEnlarge = jest.fn();
    render(<PictureMat src="/media/a.jpg" alt="Townmark of BENTON, Alabama" width={800} height={600} onEnlarge={onEnlarge} />);
    fireEvent.click(screen.getByAltText("Townmark of BENTON, Alabama"));
    expect(onEnlarge).toHaveBeenCalledTimes(1);
    // The "Enlarge" button under the mat is the control; the mat adds no button of its own.
    expect(screen.queryByRole("button")).toBeNull();
  });
});
