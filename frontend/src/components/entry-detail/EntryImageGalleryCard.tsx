import { useState } from "react";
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
import { ImageFigcaption } from "./ImageFigcaption";
import { ImageZoomDialog, type ZoomImage } from "./ImageZoomDialog";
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
}: {
  images: EntryGalleryImage[];
  /**
   * Names what the image is of (issue #138). Optional: callers that have their
   * own surrounding heading omit it and the card renders headerless, exactly as
   * it did before #138.
   */
  title?: string;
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
  // PoC: the image shown large inside the page (null when closed).
  const [zoomImage, setZoomImage] = useState<ZoomImage | null>(null);

  // PoC: with no picture at all, a slim quiet panel instead of a large empty frame.
  if (images.length === 0) {
    return (
      <div className="flex min-h-[7.5rem] items-center justify-center rounded border border-dashed border-input bg-muted/40 px-4 py-6 text-sm text-muted-foreground">
        No image yet
      </div>
    );
  }

  const slides: EntryGalleryImage[] = images;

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
              const alt = img.originalFilename || `Image ${index + 1}`;
              const isPlaceholder = !img.imageUrl;
              const showDefaultAction =
                canSetDefaultImage === true &&
                onSetDefaultImage != null &&
                img.imageId != null &&
                !isPlaceholder;
              const imageFrame = (
                <div className="relative flex w-full min-h-[14rem] items-center justify-center rounded bg-muted p-4 overflow-hidden">
                  {/* The mat takes the picture's height: a large scan is fitted to at most 640px
                      tall, a small one is shown at its own size, never blown up. */}
                  <img
                    src={src}
                    alt={alt}
                    className="h-auto max-h-[min(70vh,640px)] w-auto max-w-full object-contain"
                  />
                  <div className="absolute top-2 left-2 flex flex-wrap items-center gap-1">
                    {showSubjectBadge && img.subjectLabel && (
                      <Badge variant="secondary">{img.subjectLabel}</Badge>
                    )}
                    {!isPlaceholder && img.isTracing && (
                      <Badge variant="secondary">Tracing</Badge>
                    )}
                  </div>
                </div>
              );
              return (
                <CarouselItem key={index}>
                  <figure>
                    <div className="relative">
                      {img.imageUrl ? (
                        <a
                          href={img.imageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`Open ${alt} in new tab`}
                          className="block"
                        >
                          {imageFrame}
                        </a>
                      ) : (
                        imageFrame
                      )}
                      {(img.imageUrl || showDefaultAction) && (
                        // Under the mat, not over it, so they never cover the picture.
                        // Card C17: named in text, 44 px tall.
                        <div className="mt-2 flex flex-wrap justify-end gap-2">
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
                          {img.imageUrl && (
                            <Button
                              type="button"
                              variant="outline"
                              className="h-11"
                              onClick={() => setZoomImage({ src: img.imageUrl as string, alt })}
                            >
                              <ZoomIn className="mr-2 h-4 w-4" aria-hidden="true" />
                              Enlarge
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
          {images.length > 1 && (
            <>
              <CarouselPrevious className="left-2" />
              <CarouselNext className="right-2" />
            </>
          )}
        </Carousel>
        {images.length > 1 && (
          <div className="flex justify-center gap-1 mt-4">
            {images.map((_, index) => (
              // The dot stays small; the button around it is the 24 px target WCAG 2.5.8 asks for.
              <button
                key={index}
                type="button"
                onClick={() => carouselApi?.scrollTo(index)}
                className="flex h-6 min-w-6 items-center justify-center rounded-full"
                aria-label={`Go to image ${index + 1}`}
                aria-current={index === currentIndex ? "true" : undefined}
              >
                <span
                  aria-hidden="true"
                  className={`h-2 rounded-full transition-all ${index === currentIndex ? "w-6 bg-primary" : "w-2 bg-muted-foreground/60"}`}
                />
              </button>
            ))}
          </div>
        )}
      </CardContent>
      <ImageZoomDialog image={zoomImage} onClose={() => setZoomImage(null)} />
    </Card>
  );
}
