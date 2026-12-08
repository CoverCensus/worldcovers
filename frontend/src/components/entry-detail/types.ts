/** Shared gallery slide for marking and cover entry detail pages. */
export type EntryGalleryImage = {
  imageUrl: string | null;
  originalFilename?: string;
  /** Shown on marking gallery only (e.g. Townmark, Cover for linked cover images). */
  subjectLabel?: string;
  isDefault: boolean;
  isTracing: boolean;
  imageId: number | null;
  /** Caption (Image.image_description); empty or absent shows none. */
  description?: string;
  /**
   * Stored pixel size (Image.image_width / image_height); 0 or absent when unknown. Used to
   * reserve the picture's space before it loads (T129).
   */
  width?: number;
  height?: number;
};
