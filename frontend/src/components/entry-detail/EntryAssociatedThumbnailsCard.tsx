import { ArrowLeft, ArrowRight, Crop, Replace, RotateCw, Star, Trash2, Type } from "lucide-react";
import { prefersReducedMotion } from "@/lib/motion";
import { PictureAction } from "@/components/PictureTileActions";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import imageNotAvailable from "@/assets/image-not-available.svg";
import type { CarouselApi } from "@/components/ui/carousel";
import type { EntryGalleryImage } from "./types";
import { UNSAVED_IMAGE_REASON } from "@/lib/coverImageActionState";

export function EntryAssociatedThumbnailsCard({
  images,
  carouselApi,
  currentIndex,
  emptyMessage,
  canReorder,
  reorderingImages,
  deletingImageId,
  onMoveBy,
  onSetDefault,
  onDeleteImage,
  onMoveImage,
  moveImageLabel,
  moveImageDisabledReason = null,
  onCropImage,
  cropImageLabel,
  cropImageDisabledReason = null,
  onRotateImage,
  onEditCaption,
  title = "Associated Thumbnails",
}: {
  images: EntryGalleryImage[];
  carouselApi: CarouselApi | undefined;
  currentIndex: number;
  emptyMessage: string;
  /**
   * Names the screen this card sits on (issue #138). The marking and cover
   * detail screens look alike, and an identical "Associated Thumbnails" on
   * both left people unsure which one they were on. Callers pass the noun for
   * their own screen; the default is the pre-#138 wording so any other caller
   * keeps its current heading.
   */
  title?: string;
  canReorder?: boolean;
  reorderingImages?: boolean;
  deletingImageId?: number | null;
  onMoveBy?: (index: number, offset: -1 | 1) => void;
  onSetDefault?: (index: number) => void;
  onDeleteImage?: (index: number) => void;
  /** Reassign the image to another subject (issue #48), e.g. cover -> marking. */
  onMoveImage?: (index: number) => void;
  moveImageLabel?: string;
  /**
   * Why "move" is disabled right now, or null when it is usable (workspace
   * issues.md #180). Rendered as visible text under the controls, never only
   * as a tooltip: a tooltip on a disabled button is unreliable to reach and
   * invisible to anyone not hovering. An unsaved image (no `imageId`) has its
   * own reason and overrides this one.
   */
  moveImageDisabledReason?: string | null;
  /**
   * Crop a region of this image into another record (Trello T37, workspace
   * issues.md #182): on the cover screen, into an associated Marking that has
   * no image. Same visible-reason rule as move.
   */
  onCropImage?: (index: number) => void;
  cropImageLabel?: string;
  cropImageDisabledReason?: string | null;
  /** Turn a saved image by any angle, in place (Trello T66, issue #193; Cover images). */
  onRotateImage?: (index: number) => void;
  /** Edit a saved image's caption (Trello T87). */
  onEditCaption?: (index: number) => void;
}) {
  return (
    <Card className="shadow-archival-md">
      <CardHeader>
        <CardTitle className="font-heading text-lg">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {images.length === 0 ? (
          <p className="text-sm text-muted-foreground">{emptyMessage}</p>
        ) : (
          // Wraps onto more rows rather than scrolling sideways, so no
          // thumbnail's buttons are cut off at the card's edge.
          <div className="flex flex-wrap gap-3 pb-1">
            {images.map((img, idx) => {
              // Unsaved rows (draft previews, uploads not yet saved) cannot be
              // moved or deleted; that reason wins over a missing destination.
              const unsaved = img.imageId == null;
              const moveReason = unsaved ? UNSAVED_IMAGE_REASON : moveImageDisabledReason;
              const cropReason = unsaved ? UNSAVED_IMAGE_REASON : cropImageDisabledReason;
              const deleteReason = unsaved ? UNSAVED_IMAGE_REASON : null;
              // One line per distinct reason; the unsaved case collapses to one.
              const reasons = [
                onMoveImage ? moveReason : null,
                onCropImage ? cropReason : null,
                onDeleteImage && !onMoveImage && !onCropImage ? deleteReason : null,
                (onEditCaption || onRotateImage) && unsaved ? UNSAVED_IMAGE_REASON : null,
              ].filter((r, i, all): r is string => r != null && all.indexOf(r) === i);
              const showReorder = Boolean(canReorder && onMoveBy && onSetDefault);
              const showRecordActions = Boolean(
                onMoveImage || onCropImage || onRotateImage || onDeleteImage || onEditCaption,
              );
              const hasActions = Boolean(
                canReorder || onDeleteImage || onMoveImage || onCropImage || onRotateImage || onEditCaption,
              );
              // Screen readers hear "Crop, picture 2", so each thumbnail's buttons differ.
              const suffix = `picture ${idx + 1}`;
              return (
              <div
                key={`${img.imageId ?? img.originalFilename ?? "img"}-${idx}`}
                // With buttons under it, a thumbnail takes up to 18rem but never
                // more than the card has; without, just its own size.
                className={`flex flex-col items-center gap-1 ${hasActions ? "w-full min-w-0 max-w-72" : "shrink-0"}`}
              >
                <button
                  type="button"
                  onClick={() => carouselApi?.scrollTo(idx, prefersReducedMotion())}
                  aria-label={`Show image ${idx + 1}`}
                  aria-current={idx === currentIndex ? "true" : undefined}
                  className={`relative h-16 w-16 rounded overflow-hidden transition-all ${idx === currentIndex ? "border-[3px] border-primary" : "border border-border"}`}
                >
                  {/* The button is named "Show image N"; the picture adds nothing to that. */}
                  <img
                    src={img.imageUrl || imageNotAvailable}
                    alt=""
                    className="h-full w-full object-contain bg-muted"
                  />
                </button>
                {hasActions && (
                  // Card C17: every action has its name on screen and a 44 px
                  // target, as on the marking screen (ThumbnailImageActions).
                  <div className="flex w-full flex-col items-stretch gap-1">
                    {showReorder && onMoveBy && onSetDefault && (
                      <div className="grid grid-cols-2 gap-1">
                        <PictureAction
                          label="Move left"
                          icon={<ArrowLeft />}
                          suffix={suffix}
                          disabled={reorderingImages || idx === 0}
                          onClick={() => onMoveBy(idx, -1)}
                        />
                        <PictureAction
                          label="Move right"
                          icon={<ArrowRight />}
                          suffix={suffix}
                          disabled={reorderingImages || idx === images.length - 1}
                          onClick={() => onMoveBy(idx, 1)}
                        />
                        <PictureAction
                          label={img.isDefault ? "Main picture" : "Use as main picture"}
                          icon={<Star className={img.isDefault ? "fill-amber-500 text-amber-600" : undefined} />}
                          suffix={suffix}
                          disabled={reorderingImages || img.isDefault}
                          onClick={() => onSetDefault(idx)}
                        />
                      </div>
                    )}
                    {showRecordActions && (
                      <div className="grid grid-cols-2 gap-1">
                        {onEditCaption && (
                          <PictureAction
                            label="Edit caption"
                            icon={<Type />}
                            suffix={suffix}
                            disabled={reorderingImages || unsaved}
                            onClick={() => onEditCaption(idx)}
                          />
                        )}
                        {onCropImage && (
                          <PictureAction
                            label={cropImageLabel ?? "Crop into another record"}
                            icon={<Crop />}
                            suffix={suffix}
                            disabled={reorderingImages || cropReason != null}
                            onClick={() => onCropImage(idx)}
                          />
                        )}
                        {onRotateImage && (
                          <PictureAction
                            label="Turn"
                            icon={<RotateCw />}
                            suffix={suffix}
                            disabled={reorderingImages || unsaved}
                            onClick={() => onRotateImage(idx)}
                          />
                        )}
                        {onMoveImage && (
                          <PictureAction
                            label={moveImageLabel ?? "Move to another record"}
                            icon={<Replace />}
                            suffix={suffix}
                            disabled={reorderingImages || moveReason != null}
                            onClick={() => onMoveImage(idx)}
                          />
                        )}
                        {onDeleteImage && (
                          <PictureAction
                            label="Delete"
                            icon={<Trash2 />}
                            suffix={suffix}
                            destructive
                            disabled={
                              reorderingImages || unsaved || deletingImageId === img.imageId
                            }
                            onClick={() => onDeleteImage(idx)}
                          />
                        )}
                      </div>
                    )}
                    {reasons.map((reason) => (
                      // Text, not only a tooltip (issues.md 166 / #180).
                      <p
                        key={reason}
                        className="text-center text-sm leading-snug text-muted-foreground"
                      >
                        {reason}
                      </p>
                    ))}
                  </div>
                )}
              </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
