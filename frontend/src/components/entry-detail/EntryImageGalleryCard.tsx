import { prefersReducedMotion } from "@/lib/motion";
import { Star, ZoomIn } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
  type CarouselApi,
} from "@/components/ui/carousel";
import imageNotAvailable from "@/assets/image-not-available.svg";
import { cn } from "@/lib/utils";
import { CLEAR_OF_GALLERY_ARROWS, GALLERY_NEXT_ARROW, GALLERY_PREVIOUS_ARROW } from "./galleryArrows";
import { ImageFigcaption } from "./ImageFigcaption";
import { ImageZoomDialog } from "./ImageZoomDialog";
import { PictureMat } from "./PictureMat";
import { usePictureZoom } from "./usePictureZoom";
import type { EntryGalleryImage } from "./types";

export function EntryImageGalleryCard({
  images,
  showSubjectBadge,
  placeholderSubjectLabel,
  carouselApi,
  setCarouselApi,
  currentIndex,
  canSetDefaultImage,
  settingDefaultImage,
  onSetDefaultImage,
  title,
  pictureOf = "Cover",
  picturePlace,
}: {
  images: EntryGalleryImage[];
  /**
   * Names what the image is of (issue #138). Optional: callers that have their
   * own surrounding heading omit it and the card renders headerless, exactly as
   * it did before #138.
   */
  title?: string;
  /** What these pictures show, for their text alternative (Trello T135). */
  pictureOf?: string;
  /** The place the record belongs to, when the caller knows it. */
  picturePlace?: string | null;
  /** When true, show subject label badge (marking detail). Cover detail omits this. */
  showSubjectBadge: boolean;
  placeholderSubjectLabel?: string;
  carouselApi: CarouselApi | undefined;
  setCarouselApi: (api: CarouselApi | undefined) => void;
  currentIndex: number;
  canSetDefaultImage?: boolean;
  settingDefaultImage?: boolean;
  onSetDefaultImage?: (index: number) => void;
}) {
  // PoC: the picture shown large inside the page. Trello T135: pictures are described by what
  // the record knows, never by a file name, and the zoom view steps through the same list.
  const zoom = usePictureZoom(
    images,
    () => ({ what: pictureOf, place: picturePlace }),
    (slide) => carouselApi?.scrollTo(slide, true),
  );

  // PoC: with no picture at all, a slim quiet panel instead of a large empty frame.
  if (images.length === 0) {
    return (
      <div className="flex min-h-[7.5rem] items-center justify-center rounded border border-dashed border-input bg-muted/40 px-4 py-6 text-sm text-muted-foreground">
        No image yet
      </div>
    );
  }

  const slides: EntryGalleryImage[] = images;
  const hasArrows = images.length > 1;

  return (
    // PoC: the picture sits on one mat; the card outline is kept only when the card has a title.
    <Card className={title ? "" : "border-0 bg-transparent"}>
      {title && (
        <CardHeader>
          <CardTitle className="font-heading text-lg">{title}</CardTitle>
        </CardHeader>
      )}
      <CardContent className={title ? "p-6 pt-0" : "p-0"}>
        <Carousel setApi={setCarouselApi} className="w-full">
          <CarouselContent>
            {slides.map((img, index) => {
              const src = img.imageUrl || imageNotAvailable;
              // A placeholder is never a picture to enlarge, whichever way it arrives.
              const isPlaceholder =
                images.length === 0 || !img.imageUrl || img.imageUrl === imageNotAvailable;
              const alt = zoom.altFor(index) ?? "No picture available";
              const showDefaultAction =
                canSetDefaultImage === true &&
                onSetDefaultImage != null &&
                img.imageId != null &&
                !isPlaceholder;
              const imageFrame = (
                <PictureMat
                  src={src}
                  alt={alt}
                  width={img.width}
                  height={img.height}
                  placeholder={isPlaceholder}
                  // Trello T135: a click on the picture opens the zoom view, inside the page.
                  // The Enlarge button below is the keyboard's way in.
                  onEnlarge={isPlaceholder ? undefined : () => zoom.open(index)}
                >
                  <div className="absolute top-2 left-2 flex flex-wrap items-center gap-1">
                    {showSubjectBadge && img.subjectLabel && (
                      <Badge variant="secondary">{img.subjectLabel}</Badge>
                    )}
                    {!isPlaceholder && img.isTracing && (
                      <Badge variant="secondary">Tracing</Badge>
                    )}
                  </div>
                </PictureMat>
              );
              return (
                <CarouselItem key={index}>
                  <figure>
                    <div className="relative">
                      {imageFrame}
                      {((!isPlaceholder && img.imageUrl) || showDefaultAction) && (
                        // Under the mat, not over it, so they never cover the picture.
                        // Card C17: named in text, 44 px tall. With arrows on show the row keeps
                        // out of their two strips, so an arrow can never lie on a button.
                        <div className={cn("mt-2 flex flex-wrap justify-end gap-2", hasArrows && CLEAR_OF_GALLERY_ARROWS)}>
                          {showDefaultAction && (
                            <Button
                              type="button"
                              variant="outline"
                              className={
                                img.isDefault
                                  ? "h-auto min-h-11 whitespace-normal border-amber-400 bg-amber-100 text-amber-900 disabled:opacity-100"
                                  : "h-auto min-h-11 whitespace-normal"
                              }
                              disabled={settingDefaultImage || img.isDefault}
                              onClick={() => onSetDefaultImage(index)}
                            >
                              <Star
                                aria-hidden="true"
                                className={`mr-2 h-4 w-4 ${img.isDefault ? "fill-[hsl(var(--brand-gold-ink))] text-[hsl(var(--brand-gold-ink))]" : ""}`}
                              />
                              {img.isDefault ? "Main picture" : "Use as main picture"}
                            </Button>
                          )}
                          {!isPlaceholder && img.imageUrl && (
                            <Button
                              type="button"
                              variant="outline"
                              className="h-11"
                              ref={zoom.enlargeButtonRef(index)}
                              onClick={() => zoom.open(index)}
                            >
                              <ZoomIn className="mr-2 h-4 w-4" aria-hidden="true" />
                              Enlarge
                              {zoom.countFor(index) && <span className="sr-only">, {zoom.countFor(index)}</span>}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                    <ImageFigcaption text={img.description} />
                  </figure>
                </CarouselItem>
              );
            })}
          </CarouselContent>
          {hasArrows && (
            <>
              <CarouselPrevious className={GALLERY_PREVIOUS_ARROW} />
              <CarouselNext className={GALLERY_NEXT_ARROW} />
            </>
          )}
        </Carousel>
        {images.length > 1 && (
          <div className="flex flex-wrap justify-center gap-1 mt-2">
            {images.map((_, index) => (
              // The dot stays small; the button around it is the target: h-11 is 44 px at a 16 px root, 48.4 px at ours.
              <button
                key={index}
                type="button"
                onClick={() => carouselApi?.scrollTo(index, prefersReducedMotion())}
                className="flex h-11 min-w-11 items-center justify-center rounded-full"
                aria-label={`Go to image ${index + 1}`}
                aria-current={index === currentIndex ? "true" : undefined}
              >
                <span
                  aria-hidden="true"
                  className={`h-2 rounded-full transition-all ${index === currentIndex ? "w-6 bg-primary" : "w-2 bg-muted-foreground"}`}
                />
              </button>
            ))}
          </div>
        )}
      </CardContent>
      <ImageZoomDialog {...zoom.dialogProps} />
    </Card>
  );
}
