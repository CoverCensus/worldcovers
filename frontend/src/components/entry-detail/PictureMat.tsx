import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { reservedPictureBox } from "@/lib/pictureBox";

/**
 * The mat a gallery picture sits on (marking and cover detail pages).
 *
 * T129: the mat is sized before the picture loads, so the page below it does not jump.
 * - Stored pixel size known: the <img> carries it as width/height (the browser derives the
 *   ratio from them) and gets its final CSS width, so its box is complete with no file yet.
 *   A large scan is still fitted to at most 640px tall and a small tracing is still drawn at
 *   its own size, never blown up.
 * - Size unknown: a fixed 4:3 mat holds the space only until the picture has loaded. The
 *   picture's own size then takes the place of the stored one, so the mat ends up fitted
 *   exactly as above. A picture that fails to load keeps the 4:3 mat.
 * - Placeholder ("no image" artwork, bundled with the page): left at its own size.
 *
 * T135: with `onEnlarge`, clicking the mat opens the zoom view. That is a convenience for the
 * mouse only: the "Enlarge" button under the mat is the one control keyboard and screen-reader
 * users meet, so the mat is not a second tab stop and does not repeat the picture's words.
 */
export function PictureMat({
  src,
  alt,
  width,
  height,
  placeholder = false,
  onEnlarge,
  children,
}: {
  src: string;
  alt: string;
  /** Stored pixel size of the picture (Image.image_width / image_height); 0 or absent = unknown. */
  width?: number | null;
  height?: number | null;
  /** True for the bundled "no image" artwork, which needs no reserved box. */
  placeholder?: boolean;
  /** Opens the zoom view when the mat is clicked; omit for a picture that cannot be enlarged. */
  onEnlarge?: () => void;
  /** Overlay drawn on the mat (badges). */
  children?: ReactNode;
}) {
  const imgRef = useRef<HTMLImageElement>(null);
  // The loaded picture's own size, kept with the src it belongs to so a new picture starts over.
  const [loaded, setLoaded] = useState<{ src: string; width: number; height: number } | null>(null);

  const storedBox = placeholder ? null : reservedPictureBox(width, height);
  const awaitsOwnSize = !placeholder && storedBox == null;
  const ownBox =
    awaitsOwnSize && loaded?.src === src ? reservedPictureBox(loaded.width, loaded.height) : null;
  const box = storedBox ?? ownBox;
  const useFallbackBox = !placeholder && box == null;

  useEffect(() => {
    // A cached picture can be complete before React attaches onLoad, so no load event arrives.
    const img = imgRef.current;
    if (awaitsOwnSize && img?.complete) {
      setLoaded({ src, width: img.naturalWidth, height: img.naturalHeight });
    }
  }, [awaitsOwnSize, src]);

  return (
    <div
      onClick={onEnlarge}
      className={cn(
        "relative flex w-full min-h-[14rem] items-center justify-center rounded bg-muted p-4 overflow-hidden",
        useFallbackBox && "aspect-[4/3] max-h-[min(70vh,640px)]",
        onEnlarge && "cursor-zoom-in",
      )}
    >
      {/* One <img> for every state, so the switch from the reserved box to the fitted one
          never remounts (and never refetches) the picture. */}
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        width={box?.width}
        height={box?.height}
        style={box ? { width: box.cssWidth } : undefined}
        onLoad={
          awaitsOwnSize
            ? (event) =>
                setLoaded({
                  src,
                  width: event.currentTarget.naturalWidth,
                  height: event.currentTarget.naturalHeight,
                })
            : undefined
        }
        className={
          box
            ? "h-auto max-h-[min(70vh,640px)] max-w-full object-contain"
            : useFallbackBox
              ? "absolute inset-4 h-[calc(100%-2rem)] w-[calc(100%-2rem)] object-scale-down"
              : "h-auto max-h-[min(70vh,640px)] w-auto max-w-full object-contain"
        }
      />
      {children}
    </div>
  );
}
