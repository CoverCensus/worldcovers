/**
 * @jest-environment jsdom
 */
import { render, screen } from "@testing-library/react";

jest.mock("@/assets/image-not-available.jpg", () => "image-not-available.jpg");

import { EntryAssociatedThumbnailsCard } from "./EntryAssociatedThumbnailsCard";
import type { EntryGalleryImage } from "./types";

const images: EntryGalleryImage[] = [
  {
    imageUrl: "/first.jpg",
    originalFilename: "first.jpg",
    isDefault: true,
    isTracing: false,
    imageId: 1,
  },
  {
    imageUrl: "/second.jpg",
    originalFilename: "second.jpg",
    isDefault: false,
    isTracing: false,
    imageId: 2,
  },
];

describe("EntryAssociatedThumbnailsCard", () => {
  it("groups reorder and record actions into separate rows", () => {
    render(
      <EntryAssociatedThumbnailsCard
        images={images}
        carouselApi={undefined}
        currentIndex={0}
        emptyMessage="No images"
        canReorder
        onMoveBy={jest.fn()}
        onSetDefault={jest.fn()}
        onMoveImage={jest.fn()}
        onDeleteImage={jest.fn()}
      />,
    );

    const left = screen.getAllByRole("button", { name: "Move left, picture 1" })[0];
    const setDefault = screen.getAllByRole("button", { name: "Main picture, picture 1" })[0];
    const move = screen.getAllByRole("button", { name: "Move to another record, picture 1" })[0];
    const remove = screen.getAllByRole("button", { name: "Delete, picture 1" })[0];

    expect(left.parentElement).toBe(setDefault.parentElement);
    expect(move.parentElement).toBe(remove.parentElement);
    expect(left.parentElement).not.toBe(move.parentElement);
    // Visible names, and each thumbnail's buttons tell the pictures apart.
    expect(screen.getByRole("button", { name: "Use as main picture, picture 2" })).toBeTruthy();
    expect(screen.getAllByText("Delete")).toHaveLength(2);
  });

  it("shows record actions without an empty reorder row for one image", () => {
    render(
      <EntryAssociatedThumbnailsCard
        images={[images[0]]}
        carouselApi={undefined}
        currentIndex={0}
        emptyMessage="No images"
        canReorder={false}
        onMoveImage={jest.fn()}
        onDeleteImage={jest.fn()}
      />,
    );

    expect(screen.queryByRole("button", { name: "Move left, picture 1" })).toBeNull();
    expect(screen.getByRole("button", { name: "Move to another record, picture 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete, picture 1" })).toBeTruthy();
  });

  // Workspace issues.md #180 / Trello T37: the cover screen used to hide
  // "Move to marking" when no Marking was linked (issues.md 166 on the other
  // detail screen). The control must stay, disabled, with the reason as text.
  it("keeps the move control visible and disabled with its reason when there is no destination", () => {
    render(
      <EntryAssociatedThumbnailsCard
        images={[images[0]]}
        carouselApi={undefined}
        currentIndex={0}
        emptyMessage="No images"
        canReorder={false}
        onMoveImage={jest.fn()}
        moveImageLabel="Move to marking"
        moveImageDisabledReason="This cover has no associated Marking to move the image to."
        onDeleteImage={jest.fn()}
      />,
    );

    const move = screen.getByRole("button", { name: "Move to marking, picture 1" });
    expect(move.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/no associated Marking/)).toBeTruthy();
    // Delete is unaffected by a missing move destination.
    expect(screen.getByRole("button", { name: "Delete, picture 1" }).hasAttribute("disabled")).toBe(false);
  });

  it("shows move and delete disabled for an unsaved image instead of hiding them", () => {
    render(
      <EntryAssociatedThumbnailsCard
        images={[{ ...images[0], imageId: null }]}
        carouselApi={undefined}
        currentIndex={0}
        emptyMessage="No images"
        canReorder={false}
        onMoveImage={jest.fn()}
        moveImageLabel="Move to marking"
        onDeleteImage={jest.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Move to marking, picture 1" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Delete, picture 1" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/not been saved/)).toBeTruthy();
  });
});
