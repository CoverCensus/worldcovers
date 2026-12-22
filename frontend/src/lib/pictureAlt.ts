/**
 * The text alternative of a catalog picture (Trello T135, WCAG 1.1.1).
 *
 * Pictures used to be described by their uploaded file name ("Marking-10383-5395.jpg"), which
 * says nothing to someone who cannot see them. The words here come from what the record
 * knows: what the picture is of, where, which one of how many, and whether it is a tracing.
 */
export interface PictureAltInput {
  /** What the picture shows: "Townmark", "Cover", "Cover with the townmark". */
  what: string;
  /** The place the Marking or Cover belongs to, e.g. "BENTON, Alabama"; left out when unknown. */
  place?: string | null;
  /** Zero-based position among the record's pictures. */
  index: number;
  total: number;
  isTracing?: boolean;
  /**
   * The picture's caption. Pass it only where the caption is not shown next to the picture
   * (the zoom view); beside a visible caption it would be read out twice.
   */
  caption?: string | null;
}

export function pictureAlt({ what, place, index, total, isTracing = false, caption }: PictureAltInput): string {
  const where = place?.trim();
  const subject = `${what.trim() || "Picture"}${where ? ` of ${where}` : ""}`;
  const parts = [subject];
  if (isTracing) parts.push("tracing");
  if (total > 1) parts.push(`picture ${index + 1} of ${total}`);
  const note = caption?.trim();
  return note ? `${parts.join(", ")}. ${note}` : parts.join(", ");
}
