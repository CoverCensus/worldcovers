/**
 * Unified Marking service barrel.
 *
 * Re-exports all symbols from ./markings/* so existing callers and Jest mocks
 * against "@/services/markings" stay unchanged.
 */
export * from "./markings/types";
export {
  countyDisplay,
  countyRegions,
  getMarkingListImageUrl,
  mapApiMarkingToRecord,
  normalizeImageUrl,
  primaryRegions,
  regionsDisplay,
  routingStateFromMarkingRecord,
} from "./markings/mappers";
export {
  cropImage,
  deleteImage,
  getImagesForSubject,
  moveImageSubject,
  reorderImages,
  rotateImage,
  updateImageCaption,
  updateImageDisplayOrder,
} from "./markings/images";
export {
  fetchMarkingById,
  getMarkingById,
  getMarkingByIdRaw,
  getMarkingCount,
  getMarkingsPage,
  getMarkingYearRange,
  getRecycleBinMarkings,
  removeMarking,
  resolveMarkingRoutingState,
  restoreMarking,
  updateMarkingReviewed,
} from "./markings/entries";
export {
  COVER_DRAFTS_PAGE_SIZE,
  enrichAssociatedCoversWithDefaultImages,
  getCoverMarkingsByCover,
  getCoverSubmissionDraftsForMarking,
  getMarkingCovers,
  loadAssociatedCoversForMarking,
  loadAssociatedMarkingsForCover,
  postCoverMarkingResubmit,
  postCoverMarkingReview,
} from "./markings/coverMarkings";
export {
  getCoverChangelog,
  getCoverRestorePreview,
  getMarkingChangelog,
  getMarkingRestorePreview,
  restoreCoverVersion,
  restoreMarkingVersion,
} from "./markings/history";
