import type { ComparisonRow } from "@/lib/editComparison";
import type { DateSeenGranularity } from "@/lib/partialDate";

export interface MarkingApiResponse {
  count: number | null;
  next: string | null;
  previous: string | null;
  results: unknown[];
  count_capped?: boolean;
}

export interface MarkingIdNameRef {
  id: number;
  name: string;
}

export type MarkingTypeValue = "TOWNMARK" | "RATEMARK" | "AUXMARK";

/** Image attached to a Marking or Cover via (subject_type, subject_id). */
export interface MarkingImage {
  imageId: number;
  subjectType: "COVER" | "MARKING";
  subjectId: number;
  imageUrl: string | null;
  imageView: string;
  originalFilename: string;
  storageFilename: string;
  imageDescription: string;
  isTracing: boolean;
  displayOrder: number;
  imageWidth: number;
  imageHeight: number;
}

export type ImageSubjectType = MarkingImage["subjectType"];

export type CropDestination = {
  subjectType: "MARKING";
  subjectId: number;
  imageView?: "FULL" | "DETAIL";
};

export interface MarkingCitationReferenceWork {
  id: number;
  code: string | null;
  title: string;
  authorship: string;
  publisher: string;
  publicationYear: number | null;
  edition: string;
  volume: string;
  isbn: string;
  url: string;
}

export interface MarkingCitation {
  id: number;
  catalogNumber: string;
  citationDetail: string;
  referenceWork: MarkingCitationReferenceWork | null;
}

export interface MarkingRegion {
  id: number;
  name: string;
  abbrev: string;
  regionTier: string;
}

export interface AssociatedDateSeen {
  id: number;
  date: string | null;
  granularity: DateSeenGranularity;
  dateYear: number | null;
  dateMonth: number | null;
  dateDay: number | null;
}

/** Canonical UI shape for a marking row (list or detail). */
export interface MarkingRecord {
  id: number;
  code: string;
  type: MarkingTypeValue;
  catalogTxt: string;
  inscriptionTxt: string;
  desc: string;
  isManuscript: boolean;
  isIrreg: boolean | null;
  width: string | null;
  height: string | null;
  sizeDisplay: string | null;
  dateFmt: string;
  impression: string;
  rateVal: string | null;
  postOfficeId: number | null;
  shapeId: number | null;
  letteringId: number | null;
  colorId: number | null;
  state: string;
  stateAbbrev: string;
  crossListedPreStatehood?: boolean;
  town: string;
  shapeName: string;
  letteringName: string;
  colorName: string;
  colorHex?: string;
  postOfficeName: string;
  regionName: string;
  regions: MarkingRegion[];
  earliestSeen: string | null;
  earliestSeenGranularity: string | null;
  earliestSeenCoverId: number | null;
  latestSeen: string | null;
  latestSeenGranularity: string | null;
  latestSeenCoverId: number | null;
  datesSeen: AssociatedDateSeen[];
  mainImage: MarkingImage | null;
  secondImage: MarkingImage | null;
  images: MarkingImage[];
  citations: MarkingCitation[];
  isRemoved: boolean;
  canRemove: boolean;
  canEditDates: boolean;
  removedAt?: string | null;
  removedByUsername?: string | null;
  removalReason?: string;
  isReviewed: boolean;
  displaySubmitterName: boolean;
  submitterName: string | null;
  commentForEditor: string;
  editorFeedback: string;
  vphcProvenance: Record<string, unknown> | null;
}

export interface MarkingChangelogEvent {
  event_id: number;
  transaction_uuid: string;
  timestamp: string;
  action: string;
  action_label: string;
  actor: string | null;
  actor_email: string | null;
  source: string;
  submission_id: number | null;
  version_no: number | null;
  summary: string;
  diff: Array<{ field: string; before: unknown; after: unknown }>;
  caption_change?: { previous: string; caption: string } | null;
}

export interface MarkingVersionRow {
  version_no: number;
  created_at: string;
  created_by: string | null;
  transaction_id: number | null;
  action?: string | null;
  action_label?: string | null;
  snapshot?: {
    catalog_txt?: string;
    code?: string;
    town?: string;
    state?: string;
    type?: string;
    inscription_txt?: string;
    desc?: string;
    is_manuscript?: boolean;
    impression?: string;
    is_irreg?: boolean | null;
    shape_id?: number | null;
    lettering_id?: number | null;
    color_id?: number | null;
    date_fmt?: string;
    rate_val?: number | string | null;
    width?: number | string | null;
    height?: number | string | null;
  };
}

export interface MarkingChangelogResponse {
  id: number;
  events: MarkingChangelogEvent[];
  versions: MarkingVersionRow[];
  approved_versions?: MarkingVersionRow[];
}

export interface MarkingYearRange {
  earliestYear: number | null;
  latestYear: number | null;
}

export interface GetMarkingsPageResult {
  results: MarkingRecord[];
  count: number | null;
  next: string | null;
  previous: string | null;
  count_capped?: boolean;
}

export type RestorePreviewRelationship = {
  added: number;
  removed: number;
  kept: number;
  skipped: number;
};

export interface RestorePreview {
  entry_type: "marking" | "cover";
  entry_id: number;
  version_no: number;
  version_created_at: string | null;
  version_action_label: string | null;
  fields: ComparisonRow[];
  relationships: Record<string, RestorePreviewRelationship>;
  limitations: string[];
  has_changes: boolean;
}

export type RestorePreviewResult =
  | { ok: true; preview: RestorePreview }
  | { ok: false; message: string };

export type RestoreVersionResult =
  | { ok: true; detail: string; newVersionNo: number; limitations: string[] }
  | { ok: false; message: string };

export interface AssociatedCoverDetails {
  id: number;
  code: string | null;
  colorId: number | null;
  colorName: string;
  type: string | null;
  width: string | null;
  height: string | null;
  hasAdhesive: boolean | null;
  isInstitutional: boolean | null;
  displaySubmitterName: boolean;
  canChangeSubmitterName: boolean;
  description: string;
  datesSeen: AssociatedDateSeen[];
}

export type CoverMarkingReviewStatus = "pending" | "approved" | "rejected" | "needs_revision";

export interface AssociatedCover {
  id: number;
  reviewStatus: CoverMarkingReviewStatus;
  reviewNotes: string | null;
  reviewedAt: string | null;
  reviewerUsername: string;
  isBackstamp: boolean;
  placement: string | null;
  contributorComment?: string | null;
  coverDetails: AssociatedCoverDetails | null;
  submissionDraftId?: number;
  submissionStatus?: string;
  displayLabel?: string;
  defaultImageUrl?: string | null;
}

export type MarkingCoversResult = {
  covers: AssociatedCover[];
  error: string | null;
};

export interface CoverMarkingLink {
  id: number;
  coverId: number;
  markingId: number;
  isBackstamp: boolean;
  reviewStatus: CoverMarkingReviewStatus;
  reviewNotes: string | null;
}

export type CoverMarkingsByCoverResult = {
  links: CoverMarkingLink[];
  error: string | null;
};

export type AssociatedMarkingOnCover = {
  link: CoverMarkingLink;
  marking: MarkingRecord;
  defaultImageUrl: string | null;
};

export type CoverMarkingReviewActionApi = "approve" | "reject" | "request-revision";
