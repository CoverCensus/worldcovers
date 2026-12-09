/**
 * The picture files the Marking and Cover forms accept, and one place that
 * sorts what a person picked or dropped into "added" and "refused, and why".
 * The server enforces the real limits; this only gives the reason at once.
 */
export const MAX_IMAGE_SIZE_MB = 100;
export const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/jpg"];

/** Said next to every "Choose pictures" button: what is accepted, and the other way in. */
export const PICTURE_PICKER_HINT =
  `PNG or JPG, up to ${MAX_IMAGE_SIZE_MB}MB each. You can also drag pictures onto this box.`;

/** How many refused file names a message lists before it says "and N more". */
const MAX_NAMES_LISTED = 5;

export interface SortedImageFiles {
  accepted: File[];
  /** Names of files that are not PNG or JPG. */
  wrongType: string[];
  /** Names of files over MAX_IMAGE_SIZE_MB. */
  tooLarge: string[];
}

export function sortPickedImageFiles(files: File[]): SortedImageFiles {
  const sorted: SortedImageFiles = { accepted: [], wrongType: [], tooLarge: [] };
  for (const file of files) {
    if (!ALLOWED_IMAGE_TYPES.includes((file.type || "").toLowerCase())) sorted.wrongType.push(file.name);
    else if (file.size > MAX_IMAGE_SIZE_MB * 1024 * 1024) sorted.tooLarge.push(file.name);
    else sorted.accepted.push(file);
  }
  return sorted;
}

function listNames(names: string[]): string {
  const shown = names.slice(0, MAX_NAMES_LISTED).join(", ");
  const more = names.length - MAX_NAMES_LISTED;
  return more > 0 ? `${shown} and ${more} more` : shown;
}

/** One plain sentence per reason, naming the files; null when nothing was refused. */
export function refusedImagesMessage({ wrongType, tooLarge }: Pick<SortedImageFiles, "wrongType" | "tooLarge">): string | null {
  const parts: string[] = [];
  if (wrongType.length > 0) {
    parts.push(`Not added, because only PNG or JPG pictures can be used: ${listNames(wrongType)}.`);
  }
  if (tooLarge.length > 0) {
    parts.push(`Not added, because a picture can be at most ${MAX_IMAGE_SIZE_MB}MB: ${listNames(tooLarge)}.`);
  }
  return parts.length > 0 ? parts.join(" ") : null;
}
