/**
 * Reserving the space of a gallery picture before it loads (T129).
 *
 * The API stores each image's pixel size (Image.image_width / image_height). Knowing it up
 * front lets the page draw the picture's box at its final size, so nothing below it jumps
 * when the file arrives.
 */

/** Tallest a gallery picture is drawn. Keep in step with the max-h class in PictureMat. */
export const PICTURE_MAX_HEIGHT_CSS = "min(70vh, 640px)";

/**
 * Stored sizes at or below this are not real: 0 means the row never recorded one, and 1 is
 * the upload fallback in services/markings.ts when the browser could not read the file.
 */
const UNKNOWN_PIXEL_SIZE_MAX = 1;

export interface ReservedPictureBox {
  /** Stored pixel size, for the <img> width and height attributes (they carry the ratio). */
  width: number;
  height: number;
  /**
   * CSS width of the drawn picture: never wider than its column, never larger than its own
   * size, and never taller than PICTURE_MAX_HEIGHT_CSS once the ratio is applied.
   */
  cssWidth: string;
}

function isKnownPixelSize(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > UNKNOWN_PIXEL_SIZE_MAX;
}

/** The box to reserve for a picture, or null when its stored size is unknown. */
export function reservedPictureBox(
  width: number | null | undefined,
  height: number | null | undefined,
): ReservedPictureBox | null {
  if (!isKnownPixelSize(width) || !isKnownPixelSize(height)) return null;
  return {
    width,
    height,
    cssWidth: `min(100%, ${width}px, calc(${PICTURE_MAX_HEIGHT_CSS} * ${width} / ${height}))`,
  };
}
