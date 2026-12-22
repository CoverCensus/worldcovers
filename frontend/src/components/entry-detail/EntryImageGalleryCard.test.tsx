/** @jest-environment jsdom */
import { render, screen } from "@testing-library/react";
import imageNotAvailable from "@/assets/image-not-available.svg";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EntryImageGalleryCard } from "./EntryImageGalleryCard";
import { CLEAR_OF_GALLERY_ARROWS, GALLERY_NEXT_ARROW, GALLERY_PREVIOUS_ARROW } from "./galleryArrows";
import type { EntryGalleryImage } from "./types";

// The Enlarge button and the carousel's arrows. jsdom lays nothing out, so these tests hold the
// structure the layout guarantee rests on (see galleryArrows.ts); they cannot see an overlap.

beforeAll(() => {
  // jsdom lacks these; the carousel library calls them.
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
});

const picture: EntryGalleryImage = { imageUrl: "/media/a.png", isDefault: false, isTracing: false, imageId: 1, width: 800, height: 600 };

function showGallery(images: EntryGalleryImage[]) {
  return render(<TooltipProvider><EntryImageGalleryCard
    images={images}
    showSubjectBadge={false}
    carouselApi={undefined}
    setCarouselApi={() => {}}
    currentIndex={0}
  /></TooltipProvider>);
}

const classesOf = (element: Element | null | undefined) => (element?.getAttribute("class") ?? "").split(/\s+/);

it("keeps each Enlarge button out of the two strips the arrows sit in", () => {
  showGallery([picture, { ...picture, imageUrl: "/media/b.png", imageId: 2 }]);

  const previous = screen.getByRole("button", { name: "Previous slide" });
  const next = screen.getByRole("button", { name: "Next slide" });
  expect(classesOf(previous)).toContain(GALLERY_PREVIOUS_ARROW);
  expect(classesOf(next)).toContain(GALLERY_NEXT_ARROW);

  for (const name of ["Enlarge, picture 1 of 2", "Enlarge, picture 2 of 2"]) {
    const enlarge = screen.getByRole("button", { name }) as HTMLButtonElement;
    // The row under the picture keeps clear of both strips, so no button in it can be under an arrow.
    expect(classesOf(enlarge.parentElement)).toContain(CLEAR_OF_GALLERY_ARROWS);
    // Under the picture, not on it: the row follows the mat in the page.
    const mat = enlarge.closest("figure")?.querySelector("img")?.parentElement as HTMLElement;
    expect(mat.contains(enlarge)).toBe(false);
    expect(mat.compareDocumentPosition(enlarge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A real button in the tab order, 44 px tall (h-11).
    expect(enlarge.tabIndex).toBe(0);
    expect(enlarge.disabled).toBe(false);
    expect(classesOf(enlarge)).toContain("h-11");
  }
});

it("leaves the row at full width when there is one picture and so no arrows", () => {
  showGallery([picture]);

  expect(screen.queryByRole("button", { name: "Next slide" })).toBeNull();
  const enlarge = screen.getByRole("button", { name: "Enlarge" });
  expect(classesOf(enlarge.parentElement)).not.toContain(CLEAR_OF_GALLERY_ARROWS);
});

it("offers no Enlarge for a placeholder picture", () => {
  showGallery([{ ...picture, imageUrl: imageNotAvailable, imageId: null }, { ...picture, imageUrl: null, imageId: null }]);

  expect(screen.queryByRole("button", { name: /Enlarge/ })).toBeNull();
});
