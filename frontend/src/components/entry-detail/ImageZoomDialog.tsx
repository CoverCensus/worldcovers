import { useEffect, useState } from "react";
import { Minus, Plus } from "lucide-react";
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
 * Shows one image large, inside the page, on a dark mat. At "Fit" the whole image is visible; each
 * step up widens it and the mat scrolls in both directions, so a marking can be read letter by
 * letter without leaving the record.
 */
export function ImageZoomDialog({
  image,
  onClose,
}: {
  image: ZoomImage | null;
  onClose: () => void;
}) {
  const [step, setStep] = useState(0);

  // A newly opened image always starts at "Fit".
  useEffect(() => {
    setStep(0);
  }, [image?.src]);

  const zoom = ZOOM_STEPS[step];
  // The three buttons use aria-disabled, not disabled, at the ends of the range: a button that
  // disables itself while it has keyboard focus drops that focus to the page (T133, finding T4).
  // Each handler clamps the step, so pressing one at its limit changes nothing.
  const canZoomIn = step < ZOOM_STEPS.length - 1;
  const canZoomOut = step > 0;

  return (
    <Dialog open={image != null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="flex h-[92vh] w-[96vw] max-w-[96vw] flex-col gap-0 p-0 sm:max-w-[96vw]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 pr-14">
          <div className="min-w-0">
            <DialogTitle className="truncate text-base">{image?.alt || "Image"}</DialogTitle>
            <DialogDescription className="sr-only">
              Enlarged image. Use Zoom in and Zoom out to change the size, and scroll to move around.
            </DialogDescription>
          </div>
          <div className="flex items-center gap-2">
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
