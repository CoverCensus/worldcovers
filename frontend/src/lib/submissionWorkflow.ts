/**
 * Pure TypeScript state, validation, hydration, payload builders, and
 * save/submit/approve orchestration for the unified reverse workflow
 * (Covers -> Markings -> Review).
 *
 * Kept free of React/DOM so all state transitions, validation rules,
 * Decision 2 link-only Cover Edit promotion, Decision 3 Editor whole-batch
 * Submit & Approve, and Decision 4 multi-Region routing can be unit-tested
 * directly.
 */
import { SubmissionFormData, type SubmittedData } from "@/lib/submission";
import {
  appendSubmissionCitations,
  parseCitationDetail,
  referenceDetailsForForm,
  type ReferenceDetailInput,
} from "@/lib/submissionCitations";
import {
  insertCarriedTile,
  markingImageFromSourceMarkingImage,
  type SourceMarkingImage,
} from "@/lib/coverFromImageHandoff";
import {
  COVER_TYPE_LABELS,
  isCoverTypeCode,
  normalizeCoverType,
} from "@/lib/coverTypes";
import {
  sanitizeMmInput,
  submittedDataToWidthHeightStrings,
  validateMmPair,
} from "@/lib/dimensionsMm";
import {
  formatPartialDateInput,
  markingBoundaryDateInputFromSubmission,
  partialDateInputFromDateSeen,
  partialDateInputFromSubmittedData,
  validatePartialDate,
  type PartialDateInput,
  type PartialDateValue,
} from "@/lib/partialDate";
import { isTrueCircleShapeName } from "@/lib/shapeDisplay";
import {
  markingImagesFromSubmissionMetas,
  submissionImageMetasFromSubmittedData,
} from "@/lib/submissionImages";
import { isCoverSubmissionData } from "@/lib/submissionDisplay";
import { getCoverById, type CoverDetail } from "@/services/covers";
import {
  getImagesForSubject,
  normalizeImageUrl,
  type MarkingImage,
  type MarkingRecord,
} from "@/services/markings";
import {
  approveSubmittedEntry,
  bulkReviewSubmissions,
  createSubmission,
  type BulkReviewFailure,
  type DecideResult,
  type Submission,
  type SubmissionBatchLink,
} from "@/services/submissions";
import {
  createSubmissionBatch,
  getSubmissionBatch,
  submitSubmissionBatch,
  updateSubmissionBatch,
  type SubmissionBatchDetail,
  type SubmissionBatchLinkInput,
} from "@/services/submissionBatches";

export type WorkflowStep = "covers" | "markings" | "review";
export type WorkflowEntryMode = "new" | "edit" | "existing";

export interface WorkflowPendingUpload {
  key: string;
  file: File;
  tracing: boolean;
  previewUrl: string;
  description: string;
}

export type WorkflowGalleryItem =
  | { kind: "existing"; key: string; img: MarkingImage }
  | { kind: "pending"; key: string; upload: WorkflowPendingUpload };

export interface ReferenceDetailFieldErrors {
  catalogNumber?: string;
  pageNumber?: string;
  citationUrl?: string;
}

export interface WorkflowMarkingDateRow {
  id?: number;
  dateYear: number | null;
  dateMonth: number | null;
  dateDay: number | null;
  date?: string | null;
  granularity?: string;
}

export interface WorkflowCoverItem {
  key: string;
  mode: WorkflowEntryMode;
  submissionId: number | null;
  coverId: number | null;
  editCoverMarkingId: number | null;
  catalogCode: string | null;
  type: string;
  coverDate: PartialDateInput;
  isInstitutional: boolean;
  description: string;
  contributorComment: string;
  displaySubmitterName: boolean;
  canChangeSubmitterName: boolean;
  noCoverImage: boolean;
  gallery: WorkflowGalleryItem[];
  removedExistingImageKeys: string[];
  savedCaptionEdits: Record<string, string>;
  referenceWorkIds: number[];
  referenceDetailsById: Record<number, ReferenceDetailInput>;
  /** Explicit primary Region choice when linked Markings span 2+ Regions. */
  routingState: string;
  reviewStatus: string | null;
  reviewNotes: string | null;
  copySourceLabel: string | null;
  /** Lightweight summary for "existing" read-only Cover context cards. */
  existingSummary?: {
    thumbnailUrl: string | null;
    dateLabel: string;
    markingsSummary: string;
  };
}

export interface WorkflowMarkingItem {
  key: string;
  mode: WorkflowEntryMode;
  submissionId: number | null;
  markingId: number | null;
  state: string;
  countyId: string;
  countyName: string;
  countyProposed: string;
  town: string;
  postOfficeId: number | null;
  type: string;
  inscriptionTxt: string;
  isManuscript: boolean;
  shape: string;
  shapeId: number | null;
  widthMm: string;
  heightMm: string;
  color: string;
  colorId: number | null;
  letteringId: string;
  impression: string;
  isIrreg: boolean;
  rateVal: string;
  dateFmt: string;
  description: string;
  catalogCode: string;
  contributorComment: string;
  displaySubmitterName: boolean;
  canChangeSubmitterName: boolean;
  noMarkingImage: boolean;
  /** Published catalog images on a Marking edit (read-only per DECISIONS.md). */
  currentCatalogImages: MarkingImage[];
  /** New uploads and (on resumed drafts) draft-saved uploads. */
  gallery: WorkflowGalleryItem[];
  /** Only used for resumed draft uploads, never catalog images on edit. */
  removedExistingImageKeys: string[];
  savedCaptionEdits: Record<string, string>;
  referenceWorkIds: number[];
  referenceDetailsById: Record<number, ReferenceDetailInput>;
  markingDatesSeen: WorkflowMarkingDateRow[];
  canEditDates: boolean;
  erd: PartialDateInput;
  erdBaseline: PartialDateInput;
  lrd: PartialDateInput;
  lrdBaseline: PartialDateInput;
  markingModifiedAtBaseline: string | null;
  reviewStatus: string | null;
  reviewNotes: string | null;
  copySourceLabel: string | null;
  existingRecord?: MarkingRecord | null;
}

export interface WorkflowLink {
  key: string;
  coverKey: string;
  markingKey: string;
  isBackstamp: boolean;
  placement: string;
  /** Set when this pair is already a published CoverMarking row. */
  existingCoverMarkingId: number | null;
}

export interface SingleSubmissionContext {
  submissionId: number;
  status: string;
  kind: "cover" | "marking";
  batchId: number | null;
  readOnlyBatchLinks: SubmissionBatchLink[];
}

export interface WorkflowState {
  batchId: number | null;
  batchNotes: string;
  activeStep: WorkflowStep;
  covers: WorkflowCoverItem[];
  markings: WorkflowMarkingItem[];
  links: WorkflowLink[];
  selectedCoverKey: string | null;
  selectedMarkingKey: string | null;
  /** Draft child submission IDs removed by the user, to abandon on next save. */
  removedSubmissionIds: number[];
  /** Set when editing a single already-submitted Submission via ?edit=:id. */
  singleSubmissionContext: SingleSubmissionContext | null;
}

export interface CoverFieldErrors {
  type?: string;
  date?: string;
  images?: string;
  links?: string;
  referenceWorks?: string;
  referenceDetailErrors?: Record<number, ReferenceDetailFieldErrors>;
}

export interface MarkingFieldErrors {
  type?: string;
  state?: string;
  town?: string;
  inscriptionTxt?: string;
  widthMm?: string;
  heightMm?: string;
  rateVal?: string;
  images?: string;
  erd?: string;
  lrd?: string;
  referenceWorks?: string;
  referenceDetailErrors?: Record<number, ReferenceDetailFieldErrors>;
}

export interface WorkflowValidationResult {
  valid: boolean;
  coverErrors: Record<string, CoverFieldErrors>;
  markingErrors: Record<string, MarkingFieldErrors>;
  batchErrors: string[];
  /** "existing" Cover keys promoted to minimal Cover Edit Submissions (Decision 2). */
  promotedCoverKeys: string[];
  submittableCoverKeys: string[];
  submittableMarkingKeys: string[];
  itemsToSubmitCount: number;
}

export const EMPTY_PARTIAL_DATE: PartialDateInput = {
  unknown: false,
  year: "",
  month: "",
  day: "",
};

function partialDateHasValue(input: PartialDateInput): boolean {
  return (
    input.unknown ||
    input.year.trim().length > 0 ||
    input.month.trim().length > 0 ||
    input.day.trim().length > 0
  );
}

function partialDateKey(input: PartialDateInput): string {
  if (input.unknown) return "unknown";
  return `${input.year.trim()}-${input.month.trim()}-${input.day.trim()}`;
}

export const MAX_IMAGE_SIZE_MB = 100;
export const ALLOWED_IMAGE_TYPES = ["image/png", "image/jpeg", "image/jpg"];
const PAGE_NUMBER_RE = /^[A-Za-z0-9][A-Za-z0-9\s\-.,:;()/#]*$/;
const RATE_VAL_RE = /^\d{1,6}(\.\d{1,2})?$/;

let keyCounter = 1;
export function nextWorkflowKey(prefix: "cover" | "marking"): string {
  keyCounter += 1;
  return `${prefix}-${keyCounter}`;
}

export function linkKeyFor(coverKey: string, markingKey: string): string {
  return `${coverKey}::${markingKey}`;
}

export function createBlankCover(
  key = nextWorkflowKey("cover"),
  overrides: Partial<WorkflowCoverItem> = {},
): WorkflowCoverItem {
  return {
    key,
    mode: "new",
    submissionId: null,
    coverId: null,
    editCoverMarkingId: null,
    catalogCode: null,
    type: "",
    coverDate: { ...EMPTY_PARTIAL_DATE },
    isInstitutional: false,
    description: "",
    contributorComment: "",
    displaySubmitterName: false,
    canChangeSubmitterName: true,
    noCoverImage: false,
    gallery: [],
    removedExistingImageKeys: [],
    savedCaptionEdits: {},
    referenceWorkIds: [],
    referenceDetailsById: {},
    routingState: "",
    reviewStatus: null,
    reviewNotes: null,
    copySourceLabel: null,
    ...overrides,
  };
}

export function createBlankMarking(
  key = nextWorkflowKey("marking"),
  overrides: Partial<WorkflowMarkingItem> = {},
): WorkflowMarkingItem {
  return {
    key,
    mode: "new",
    submissionId: null,
    markingId: null,
    state: "",
    countyId: "",
    countyName: "",
    countyProposed: "",
    town: "",
    postOfficeId: null,
    type: "TOWNMARK",
    inscriptionTxt: "",
    isManuscript: false,
    shape: "",
    shapeId: null,
    widthMm: "",
    heightMm: "",
    color: "",
    colorId: null,
    letteringId: "",
    impression: "",
    isIrreg: false,
    rateVal: "",
    dateFmt: "",
    description: "",
    catalogCode: "",
    contributorComment: "",
    displaySubmitterName: false,
    canChangeSubmitterName: true,
    noMarkingImage: false,
    currentCatalogImages: [],
    gallery: [],
    removedExistingImageKeys: [],
    savedCaptionEdits: {},
    referenceWorkIds: [],
    referenceDetailsById: {},
    markingDatesSeen: [],
    canEditDates: false,
    erd: { ...EMPTY_PARTIAL_DATE },
    erdBaseline: { ...EMPTY_PARTIAL_DATE },
    lrd: { ...EMPTY_PARTIAL_DATE },
    lrdBaseline: { ...EMPTY_PARTIAL_DATE },
    markingModifiedAtBaseline: null,
    reviewStatus: null,
    reviewNotes: null,
    copySourceLabel: null,
    existingRecord: null,
    ...overrides,
  };
}

export function createInitialWorkflowState(
  overrides: Partial<WorkflowState> = {},
): WorkflowState {
  const firstCover = createBlankCover("cover-1");
  return {
    batchId: null,
    batchNotes: "",
    activeStep: "covers",
    covers: [firstCover],
    markings: [],
    links: [],
    selectedCoverKey: firstCover.key,
    selectedMarkingKey: null,
    removedSubmissionIds: [],
    singleSubmissionContext: null,
    ...overrides,
  };
}

export function coverDisplayTitle(cover: WorkflowCoverItem, index: number): string {
  const typeLabel = cover.type ? COVER_TYPE_LABELS[cover.type.toUpperCase()] || cover.type : "";
  const dateLabel = formatPartialDateInput(cover.coverDate);
  if (cover.catalogCode) {
    return [cover.catalogCode, typeLabel, dateLabel].filter(Boolean).join(" - ");
  }
  const parts = [typeLabel, dateLabel].filter(Boolean);
  return parts.length > 0 ? parts.join(" - ") : `Cover ${index + 1}`;
}

export function markingDisplayTitle(marking: WorkflowMarkingItem, index: number): string {
  const location = [marking.town.trim(), marking.state.trim()].filter(Boolean).join(", ");
  const text = marking.inscriptionTxt.trim()
    ? `"${marking.inscriptionTxt.trim()}"`
    : marking.type || "";
  const parts = [location, text].filter(Boolean);
  if (parts.length > 0) return parts.join(" - ");
  if (marking.catalogCode) return marking.catalogCode;
  return `Marking ${index + 1}`;
}

export function coverItemFromDetail(
  cover: CoverDetail,
  mode: "existing" | "edit",
  images: MarkingImage[],
  citations: Array<{ referenceWorkId: number; catalogNumber?: string; citationDetail?: string }>,
  opts?: { key?: string; editCoverMarkingId?: number | null },
): WorkflowCoverItem {
  const sortedDates = [...(cover.datesSeen ?? [])].sort((a, b) =>
    String(a.date ?? "").localeCompare(String(b.date ?? "")),
  );
  const primary = sortedDates[0];
  const coverDate: PartialDateInput = primary
    ? partialDateInputFromDateSeen(primary)
    : { ...EMPTY_PARTIAL_DATE };

  const referenceWorkIds: number[] = [];
  const referenceDetailsById: Record<number, ReferenceDetailInput> = {};
  for (const row of citations) {
    if (!referenceWorkIds.includes(row.referenceWorkId)) {
      referenceWorkIds.push(row.referenceWorkId);
    }
    referenceDetailsById[row.referenceWorkId] = parseCitationDetail(
      row.citationDetail ?? "",
      row.catalogNumber ?? "",
    );
  }

  const gallery: WorkflowGalleryItem[] = images.map((img) => ({
    kind: "existing",
    key: normalizeImageUrl(img.imageUrl) || `img-${img.imageId}`,
    img,
  }));

  const dateLabel = formatPartialDateInput(coverDate);
  const markingsSummary = (cover.associatedMarkingsSummary ?? [])
    .map((m) => [m.town, m.state, m.inscriptionTxt || m.type].filter(Boolean).join(", "))
    .filter(Boolean)
    .slice(0, 3)
    .join("; ");

  return createBlankCover(opts?.key ?? nextWorkflowKey("cover"), {
    mode,
    coverId: cover.id,
    editCoverMarkingId: opts?.editCoverMarkingId ?? null,
    catalogCode: cover.code,
    type: normalizeCoverType(cover.type),
    coverDate,
    isInstitutional: cover.isInstitutional === true,
    description: cover.description ?? "",
    displaySubmitterName: cover.displaySubmitterName === true,
    canChangeSubmitterName: cover.canChangeSubmitterName === true,
    gallery,
    referenceWorkIds,
    referenceDetailsById,
    existingSummary: {
      thumbnailUrl: cover.thumbnailUrl ?? images[0]?.imageUrl ?? null,
      dateLabel,
      markingsSummary,
    },
  });
}

export function coverItemCopyFromDetail(
  cover: CoverDetail,
  citations: Array<{ referenceWorkId: number; catalogNumber?: string; citationDetail?: string }>,
  opts?: { key?: string },
): WorkflowCoverItem {
  const referenceWorkIds: number[] = [];
  const referenceDetailsById: Record<number, ReferenceDetailInput> = {};
  for (const row of citations) {
    if (!referenceWorkIds.includes(row.referenceWorkId)) {
      referenceWorkIds.push(row.referenceWorkId);
    }
    referenceDetailsById[row.referenceWorkId] = parseCitationDetail(
      row.citationDetail ?? "",
      row.catalogNumber ?? "",
    );
  }
  const sourceLabel = cover.code ? `Cover ${cover.code}` : `Cover #${cover.id}`;
  return createBlankCover(opts?.key ?? nextWorkflowKey("cover"), {
    mode: "new",
    type: normalizeCoverType(cover.type),
    isInstitutional: cover.isInstitutional === true,
    description: cover.description ?? "",
    // Create Similar (T44): never copy date, images, comment, identity, or submitter opt-in.
    coverDate: { ...EMPTY_PARTIAL_DATE },
    displaySubmitterName: false,
    canChangeSubmitterName: true,
    referenceWorkIds,
    referenceDetailsById,
    copySourceLabel: `Started from ${sourceLabel}`,
  });
}

export function coverItemFromSubmission(
  sub: Submission,
  opts?: {
    key?: string;
    carriedImage?: SourceMarkingImage | null;
    parentMarkingId?: number | null;
    canChangeSubmitterName?: boolean;
  },
): WorkflowCoverItem {
  const sd = sub.submittedData ?? {};
  const editCoverId = Number(sd.edit_cover_id ?? 0);
  const isEdit = Number.isInteger(editCoverId) && editCoverId > 0;
  const editCoverMarkingId = Number(sd.edit_cover_marking_id ?? 0);

  const metas = submissionImageMetasFromSubmittedData(sd);
  const tracingFlags = (sd.cover_image_tags ?? []).map((t) => t.toLowerCase() === "tracing");
  const draftImgs = markingImagesFromSubmissionMetas(metas, isEdit ? editCoverId : 0).map(
    (img, idx) => ({
      ...img,
      isTracing: tracingFlags[idx] === true || metas[idx]?.tracing === true || metas[idx]?.is_tracing === true,
    }),
  );

  let gallery: WorkflowGalleryItem[] = draftImgs.map((img) => ({
    kind: "existing",
    key: normalizeImageUrl(img.imageUrl) || img.storageFilename || `draft-${img.imageId}`,
    img,
  }));

  const carried = opts?.carriedImage ?? sub.sourceMarkingImage ?? null;
  if (carried) {
    const carriedImg = markingImageFromSourceMarkingImage(
      carried,
      opts?.parentMarkingId ?? Number(sd.parent_marking_id ?? 0),
    );
    const carriedTile: WorkflowGalleryItem = {
      kind: "existing",
      key: normalizeImageUrl(carriedImg.imageUrl) || `carried-${carried.imageId}`,
      img: carriedImg,
    };
    gallery = insertCarriedTile(gallery, carriedTile, carried.position);
  }

  const refIds = Array.isArray(sd.reference_work_ids) ? sd.reference_work_ids : [];
  const refDetails = referenceDetailsForForm(sd.reference_work_details ?? []);

  return createBlankCover(opts?.key ?? nextWorkflowKey("cover"), {
    mode: isEdit ? "edit" : "new",
    submissionId: sub.id,
    coverId: isEdit ? editCoverId : sub.coverId,
    editCoverMarkingId: Number.isInteger(editCoverMarkingId) && editCoverMarkingId > 0 ? editCoverMarkingId : null,
    type: isCoverTypeCode(sd.type ?? "") ? String(sd.type).trim().toUpperCase() : "",
    coverDate: partialDateInputFromSubmittedData(sd),
    isInstitutional: sd.is_institutional === true,
    description: String(sd.description ?? ""),
    contributorComment: String(sd.contributor_comment ?? ""),
    displaySubmitterName: sd.display_submitter_name === true,
    canChangeSubmitterName: opts?.canChangeSubmitterName ?? !isEdit,
    noCoverImage: sd.no_cover_image === true,
    gallery,
    referenceWorkIds: refIds,
    referenceDetailsById: refDetails,
    routingState: String(sd.state ?? "").trim(),
    reviewStatus: sub.status,
    reviewNotes: sub.reviewNotes,
  });
}

export interface RawMarkingRecordLike {
  id: number;
  code?: string | null;
  type?: string | null;
  state?: string | null;
  state_abbrev?: string | null;
  town?: string | null;
  post_office?: number | null;
  regions?: Array<{ id?: number; name?: string; abbrev?: string; region_tier?: string }>;
  inscription_txt?: string | null;
  is_manuscript?: boolean | null;
  is_irreg?: boolean | null;
  shape?: number | null;
  shape_name?: string | null;
  color?: number | null;
  color_name?: string | null;
  lettering?: number | null;
  lettering_name?: string | null;
  width?: string | number | null;
  height?: string | number | null;
  impression?: string | null;
  rate_val?: string | number | null;
  date_fmt?: string | null;
  desc?: string | null;
  earliest_seen?: string | null;
  earliest_seen_granularity?: string | null;
  latest_seen?: string | null;
  latest_seen_granularity?: string | null;
  dates_seen?: Array<{
    id?: number;
    date?: string | null;
    granularity?: string | null;
    date_year?: number | null;
    date_month?: number | null;
    date_day?: number | null;
  }>;
  can_edit_dates?: boolean;
  images?: Array<{
    image_id?: number;
    id?: number;
    image_url?: string;
    storage_filename?: string;
    original_filename?: string;
    image_description?: string;
    is_tracing?: boolean;
    display_order?: number;
  }>;
  citations?: Array<{
    reference_work?: number;
    reference_work_id?: number;
    catalog_number?: string;
    citation_detail?: string;
  }>;
  display_submitter_name?: boolean;
  can_change_submitter_name?: boolean;
  modified_date?: string | null;
}

function boundaryDateFromIso(
  iso: string | null | undefined,
  granularity: string | null | undefined,
): PartialDateInput {
  if (!iso) return { ...EMPTY_PARTIAL_DATE };
  const parts = iso.split("-");
  const g = String(granularity ?? "").toUpperCase();
  if (g === "YEAR") return { unknown: false, year: parts[0] ?? "", month: "", day: "" };
  if (g === "MONTH") {
    return {
      unknown: false,
      year: parts[0] ?? "",
      month: parts[1] ? String(Number(parts[1])) : "",
      day: "",
    };
  }
  return {
    unknown: false,
    year: parts[0] ?? "",
    month: parts[1] ? String(Number(parts[1])) : "",
    day: parts[2] ? String(Number(parts[2])) : "",
  };
}

export function markingItemFromRaw(
  raw: RawMarkingRecordLike,
  mode: "edit" | "existing",
  opts?: { key?: string; existingRecord?: MarkingRecord | null; hasSubregionCounty?: boolean },
): WorkflowMarkingItem {
  const hasSubCounty = opts?.hasSubregionCounty ?? true;
  const countyRegion = hasSubCounty
    ? (raw.regions ?? []).find((r) => String(r.region_tier ?? "").toUpperCase() === "COUNTY")
    : undefined;
  const primaryRegion = (raw.regions ?? []).find(
    (r) => String(r.region_tier ?? "").toUpperCase() !== "COUNTY",
  );
  const stateVal =
    String(raw.state_abbrev ?? "").trim() ||
    String(raw.state ?? "").trim() ||
    String(primaryRegion?.abbrev ?? primaryRegion?.name ?? "").trim();

  const refIds: number[] = [];
  const refDetails: Record<number, ReferenceDetailInput> = {};
  for (const row of raw.citations ?? []) {
    const rwId = Number(row.reference_work ?? row.reference_work_id ?? 0);
    if (!Number.isInteger(rwId) || rwId <= 0) continue;
    if (!refIds.includes(rwId)) refIds.push(rwId);
    refDetails[rwId] = parseCitationDetail(row.citation_detail ?? "", row.catalog_number ?? "");
  }

  const currentCatalogImages: MarkingImage[] = (raw.images ?? []).map((img, idx) => ({
    imageId: Number(img.image_id ?? img.id ?? idx + 1),
    subjectType: "MARKING",
    subjectId: raw.id,
    imageUrl: normalizeImageUrl(img.image_url ?? ""),
    imageView: "FULL",
    originalFilename: String(img.original_filename ?? ""),
    storageFilename: String(img.storage_filename ?? ""),
    imageDescription: String(img.image_description ?? ""),
    isTracing: Boolean(img.is_tracing),
    displayOrder: Number(img.display_order ?? idx),
    imageWidth: 0,
    imageHeight: 0,
  }));

  const erd = boundaryDateFromIso(raw.earliest_seen, raw.earliest_seen_granularity);
  const lrd = boundaryDateFromIso(raw.latest_seen, raw.latest_seen_granularity);

  const markingDatesSeen: WorkflowMarkingDateRow[] = (raw.dates_seen ?? []).map((d) => ({
    id: d.id,
    dateYear: d.date_year ?? null,
    dateMonth: d.date_month ?? null,
    dateDay: d.date_day ?? null,
    date: d.date ?? null,
    granularity: d.granularity ?? undefined,
  }));

  return createBlankMarking(opts?.key ?? nextWorkflowKey("marking"), {
    mode,
    markingId: raw.id,
    state: stateVal,
    countyId: countyRegion?.id != null ? String(countyRegion.id) : "",
    countyName: countyRegion?.name ?? "",
    town: String(raw.town ?? "").trim(),
    postOfficeId: raw.post_office ?? null,
    type: String(raw.type ?? "TOWNMARK").trim().toUpperCase() || "TOWNMARK",
    inscriptionTxt: String(raw.inscription_txt ?? ""),
    isManuscript: raw.is_manuscript === true,
    shape: String(raw.shape_name ?? ""),
    shapeId: raw.shape ?? null,
    widthMm: raw.width != null ? sanitizeMmInput(String(raw.width)) : "",
    heightMm: raw.height != null ? sanitizeMmInput(String(raw.height)) : "",
    color: String(raw.color_name ?? ""),
    colorId: raw.color ?? null,
    letteringId: raw.lettering != null ? String(raw.lettering) : "",
    impression: String(raw.impression ?? ""),
    isIrreg: raw.is_irreg === true,
    rateVal: raw.rate_val != null ? String(raw.rate_val) : "",
    dateFmt: String(raw.date_fmt ?? ""),
    description: String(raw.desc ?? ""),
    catalogCode: String(raw.code ?? ""),
    displaySubmitterName: raw.display_submitter_name === true,
    canChangeSubmitterName: raw.can_change_submitter_name === true,
    currentCatalogImages,
    referenceWorkIds: refIds,
    referenceDetailsById: refDetails,
    markingDatesSeen,
    canEditDates: raw.can_edit_dates === true,
    erd,
    erdBaseline: { ...erd },
    lrd,
    lrdBaseline: { ...lrd },
    markingModifiedAtBaseline: raw.modified_date ?? null,
    existingRecord: opts?.existingRecord ?? null,
  });
}

export function markingItemCopyFromRaw(
  raw: RawMarkingRecordLike,
  opts?: { key?: string; hasSubregionCounty?: boolean },
): WorkflowMarkingItem {
  const base = markingItemFromRaw(raw, "edit", opts);
  const location = [base.town, base.state].filter(Boolean).join(", ");
  const label = [location, base.inscriptionTxt ? `"${base.inscriptionTxt}"` : ""]
    .filter(Boolean)
    .join(" - ");
  return {
    ...base,
    mode: "new",
    markingId: null,
    submissionId: null,
    catalogCode: "",
    displaySubmitterName: false,
    canChangeSubmitterName: true,
    currentCatalogImages: [],
    gallery: [],
    markingDatesSeen: [],
    canEditDates: false,
    erd: { ...EMPTY_PARTIAL_DATE },
    erdBaseline: { ...EMPTY_PARTIAL_DATE },
    lrd: { ...EMPTY_PARTIAL_DATE },
    lrdBaseline: { ...EMPTY_PARTIAL_DATE },
    markingModifiedAtBaseline: null,
    copySourceLabel: label ? `Started from ${label}` : `Started from Marking #${raw.id}`,
    existingRecord: null,
  };
}

function normalizeMediaPath(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    const pathname = /^https?:\/\//i.test(trimmed) ? new URL(trimmed).pathname : trimmed;
    return pathname.replace(/^\/+/, "").replace(/^media\//i, "");
  } catch {
    return trimmed.replace(/^\/+/, "").replace(/^media\//i, "");
  }
}

export function markingItemFromSubmission(
  sub: Submission,
  opts?: {
    key?: string;
    currentCatalogImages?: MarkingImage[];
    canEditDates?: boolean;
    canChangeSubmitterName?: boolean;
    catalogDatesSeen?: WorkflowMarkingDateRow[];
  },
): WorkflowMarkingItem {
  const sd = sub.submittedData ?? {};
  const editMarkingId = Number(sd.edit_marking_id ?? 0);
  const isEdit = Number.isInteger(editMarkingId) && editMarkingId > 0;
  const dims = submittedDataToWidthHeightStrings(sd);

  const catalogKeys = new Set(
    (opts?.currentCatalogImages ?? [])
      .map((img) => normalizeMediaPath(img.storageFilename || normalizeImageUrl(img.imageUrl)))
      .filter(Boolean),
  );

  const metas = submissionImageMetasFromSubmittedData(sd);
  const tracingFlags = (sd.marking_image_tags ?? []).map((t) => t.toLowerCase() === "tracing");
  const draftOnlyMetas = metas.filter((m) => {
    if (!isEdit) return true;
    const sf = normalizeMediaPath(String(m.storage_filename ?? ""));
    return !sf || !catalogKeys.has(sf);
  });
  const draftImgs = markingImagesFromSubmissionMetas(draftOnlyMetas, isEdit ? editMarkingId : 0).map(
    (img, idx) => ({
      ...img,
      subjectType: "MARKING" as const,
      isTracing:
        tracingFlags[idx] === true ||
        draftOnlyMetas[idx]?.tracing === true ||
        draftOnlyMetas[idx]?.is_tracing === true,
    }),
  );

  const gallery: WorkflowGalleryItem[] = draftImgs.map((img) => ({
    kind: "existing",
    key: normalizeImageUrl(img.imageUrl) || img.storageFilename || `draft-${img.imageId}`,
    img,
  }));

  const erd = markingBoundaryDateInputFromSubmission(sd, "marking_erd");
  const lrd = markingBoundaryDateInputFromSubmission(sd, "marking_lrd");

  const draftDates: WorkflowMarkingDateRow[] = Array.isArray(sd.marking_dates_seen)
    ? sd.marking_dates_seen.map((d) => ({
        dateYear: d.date_year != null && d.date_year !== "" ? Number(d.date_year) : null,
        dateMonth: d.date_month != null && d.date_month !== "" ? Number(d.date_month) : null,
        dateDay: d.date_day != null && d.date_day !== "" ? Number(d.date_day) : null,
        date: d.date ?? null,
        granularity: d.granularity ?? undefined,
      }))
    : [];

  const letteringRaw = sd.lettering_style_id ?? sd.lettering_id ?? "";
  const refIds = Array.isArray(sd.reference_work_ids) ? sd.reference_work_ids : [];
  const refDetails = referenceDetailsForForm(sd.reference_work_details ?? []);

  return createBlankMarking(opts?.key ?? nextWorkflowKey("marking"), {
    mode: isEdit ? "edit" : "new",
    submissionId: sub.id,
    markingId: isEdit ? editMarkingId : sub.markingId,
    state: String(sd.state ?? "").trim(),
    countyId: sd.county_id != null && sd.county_id !== "" ? String(sd.county_id) : "",
    countyName: String(sd.county ?? "").trim(),
    countyProposed: String(sd.county_proposed ?? "").trim(),
    town: String(sd.town ?? "").trim(),
    postOfficeId: sd.post_office_id != null && sd.post_office_id !== "" ? Number(sd.post_office_id) : null,
    type: String(sd.type ?? "TOWNMARK").trim().toUpperCase() || "TOWNMARK",
    inscriptionTxt: String(sd.inscription_txt ?? ""),
    isManuscript: sd.is_manuscript === true,
    shape: String(sd.shape ?? ""),
    shapeId: sd.shape_id != null && sd.shape_id !== "" ? Number(sd.shape_id) : null,
    widthMm: dims.width,
    heightMm: dims.height,
    color: String(sd.color ?? ""),
    colorId: sd.color_id != null && sd.color_id !== "" ? Number(sd.color_id) : null,
    letteringId: letteringRaw !== "" ? String(letteringRaw) : "",
    impression: String(sd.impression ?? ""),
    isIrreg: sd.is_irreg === true,
    rateVal: String(sd.rate_val ?? ""),
    dateFmt: String(sd.date_fmt ?? ""),
    description: String(sd.description ?? ""),
    catalogCode: String(sd.catalog_code ?? ""),
    contributorComment: String(sd.contributor_comment ?? ""),
    displaySubmitterName: sd.display_submitter_name === true,
    canChangeSubmitterName: opts?.canChangeSubmitterName ?? !isEdit,
    noMarkingImage: sd.no_marking_image === true,
    currentCatalogImages: opts?.currentCatalogImages ?? [],
    gallery,
    referenceWorkIds: refIds,
    referenceDetailsById: refDetails,
    markingDatesSeen: isEdit ? (opts?.catalogDatesSeen ?? []) : draftDates,
    canEditDates: opts?.canEditDates ?? !isEdit,
    erd,
    erdBaseline: { ...EMPTY_PARTIAL_DATE },
    lrd,
    lrdBaseline: { ...EMPTY_PARTIAL_DATE },
    markingModifiedAtBaseline: sd.marking_modified_at_baseline ? String(sd.marking_modified_at_baseline) : null,
    reviewStatus: sub.status,
    reviewNotes: sub.reviewNotes,
  });
}

/**
 * Hydrate full WorkflowState from a saved draft SubmissionBatchDetail.
 * Picks Step 1 (Covers) by default, or Step 2 (Markings) if the batch has
 * Markings only.
 */
export function hydrateWorkflowFromBatch(
  batch: SubmissionBatchDetail,
  extras?: {
    catalogMarkingsById?: Map<number, MarkingRecord>;
    catalogCoversById?: Map<number, CoverDetail>;
    catalogImagesByMarkingId?: Map<number, MarkingImage[]>;
  },
): WorkflowState {
  const covers: WorkflowCoverItem[] = [];
  const markings: WorkflowMarkingItem[] = [];
  const coverKeyBySubId = new Map<number, string>();
  const coverKeyByCoverId = new Map<number, string>();
  const markingKeyBySubId = new Map<number, string>();
  const markingKeyByMarkingId = new Map<number, string>();

  for (const child of batch.submissions) {
    if (!child.submission) continue;
    if (child.kind === "cover" || isCoverSubmissionData(child.submission.submittedData)) {
      const item = coverItemFromSubmission(child.submission);
      covers.push(item);
      coverKeyBySubId.set(child.id, item.key);
      if (item.coverId != null) coverKeyByCoverId.set(item.coverId, item.key);
    } else {
      const editMid = Number(child.submission.submittedData.edit_marking_id ?? 0);
      const item = markingItemFromSubmission(child.submission, {
        currentCatalogImages:
          editMid > 0 ? extras?.catalogImagesByMarkingId?.get(editMid) ?? [] : [],
      });
      markings.push(item);
      markingKeyBySubId.set(child.id, item.key);
      if (item.markingId != null) markingKeyByMarkingId.set(item.markingId, item.key);
    }
  }

  const links: WorkflowLink[] = [];
  for (const link of batch.links) {
    let coverKey: string | null = null;
    if (link.coverSubmissionId != null) {
      coverKey = coverKeyBySubId.get(link.coverSubmissionId) ?? null;
    } else if (link.coverId != null) {
      coverKey = coverKeyByCoverId.get(link.coverId) ?? null;
      if (!coverKey) {
        const cached = extras?.catalogCoversById?.get(link.coverId);
        const existingCover = cached
          ? coverItemFromDetail(cached, "existing", [], [])
          : createBlankCover(nextWorkflowKey("cover"), {
              mode: "existing",
              coverId: link.coverId,
              type: link.coverSummary?.type ?? "",
              existingSummary: {
                thumbnailUrl: link.coverSummary?.thumbnailUrl ?? null,
                dateLabel: link.coverSummary?.dateLabel ?? "",
                markingsSummary: link.coverSummary?.label ?? `Cover #${link.coverId}`,
              },
            });
        covers.push(existingCover);
        coverKey = existingCover.key;
        coverKeyByCoverId.set(link.coverId, coverKey);
      }
    }

    let markingKey: string | null = null;
    if (link.markingSubmissionId != null) {
      markingKey = markingKeyBySubId.get(link.markingSubmissionId) ?? null;
    } else if (link.markingId != null) {
      markingKey = markingKeyByMarkingId.get(link.markingId) ?? null;
      if (!markingKey) {
        const cached = extras?.catalogMarkingsById?.get(link.markingId);
        const existingMarking = createBlankMarking(nextWorkflowKey("marking"), {
          mode: "existing",
          markingId: link.markingId,
          state: cached?.stateAbbrev || cached?.state || link.markingSummary?.state || "",
          town: cached?.town || link.markingSummary?.town || "",
          type: cached?.type || link.markingSummary?.type || "TOWNMARK",
          inscriptionTxt: cached?.inscriptionTxt || link.markingSummary?.inscriptionTxt || "",
          catalogCode: cached?.code || "",
          existingRecord: cached ?? null,
        });
        markings.push(existingMarking);
        markingKey = existingMarking.key;
        markingKeyByMarkingId.set(link.markingId, markingKey);
      }
    }

    if (coverKey && markingKey) {
      links.push({
        key: linkKeyFor(coverKey, markingKey),
        coverKey,
        markingKey,
        isBackstamp: link.isBackstamp,
        placement: link.placement,
        existingCoverMarkingId: link.coverMarkingId,
      });
    }
  }

  const activeStep: WorkflowStep =
    covers.length === 0 && markings.length > 0 ? "markings" : "covers";

  return {
    batchId: batch.id,
    batchNotes: batch.notes,
    activeStep,
    covers,
    markings,
    links,
    selectedCoverKey: covers[0]?.key ?? null,
    selectedMarkingKey: markings[0]?.key ?? null,
    removedSubmissionIds: [],
    singleSubmissionContext: null,
  };
}

/**
 * Ordered unique primary Region strings for a Cover, preferring TOWNMARKs
 * over RATEMARKs and AUXMARKs (matches backend cover_submission_candidate_regions).
 */
export function candidateRegionsForCover(
  cover: WorkflowCoverItem,
  state: Pick<WorkflowState, "markings" | "links">,
): string[] {
  const markingByKey = new Map(state.markings.map((m) => [m.key, m]));
  const townmarks: string[] = [];
  const others: string[] = [];

  const addRegion = (value: string, isTownmark: boolean) => {
    const clean = value.trim();
    if (!clean) return;
    const bucket = isTownmark ? townmarks : others;
    if (!bucket.some((r) => r.toLowerCase() === clean.toLowerCase())) {
      bucket.push(clean);
    }
  };

  for (const link of state.links) {
    if (link.coverKey !== cover.key) continue;
    const marking = markingByKey.get(link.markingKey);
    if (!marking) continue;
    addRegion(marking.state, marking.type.toUpperCase() === "TOWNMARK");
  }

  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const region of [...townmarks, ...others]) {
    const k = region.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      ordered.push(region);
    }
  }
  return ordered;
}

function validateReferenceDetails(
  referenceWorkIds: number[],
  detailsById: Record<number, ReferenceDetailInput>,
): Record<number, ReferenceDetailFieldErrors> {
  const out: Record<number, ReferenceDetailFieldErrors> = {};
  for (const id of referenceWorkIds) {
    const detail = detailsById[id];
    const catalogNum = detail?.catalogNumber?.trim() ?? "";
    const page = detail?.pageNumber?.trim() ?? "";
    const url = detail?.citationUrl?.trim() ?? "";
    const rowErr: ReferenceDetailFieldErrors = {};

    if (catalogNum) {
      if (catalogNum.length > 100) {
        rowErr.catalogNumber = "Catalog number must be 100 characters or fewer.";
      } else if (!PAGE_NUMBER_RE.test(catalogNum)) {
        rowErr.catalogNumber = "Catalog number has invalid characters.";
      }
    }
    if (page) {
      if (page.length > 120) {
        rowErr.pageNumber = "Page number must be 120 characters or fewer.";
      } else if (!PAGE_NUMBER_RE.test(page)) {
        rowErr.pageNumber = "Page number has invalid characters.";
      }
    }
    if (url) {
      if (url.length > 2000) {
        rowErr.citationUrl = "Citation URL must be 2000 characters or fewer.";
      } else {
        try {
          const parsed = new URL(url);
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            rowErr.citationUrl = "Citation URL must start with http:// or https://.";
          }
        } catch {
          rowErr.citationUrl = "Citation URL must be a valid URL.";
        }
      }
    }
    if (rowErr.catalogNumber || rowErr.pageNumber || rowErr.citationUrl) {
      out[id] = rowErr;
    }
  }
  return out;
}

export function validateCoverItem(
  cover: WorkflowCoverItem,
  links: WorkflowLink[],
  opts?: { allowUnlinkedNewCover?: boolean },
): CoverFieldErrors {
  if (cover.mode === "existing") return {};
  const errors: CoverFieldErrors = {};
  if (!cover.type.trim() || !isCoverTypeCode(cover.type)) {
    errors.type = "Choose a Cover type.";
  }
  const dateResult = validatePartialDate(cover.coverDate);
  if (dateResult.ok === false) {
    errors.date = dateResult.error;
  }
  if (cover.gallery.length < 1 && !cover.noCoverImage) {
    errors.images = "Add at least one Cover image or confirm no image is available.";
  }
  const coverLinks = links.filter((l) => l.coverKey === cover.key);
  if (cover.mode === "new" && !opts?.allowUnlinkedNewCover && coverLinks.length === 0) {
    errors.links = "Link this Cover to at least one existing or new Marking in Step 2.";
  }
  const refErrs = validateReferenceDetails(cover.referenceWorkIds, cover.referenceDetailsById);
  if (Object.keys(refErrs).length > 0) {
    errors.referenceWorks = "Fix Citation details for selected Reference Works.";
    errors.referenceDetailErrors = refErrs;
  }
  return errors;
}

export function validateMarkingItem(
  marking: WorkflowMarkingItem,
  opts?: { isEditor?: boolean },
): MarkingFieldErrors {
  if (marking.mode === "existing") return {};
  const errors: MarkingFieldErrors = {};
  const isEdit = marking.mode === "edit";

  if (!["TOWNMARK", "RATEMARK", "AUXMARK"].includes(marking.type.trim().toUpperCase())) {
    errors.type = "Choose a Marking type.";
  }
  if (!marking.state.trim()) {
    errors.state = "Choose a primary Region.";
  }
  if (!isEdit) {
    if (!marking.town.trim()) {
      errors.town = "Town is required.";
    }
    if (!marking.inscriptionTxt.trim()) {
      errors.inscriptionTxt = "Inscription text is required.";
    }
    if (marking.gallery.length < 1 && !marking.noMarkingImage) {
      errors.images = "Add at least one Marking image or confirm no image is available.";
    }
  }
  if (!marking.isManuscript) {
    const circular = isTrueCircleShapeName(marking.shape);
    const widthToCheck = marking.widthMm.trim();
    const heightToCheck = (circular ? marking.widthMm : marking.heightMm).trim();
    const mmErrs = validateMmPair(widthToCheck, heightToCheck);
    if (mmErrs.width) errors.widthMm = mmErrs.width;
    if (!circular && mmErrs.height) errors.heightMm = mmErrs.height;
  }
  if (marking.type.toUpperCase() === "RATEMARK" && marking.rateVal.trim()) {
    if (!RATE_VAL_RE.test(marking.rateVal.trim())) {
      errors.rateVal = "Enter a numeric rate value (up to 2 decimal places).";
    }
  }
  if (opts?.isEditor && marking.markingDatesSeen.length > 0) {
    if (partialDateHasValue(marking.erd)) {
      const r = validatePartialDate(marking.erd);
      if (r.ok === false) errors.erd = r.error;
    }
    if (partialDateHasValue(marking.lrd)) {
      const r = validatePartialDate(marking.lrd);
      if (r.ok === false) errors.lrd = r.error;
    }
  }
  const refErrs = validateReferenceDetails(marking.referenceWorkIds, marking.referenceDetailsById);
  if (Object.keys(refErrs).length > 0) {
    errors.referenceWorks = "Fix Citation details for selected Reference Works.";
    errors.referenceDetailErrors = refErrs;
  }
  return errors;
}

function hasErrors(obj: Record<string, unknown>): boolean {
  return Object.values(obj).some((v) => {
    if (!v) return false;
    if (typeof v === "object") return Object.keys(v).length > 0;
    return true;
  });
}

export function isUntouchedBlankCover(cover: WorkflowCoverItem): boolean {
  return (
    cover.mode === "new" &&
    cover.submissionId == null &&
    cover.coverId == null &&
    !cover.type.trim() &&
    !partialDateHasValue(cover.coverDate) &&
    !cover.isInstitutional &&
    !cover.description.trim() &&
    !cover.contributorComment.trim() &&
    !cover.noCoverImage &&
    cover.gallery.length === 0 &&
    cover.referenceWorkIds.length === 0
  );
}

/**
 * In new-marking mode (/contribute?step=markings&mode=new-marking), a blank
 * Cover is seeded only so a contributor can optionally switch to Step 1 and
 * upload a Cover image to crop from. Strip any untouched blank Cover (and its
 * links) before validating, reviewing, or submitting so a standalone Marking
 * does not trigger Cover errors or create an empty Cover Submission.
 */
export function pruneUntouchedOptionalCovers(state: WorkflowState): WorkflowState {
  if (state.markings.length === 0) return state;
  const droppedKeys = new Set(
    state.covers.filter(isUntouchedBlankCover).map((c) => c.key),
  );
  if (droppedKeys.size === 0) return state;
  const covers = state.covers.filter((c) => !droppedKeys.has(c.key));
  const links = state.links.filter((l) => !droppedKeys.has(l.coverKey));
  return {
    ...state,
    covers,
    links,
    selectedCoverKey:
      state.selectedCoverKey && droppedKeys.has(state.selectedCoverKey)
        ? covers[0]?.key ?? null
        : state.selectedCoverKey,
  };
}

/**
 * Validate the whole batch and identify any "existing" Cover that needs
 * automatic promotion to a minimal link-only Cover Edit Submission (Decision 2).
 */
export function validateWorkflowBatch(
  state: WorkflowState,
  opts?: { isEditor?: boolean },
): WorkflowValidationResult {
  const coverByKey = new Map(state.covers.map((c) => [c.key, c]));
  const markingByKey = new Map(state.markings.map((m) => [m.key, m]));

  // Decision 2: a link between an "existing" Cover and an "existing" Marking
  // that is not already a live CoverMarking promotes the Cover to a minimal
  // Cover Edit Submission so every SubmissionLink carries a Submission side.
  const promotedSet = new Set<string>();
  for (const link of state.links) {
    if (link.existingCoverMarkingId != null) continue;
    const cover = coverByKey.get(link.coverKey);
    const marking = markingByKey.get(link.markingKey);
    if (cover?.mode === "existing" && marking?.mode === "existing") {
      promotedSet.add(cover.key);
    }
  }

  const promotedCoverKeys = [...promotedSet];
  const submittableCoverKeys = state.covers
    .filter((c) => c.mode !== "existing" || promotedSet.has(c.key))
    .map((c) => c.key);
  const submittableMarkingKeys = state.markings
    .filter((m) => m.mode !== "existing")
    .map((m) => m.key);
  const itemsToSubmitCount = submittableCoverKeys.length + submittableMarkingKeys.length;

  const coverErrors: Record<string, CoverFieldErrors> = {};
  for (const cover of state.covers) {
    const errs = validateCoverItem(cover, state.links, {
      allowUnlinkedNewCover: state.singleSubmissionContext?.kind === "cover",
    });
    if (hasErrors(errs as Record<string, unknown>)) {
      coverErrors[cover.key] = errs;
    }
  }

  const markingErrors: Record<string, MarkingFieldErrors> = {};
  for (const marking of state.markings) {
    const errs = validateMarkingItem(marking, opts);
    if (hasErrors(errs as Record<string, unknown>)) {
      markingErrors[marking.key] = errs;
    }
  }

  const batchErrors: string[] = [];
  if (itemsToSubmitCount === 0) {
    batchErrors.push("Add or edit at least one Cover or Marking, or propose a new link, before submitting.");
  }

  const valid =
    batchErrors.length === 0 &&
    Object.keys(coverErrors).length === 0 &&
    Object.keys(markingErrors).length === 0;

  return {
    valid,
    coverErrors,
    markingErrors,
    batchErrors,
    promotedCoverKeys,
    submittableCoverKeys,
    submittableMarkingKeys,
    itemsToSubmitCount,
  };
}

function appendBoundaryDate(
  form: SubmissionFormData,
  prefix: "marking_erd" | "marking_lrd",
  value: PartialDateValue,
) {
  if (value.unknown) {
    form.append(`${prefix}_unknown`, "true");
    return;
  }
  form.append(`${prefix}_unknown`, "false");
  if (value.year != null) form.append(`${prefix}_date_year`, String(value.year));
  if (value.month != null) form.append(`${prefix}_date_month`, String(value.month));
  if (value.day != null) form.append(`${prefix}_date_day`, String(value.day));
  if (value.legacyDate && value.legacyGranularity) {
    form.append(prefix, value.legacyDate);
    form.append(`${prefix}_granularity`, value.legacyGranularity);
  }
}

export function buildCoverFormData(
  cover: WorkflowCoverItem,
  opts: {
    batchId?: number | null;
    saveAsDraft: boolean;
    stateRoute?: string;
    parentMarkingId?: number | null;
    isBackstamp?: boolean;
    promotedFromExisting?: boolean;
  },
): SubmissionFormData {
  const form = new SubmissionFormData();
  form.append("submission_kind", "cover");
  if (opts.batchId != null) form.append("batch_id", String(opts.batchId));
  if (opts.saveAsDraft) form.append("save_as_draft", "true");
  if (cover.submissionId != null) form.append("edit_submission_id", String(cover.submissionId));
  if (opts.stateRoute?.trim()) form.append("state", opts.stateRoute.trim());
  if (opts.parentMarkingId != null) {
    form.append("parent_marking_id", String(opts.parentMarkingId));
    form.append("marking_id", String(opts.parentMarkingId));
  }

  const isEdit = cover.mode === "edit" || opts.promotedFromExisting === true;
  if (isEdit && cover.coverId != null) {
    form.append("edit_cover_id", String(cover.coverId));
    if (cover.editCoverMarkingId != null) {
      form.append("edit_cover_marking_id", String(cover.editCoverMarkingId));
    }
  }

  // Carried-over marking image (T37) if still present in gallery for a new Cover.
  if (!isEdit) {
    const carriedTile = cover.gallery.find(
      (item) =>
        item.kind === "existing" &&
        item.img.subjectType === "MARKING" &&
        item.img.imageId > 0,
    );
    if (carriedTile && carriedTile.kind === "existing") {
      form.append("source_marking_image_id", String(carriedTile.img.imageId));
    }
  }

  if (cover.type.trim()) form.append("type", cover.type.trim().toUpperCase());
  if (cover.coverDate.unknown) {
    form.append("cover_date_unknown", "true");
  } else {
    const rawYear = cover.coverDate.year.trim();
    const rawMonth = cover.coverDate.month.trim();
    const rawDay = cover.coverDate.day.trim();
    if (rawYear) form.append("cover_date_year", rawYear);
    if (rawMonth) form.append("cover_date_month", rawMonth);
    if (rawDay) form.append("cover_date_day", rawDay);
    const parsedDate = validatePartialDate(cover.coverDate);
    if (parsedDate.ok && parsedDate.value.legacyDate && parsedDate.value.legacyGranularity) {
      form.append("cover_date", parsedDate.value.legacyDate);
      form.append("cover_granularity", parsedDate.value.legacyGranularity);
    }
  }

  form.append("is_institutional", String(cover.isInstitutional));
  if (opts.isBackstamp !== undefined) {
    form.append("is_backstamp", String(opts.isBackstamp));
  }
  if (cover.canChangeSubmitterName) {
    form.append("display_submitter_name", String(cover.displaySubmitterName));
  }
  if (cover.noCoverImage) form.append("no_cover_image", "true");
  form.append("description", cover.description.trim());
  const trimmedComment = cover.contributorComment.trim();
  if (trimmedComment) {
    form.append("contributor_comment", trimmedComment);
    form.append("comment_for_editor", trimmedComment);
  }

  const citationDetails = cover.referenceWorkIds.map((id) => ({
    reference_work_id: id,
    ...(cover.referenceDetailsById[id]?.catalogNumber?.trim()
      ? { catalog_number: cover.referenceDetailsById[id]?.catalogNumber?.trim() }
      : {}),
    page_number: cover.referenceDetailsById[id]?.pageNumber?.trim() || undefined,
    url: cover.referenceDetailsById[id]?.citationUrl?.trim() || undefined,
  }));
  appendSubmissionCitations(form, cover.referenceWorkIds, citationDetails);

  const tracingTags: string[] = [];
  const descriptions: string[] = [];
  const imageOrder: string[] = [];
  const existingTagMap: Record<string, string> = {};
  const changedSavedCaptions: Record<string, string> = {};

  for (const item of cover.gallery) {
    if (item.kind === "pending") {
      form.append("cover_image", item.upload.file, item.upload.file.name);
      tracingTags.push(item.upload.tracing ? "tracing" : "photograph");
      descriptions.push(item.upload.description.trim());
      imageOrder.push("__new__");
    } else {
      imageOrder.push(item.key);
      if (isEdit && item.img.imageId > 0) {
        existingTagMap[normalizeImageUrl(item.img.imageUrl)] = item.img.isTracing
          ? "tracing"
          : "photograph";
      }
      if (cover.submissionId != null && item.key in cover.savedCaptionEdits) {
        const caption = cover.savedCaptionEdits[item.key].trim();
        if (caption !== item.img.imageDescription.trim()) {
          changedSavedCaptions[item.key] = caption;
        }
      }
    }
  }

  form.append("cover_image_tags", JSON.stringify(tracingTags));
  if (descriptions.some(Boolean)) {
    form.append("cover_image_descriptions", JSON.stringify(descriptions));
  }
  if (Object.keys(changedSavedCaptions).length > 0) {
    form.append("existing_image_descriptions", JSON.stringify(changedSavedCaptions));
  }
  form.append("image_order", JSON.stringify(imageOrder));
  if (cover.removedExistingImageKeys.length > 0) {
    form.append("removed_existing_image_keys", JSON.stringify(cover.removedExistingImageKeys));
  }
  if (isEdit && Object.keys(existingTagMap).length > 0) {
    form.append("existing_image_tags", JSON.stringify(existingTagMap));
  }
  return form;
}

export function buildMarkingFormData(
  marking: WorkflowMarkingItem,
  opts: {
    batchId?: number | null;
    saveAsDraft: boolean;
    isEditor: boolean;
  },
): SubmissionFormData {
  const form = new SubmissionFormData();
  const isEdit = marking.mode === "edit" && marking.markingId != null;
  form.append("submission_kind", "marking");
  if (opts.batchId != null) form.append("batch_id", String(opts.batchId));
  if (opts.saveAsDraft) form.append("save_as_draft", "true");
  if (marking.submissionId != null) {
    form.append("edit_submission_id", String(marking.submissionId));
  }
  if (isEdit && marking.markingId != null) {
    form.append("edit_marking_id", String(marking.markingId));
    if (opts.saveAsDraft && marking.markingModifiedAtBaseline) {
      form.append("marking_modified_at_baseline", marking.markingModifiedAtBaseline);
    }
  }
  if (marking.postOfficeId != null) {
    form.append("post_office_id", String(marking.postOfficeId));
  }

  form.append("state", marking.state.trim());
  form.append("town", marking.town.trim());
  form.append("county_id", marking.countyId);
  form.append("county", marking.countyName);
  form.append("county_proposed", marking.countyProposed.trim());
  if (marking.type.trim()) form.append("type", marking.type.trim().toUpperCase());

  const circular = isTrueCircleShapeName(marking.shape);
  const widthToSend = marking.isManuscript ? "" : marking.widthMm.trim();
  const heightToSend = marking.isManuscript
    ? ""
    : (circular ? marking.widthMm : marking.heightMm).trim();
  if (!marking.isManuscript) {
    form.append("shape", marking.shape);
    if (marking.shapeId != null) form.append("shape_id", String(marking.shapeId));
  }
  if (marking.colorId != null) form.append("color_id", String(marking.colorId));
  form.append("color", marking.color);
  form.append("width_mm", widthToSend);
  form.append("height_mm", heightToSend);
  form.append("is_manuscript", String(marking.isManuscript));
  form.append("impression", marking.isManuscript ? "" : marking.impression.trim());
  if (!marking.isManuscript) {
    form.append("is_irreg", String(marking.isIrreg));
  }
  form.append("rate_val", marking.type.toUpperCase() === "RATEMARK" ? marking.rateVal.trim() : "");
  form.append("desc", marking.description.trim());
  if (marking.canChangeSubmitterName) {
    form.append("display_submitter_name", String(marking.displaySubmitterName));
  }
  if (opts.isEditor && marking.catalogCode.trim()) {
    form.append("catalog_code", marking.catalogCode.trim());
  }
  if (marking.inscriptionTxt.trim()) {
    form.append("inscription_txt", marking.inscriptionTxt.trim());
  }

  const citationDetails = marking.referenceWorkIds.map((id) => ({
    reference_work_id: id,
    ...(marking.referenceDetailsById[id]?.catalogNumber?.trim()
      ? { catalog_number: marking.referenceDetailsById[id]?.catalogNumber?.trim() }
      : {}),
    page_number: marking.referenceDetailsById[id]?.pageNumber?.trim() || undefined,
    url: marking.referenceDetailsById[id]?.citationUrl?.trim() || undefined,
  }));
  appendSubmissionCitations(form, marking.referenceWorkIds, citationDetails);

  const letteringToSend = marking.isManuscript ? "" : marking.letteringId || "";
  form.append("lettering_style_id", letteringToSend);
  form.append("lettering_id", letteringToSend);
  form.append("date_fmt", marking.dateFmt.trim());

  if (opts.isEditor && !isEdit) {
    const datesPayload = marking.markingDatesSeen.map((d) => ({
      date_year: d.dateYear,
      date_month: d.dateMonth,
      date_day: d.dateDay,
    }));
    form.append("marking_dates_seen", JSON.stringify(datesPayload));
  }

  const showDateBounds = opts.isEditor && marking.markingDatesSeen.length > 0;
  if (showDateBounds) {
    const boundaryToSend = (
      val: PartialDateInput,
      baseline: PartialDateInput,
    ): PartialDateValue | null => {
      if (!partialDateHasValue(val)) return null;
      if (partialDateKey(val) === partialDateKey(baseline)) return null;
      const parsed = validatePartialDate(val);
      return parsed.ok ? parsed.value : null;
    };
    const erdVal = boundaryToSend(marking.erd, marking.erdBaseline);
    const lrdVal = boundaryToSend(marking.lrd, marking.lrdBaseline);
    if (erdVal) appendBoundaryDate(form, "marking_erd", erdVal);
    if (lrdVal) appendBoundaryDate(form, "marking_lrd", lrdVal);
  }

  // Marking Edits Add Images Only (DECISIONS.md): never send removed_existing_image_keys,
  // existing_image_tags, or no_marking_image for catalog Marking edits.
  const tracingTags: string[] = [];
  const descriptions: string[] = [];
  const imageOrder: string[] = [];
  const changedSavedCaptions: Record<string, string> = {};

  for (const item of marking.gallery) {
    if (item.kind === "pending") {
      form.append("marking_image", item.upload.file, item.upload.file.name);
      tracingTags.push(item.upload.tracing ? "tracing" : "photograph");
      descriptions.push(item.upload.description.trim());
      imageOrder.push("__new__");
    } else {
      imageOrder.push(item.key);
      if (marking.submissionId != null && item.key in marking.savedCaptionEdits) {
        const caption = marking.savedCaptionEdits[item.key].trim();
        if (caption !== item.img.imageDescription.trim()) {
          changedSavedCaptions[item.key] = caption;
        }
      }
    }
  }
  form.append("marking_image_tags", JSON.stringify(tracingTags));
  if (descriptions.some(Boolean)) {
    form.append("marking_image_descriptions", JSON.stringify(descriptions));
  }
  if (Object.keys(changedSavedCaptions).length > 0) {
    form.append("existing_image_descriptions", JSON.stringify(changedSavedCaptions));
  }
  if (imageOrder.length > 0) {
    form.append("image_order", JSON.stringify(imageOrder));
  }
  if (!isEdit && marking.removedExistingImageKeys.length > 0) {
    form.append("removed_existing_image_keys", JSON.stringify(marking.removedExistingImageKeys));
  }
  if (!isEdit && marking.noMarkingImage) {
    form.append("no_marking_image", "true");
  }

  const trimmedComment = marking.contributorComment.trim();
  if (trimmedComment) {
    form.append("contributor_comment", trimmedComment);
    form.append("comment_for_editor", trimmedComment);
  }
  return form;
}

export interface WorkflowProgress {
  label: string;
  completed: number;
  total: number;
}

export interface BatchApproveSummaryEntry {
  submissionId: number;
  kind: "cover" | "marking";
  label: string;
  approved: boolean;
  markingId: number | null;
  coverId: number | null;
  reason?: string;
}

export type WorkflowActionOutcome =
  | {
      kind: "draft";
      batchId: number | null;
      submissionIdsByKey: Record<string, number>;
    }
  | {
      kind: "submitted";
      batchId: number | null;
      submissionIds: number[];
      markingSubmissionIds: number[];
      coverSubmissionIds: number[];
    }
  | {
      kind: "approved-single";
      batchId: number | null;
      submissionId: number;
      entryKind: "cover" | "marking";
      result: DecideResult;
    }
  | {
      kind: "approved-single-refused";
      batchId: number | null;
      submissionId: number;
      error: string;
    }
  | {
      kind: "approved-batch";
      batchId: number;
      entries: BatchApproveSummaryEntry[];
      approvedCount: number;
      failedCount: number;
    };

async function hydrateExistingCoverForPromotion(
  cover: WorkflowCoverItem,
): Promise<WorkflowCoverItem> {
  if (cover.coverId == null) return cover;
  const needsFetch = !cover.type || (!partialDateHasValue(cover.coverDate) && !cover.coverDate.unknown);
  if (!needsFetch && (cover.gallery.length > 0 || cover.noCoverImage)) {
    return cover;
  }
  const [detail, imgs] = await Promise.all([
    getCoverById(cover.coverId),
    getImagesForSubject({ subjectType: "COVER", subjectId: cover.coverId }).catch(() => []),
  ]);
  const base = detail ? coverItemFromDetail(detail, "edit", imgs, [], { key: cover.key }) : cover;
  const hasDate = partialDateHasValue(base.coverDate) || base.coverDate.unknown;
  return {
    ...base,
    submissionId: cover.submissionId,
    routingState: cover.routingState || base.routingState,
    coverDate: hasDate ? base.coverDate : { unknown: true, year: "", month: "", day: "" },
    noCoverImage: base.gallery.length === 0 ? true : base.noCoverImage,
  };
}

/**
 * Execute Save Draft, Submit, or Editor Submit & Approve for the current workflow state.
 *
 * Respects Nginx 100 MB / Gunicorn 30 s limits by saving each Entry individually
 * as a draft Submission in a SubmissionBatch, syncing links, and atomically
 * calling POST /submission-batches/{id}/submit/.
 */
export async function executeWorkflowAction(
  state: WorkflowState,
  opts: {
    mode: "draft" | "submit" | "submit-and-approve";
    isEditor: boolean;
    onProgress?: (progress: WorkflowProgress) => void;
  },
): Promise<WorkflowActionOutcome> {
  const { mode, isEditor, onProgress } = opts;

  // Special case: editing a single already-submitted (pending / needs_revision / rejected)
  // Submission directly via ?edit=:submissionId (no draft batch mutation allowed).
  if (state.singleSubmissionContext && state.singleSubmissionContext.status !== "draft") {
    const ctx = state.singleSubmissionContext;
    const isCover = ctx.kind === "cover";
    const cover = isCover ? state.covers[0] : null;
    const marking = !isCover ? state.markings[0] : null;

    onProgress?.({ label: "Saving submission...", completed: 0, total: 1 });
    let form: SubmissionFormData;
    if (cover) {
      const candidates = candidateRegionsForCover(cover, state);
      const stateRoute = cover.routingState || candidates[0] || "";
      const link = state.links.find((l) => l.coverKey === cover.key);
      const linkedMarking = link
        ? state.markings.find((m) => m.key === link.markingKey)
        : undefined;
      form = buildCoverFormData(cover, {
        saveAsDraft: mode === "draft",
        stateRoute,
        parentMarkingId: linkedMarking?.markingId ?? null,
        isBackstamp: link?.isBackstamp,
      });
    } else if (marking) {
      form = buildMarkingFormData(marking, {
        saveAsDraft: mode === "draft",
        isEditor,
      });
    } else {
      throw new Error("No submission found to save.");
    }

    const res = await createSubmission(form);
    const subId = res.submissionId ?? ctx.submissionId;
    onProgress?.({ label: "Saved", completed: 1, total: 1 });

    if (mode === "draft") {
      return {
        kind: "draft",
        batchId: ctx.batchId,
        submissionIdsByKey: {
          [(cover ?? marking)!.key]: subId,
        },
      };
    }
    if (mode === "submit-and-approve") {
      const outcome = await approveSubmittedEntry(subId);
      if (outcome.status === "approved") {
        return {
          kind: "approved-single",
          batchId: ctx.batchId,
          submissionId: subId,
          entryKind: ctx.kind,
          result: outcome.result,
        };
      }
      return {
        kind: "approved-single-refused",
        batchId: ctx.batchId,
        submissionId: subId,
        error: outcome.error,
      };
    }
    return {
      kind: "submitted",
      batchId: ctx.batchId,
      submissionIds: [subId],
      markingSubmissionIds: isCover ? [] : [subId],
      coverSubmissionIds: isCover ? [subId] : [],
    };
  }

  // Unified batch protocol: works cleanly for 1 Entry or many Entries.
  const validation = validateWorkflowBatch(state, { isEditor });
  const promotedSet = new Set(validation.promotedCoverKeys);

  const markingsToSave = state.markings.filter((m) => m.mode !== "existing");
  const coversToSave = state.covers.filter(
    (c) => c.mode !== "existing" || promotedSet.has(c.key),
  );

  const totalSteps =
    markingsToSave.length +
    coversToSave.length +
    (mode === "draft" ? 1 : mode === "submit" ? 2 : 3);
  let completed = 0;

  let batchId = state.batchId;
  if (batchId == null) {
    onProgress?.({ label: "Creating submission batch...", completed, total: totalSteps });
    const created = await createSubmissionBatch(state.batchNotes);
    batchId = created.id;
  }

  // Abandon any draft child submissions removed from this batch.
  for (const removedId of state.removedSubmissionIds) {
    await createSubmission({ edit_submission_id: removedId, abandon_draft: true });
  }

  const submissionIdsByKey: Record<string, number> = {};

  // 1. Save Marking drafts first so their IDs exist for links.
  for (let i = 0; i < markingsToSave.length; i += 1) {
    const marking = markingsToSave[i];
    onProgress?.({
      label: `Saving Marking ${i + 1} of ${markingsToSave.length}...`,
      completed,
      total: totalSteps,
    });
    const form = buildMarkingFormData(marking, {
      batchId,
      saveAsDraft: true,
      isEditor,
    });
    const res = await createSubmission(form);
    const savedId = res.submissionId ?? marking.submissionId;
    if (savedId == null) {
      throw new Error("The server did not return a Submission id for a Marking.");
    }
    submissionIdsByKey[marking.key] = savedId;
    completed += 1;
  }

  // 2. Save Cover drafts (including any Decision 2 promoted link-only Cover edits).
  for (let i = 0; i < coversToSave.length; i += 1) {
    let cover = coversToSave[i];
    const isPromoted = promotedSet.has(cover.key);
    onProgress?.({
      label: `Saving Cover ${i + 1} of ${coversToSave.length}...`,
      completed,
      total: totalSteps,
    });
    if (isPromoted) {
      cover = await hydrateExistingCoverForPromotion(cover);
    }
    const candidates = candidateRegionsForCover(cover, state);
    const stateRoute = cover.routingState.trim() || (candidates.length === 1 ? candidates[0] : "");
    const form = buildCoverFormData(cover, {
      batchId,
      saveAsDraft: true,
      stateRoute,
      promotedFromExisting: isPromoted,
    });
    const res = await createSubmission(form);
    const savedId = res.submissionId ?? cover.submissionId;
    if (savedId == null) {
      throw new Error("The server did not return a Submission id for a Cover.");
    }
    submissionIdsByKey[cover.key] = savedId;
    completed += 1;
  }

  // 3. Sync SubmissionLink rows on the draft batch.
  const coverByKey = new Map(state.covers.map((c) => [c.key, c]));
  const markingByKey = new Map(state.markings.map((m) => [m.key, m]));
  const linkInputs: SubmissionBatchLinkInput[] = [];

  for (const link of state.links) {
    const cover = coverByKey.get(link.coverKey);
    const marking = markingByKey.get(link.markingKey);
    if (!cover || !marking) continue;

    const coverSubId = submissionIdsByKey[cover.key] ?? null;
    const markingSubId = submissionIdsByKey[marking.key] ?? null;
    // Review-gate invariant: skip untouched published-to-published links.
    if (coverSubId == null && markingSubId == null) continue;

    const entry: SubmissionBatchLinkInput = {
      is_backstamp: link.isBackstamp,
      placement: link.placement.trim() || null,
    };
    if (coverSubId != null) {
      entry.cover_submission_id = coverSubId;
    } else if (cover.coverId != null) {
      entry.cover_id = cover.coverId;
    } else {
      continue;
    }

    if (markingSubId != null) {
      entry.marking_submission_id = markingSubId;
    } else if (marking.markingId != null) {
      entry.marking_id = marking.markingId;
    } else {
      continue;
    }

    linkInputs.push(entry);
  }

  onProgress?.({ label: "Saving batch links...", completed, total: totalSteps });
  await updateSubmissionBatch(batchId, {
    notes: state.batchNotes.trim(),
    links: linkInputs,
  });
  completed += 1;

  if (mode === "draft") {
    return {
      kind: "draft",
      batchId,
      submissionIdsByKey,
    };
  }

  // 4. Atomic finalize (draft -> pending).
  onProgress?.({ label: "Submitting batch for review...", completed, total: totalSteps });
  const submitRes = await submitSubmissionBatch(batchId);
  completed += 1;

  if (mode === "submit") {
    return {
      kind: "submitted",
      batchId: submitRes.batchId,
      submissionIds: submitRes.submissionIds,
      markingSubmissionIds: submitRes.markingSubmissionIds,
      coverSubmissionIds: submitRes.coverSubmissionIds,
    };
  }

  // 5. Editor Submit & Approve (Decision 3).
  const orderedIds = [...submitRes.markingSubmissionIds, ...submitRes.coverSubmissionIds];
  onProgress?.({
    label: `Approving ${orderedIds.length} ${orderedIds.length === 1 ? "Entry" : "Entries"}...`,
    completed,
    total: totalSteps,
  });

  if (orderedIds.length === 1) {
    const singleId = orderedIds[0];
    const singleKind: "cover" | "marking" = submitRes.coverSubmissionIds.includes(singleId)
      ? "cover"
      : "marking";
    const outcome = await approveSubmittedEntry(singleId);
    if (outcome.status === "approved") {
      return {
        kind: "approved-single",
        batchId: submitRes.batchId,
        submissionId: singleId,
        entryKind: singleKind,
        result: outcome.result,
      };
    }
    return {
      kind: "approved-single-refused",
      batchId: submitRes.batchId,
      submissionId: singleId,
      error: outcome.error,
    };
  }

  const bulkResult = await bulkReviewSubmissions("approve", orderedIds);
  const failedMap = new Map<number, BulkReviewFailure>(
    bulkResult.failed.map((f) => [f.id, f]),
  );

  let refreshedBatch: SubmissionBatchDetail | null = null;
  try {
    refreshedBatch = await getSubmissionBatch(submitRes.batchId);
  } catch {
    refreshedBatch = submitRes.batch;
  }

  const childById = new Map((refreshedBatch?.submissions ?? []).map((c) => [c.id, c]));
  const labelBySubId = new Map<number, string>();
  state.covers.forEach((c, idx) => {
    const sid = submissionIdsByKey[c.key];
    if (sid != null) labelBySubId.set(sid, coverDisplayTitle(c, idx));
  });
  state.markings.forEach((m, idx) => {
    const sid = submissionIdsByKey[m.key];
    if (sid != null) labelBySubId.set(sid, markingDisplayTitle(m, idx));
  });

  const entries: BatchApproveSummaryEntry[] = orderedIds.map((subId) => {
    const child = childById.get(subId);
    const kind: "cover" | "marking" = submitRes.coverSubmissionIds.includes(subId)
      ? "cover"
      : "marking";
    const failure = failedMap.get(subId);
    const approved = bulkResult.succeeded.includes(subId) && !failure;
    return {
      submissionId: subId,
      kind,
      label: labelBySubId.get(subId) ?? `Submission #${subId}`,
      approved,
      markingId: child?.markingId ?? null,
      coverId: child?.coverId ?? null,
      reason: failure?.reason,
    };
  });

  return {
    kind: "approved-batch",
    batchId: submitRes.batchId,
    entries,
    approvedCount: entries.filter((e) => e.approved).length,
    failedCount: entries.filter((e) => !e.approved).length,
  };
}
