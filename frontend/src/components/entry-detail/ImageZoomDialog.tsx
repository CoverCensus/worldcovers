import { useEffect, useState, type KeyboardEvent } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";

/** PoC second pass. An image and the words that describe it. */
export interface ZoomImage {
  src: string;
  alt: string;
}

// Fit to the window first, then fixed steps. A scan is rarely worth more than 4x.
const ZOOM_STEPS = [1, 1.5, 2, 3, 4] as const;

/**
 * Shows one of a record's pictures large, inside the page, on a dark mat. At "Fit" the whole
 * image is visible; each step up widens it and the mat scrolls in both directions, so a marking
 * can be read letter by letter without leaving the record.
 *
 * Trello T135: the view steps through all of the record's pictures (Previous / Next picture,
 * or the Left and Right arrow keys while at "Fit"), and carries the link to the full-size file
 * that clicking the picture used to open.
 */
export function ImageZoomDialog({
  images,
  index,
  onIndexChange,
  onClose,
  onCloseAutoFocus,
}: {
  images: ZoomImage[];
  /** Which picture is open; null when the view is closed. */
  index: number | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  /**
   * Where focus goes when the view closes. The shared dialog returns it to whatever opened the
   * view unless this calls preventDefault; a gallery uses it to focus the picture now showing.
   */
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const [step, setStep] = useState(0);
  const image = index != null ? (images[index] ?? null) : null;

  // A newly opened image always starts at "Fit".
  useEffect(() => {
    setStep(0);
  }, [image?.src]);

  const zoom = ZOOM_STEPS[step];
  // Every button here uses aria-disabled, not disabled, at the end of its range: a button that
  // disables itself while it has keyboard focus drops that focus to the page (T133, finding T4).
  // Each handler clamps, so pressing one at its limit changes nothing.
  const canZoomIn = step < ZOOM_STEPS.length - 1;
  const canZoomOut = step > 0;
  const hasSeveral = images.length > 1;
  const canGoBack = index != null && index > 0;
  const canGoOn = index != null && index < images.length - 1;
  const go = (offset: -1 | 1) => {
    if (index == null) return;
    const next = index + offset;
    if (next >= 0 && next < images.length) onIndexChange(next);
  };

  // Left and Right step through the pictures only at "Fit". Zoomed in, the arrow keys belong to
  // the mat, which scrolls with them.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!hasSeveral || step !== 0) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "ArrowLeft") go(-1);
    else if (event.key === "ArrowRight") go(1);
    else return;
    event.preventDefault();
  };

  return (
    <Dialog open={image != null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        onKeyDown={onKeyDown}
        onCloseAutoFocus={onCloseAutoFocus}
        className="flex h-[92vh] w-[96vw] max-w-[96vw] flex-col gap-0 p-0 sm:max-w-[96vw]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 pr-14">
          <div className="min-w-0">
            <DialogTitle className="truncate text-base">{image?.alt || "Image"}</DialogTitle>
            <DialogDescription className="sr-only">
              Enlarged picture. Use Zoom in and Zoom out to change the size, and scroll to move around.
              {hasSeveral ? " At Fit, the Left and Right arrow keys show the previous and next picture." : ""}
            </DialogDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {hasSeveral && index != null && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11"
                  aria-disabled={!canGoBack}
                  onClick={() => go(-1)}
                >
                  <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
                  Previous picture
                </Button>
                <span className="whitespace-nowrap text-sm tabular-nums" aria-live="polite">
                  {index + 1} of {images.length}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  className="h-11"
                  aria-disabled={!canGoOn}
                  onClick={() => go(1)}
                >
                  Next picture
                  <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
                </Button>
              </>
            )}
            <Button
              type="button"
              variant="outline"
              className="h-11"
              aria-disabled={!canZoomOut}
              onClick={() => setStep((s) => Math.max(0, s - 1))}
            >
              <Minus className="mr-2 h-4 w-4" aria-hidden="true" />
              Zoom out
            </Button>
            <span className="w-14 text-center text-sm tabular-nums" aria-live="polite">
              {step === 0 ? "Fit" : `${zoom}x`}
            </span>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              aria-disabled={!canZoomIn}
              onClick={() => setStep((s) => Math.min(ZOOM_STEPS.length - 1, s + 1))}
            >
              <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
              Zoom in
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-11"
              aria-disabled={step === 0}
              onClick={() => setStep(0)}
            >
              Fit
            </Button>
            {image && (
              <Button asChild variant="outline" className="h-11">
                <a href={image.src} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="mr-2 h-4 w-4" aria-hidden="true" />
                  Full-size file
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </Button>
            )}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto bg-foreground">
          {image &&
            (step === 0 ? (
              <div className="flex h-full w-full items-center justify-center p-4">
                <img
                  src={image.src}
                  alt={image.alt}
                  className="max-h-full max-w-full object-contain"
                />
              </div>
            ) : (
              <img
                src={image.src}
                alt={image.alt}
                className="block max-w-none"
                style={{ width: `${zoom * 100}%` }}
              />
            ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
