import { type SubmittedData } from "@/lib/submission";
import apiClient, { ensureCsrfToken } from "@/lib/api";
import { httpStatusOf } from "@/lib/httpStatus";
import { requestMessage } from "@/lib/requestMessage";
import { isUncertainWrite } from "@/lib/uncertainWrite";
import { getActiveSiteInfo } from "@/services/site";
import { sortCoversEarliestFirst } from "@/lib/associatedCoverSort";
import type { ComparisonRow } from "@/lib/editComparison";
import { normalizeAngle } from "@/lib/imageRotation";
import { listSubmissions, type Submission } from "@/services/submissions";
import {
  coverSubmissionDisplayLabel,
  isCoverSubmissionData,
  parentMarkingIdFromSubmission,
} from "@/lib/submissionDisplay";
import {
  submissionImageMetasFromSubmittedData,
  submissionMetaImageUrl,
} from "@/lib/submissionImages";
import {
  partialDateInputFromSubmittedData,
  validatePartialDate,
  type DateSeenGranularity,
} from "@/lib/partialDate";

/**
 * Unified Marking service. The v2 API returns one row per marking
 * (TOWNMARK | RATEMARK | AUXMARK), so the frontend does not fan out
 * per-row to type-specific side endpoints.
 *
 * Endpoints (under /api/v2):
 *   GET    /markings/                       list, paginated
 *   GET    /markings/{id}/                  detail
 *   GET    /markings/{id}/changelog/        version history
 *   POST   /markings/{id}/restore-version/  restore prior version
 *   POST   /markings/{id}/remove/           soft-remove into recycle bin
 *   POST   /markings/{id}/restore/          restore from recycle bin
 *   GET    /markings/recycle-bin/           removed markings (editor-scoped)
 *   GET    /markings/my-assigned/           editor's assigned-region rows
 *   GET    /markings-range/                 catalog earliest/latest year
 *   GET    /images/?subject_type=MARKING&subject_id=<id>  marking images
 */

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
  /**
   * Pixel dimensions as stored. 0 when the source row recorded none --
   * submission_apply writes `int(meta.get("image_width") or 0)` -- which
   * classifyImageShape treats as indeterminate, so unknown data prompts
   * nothing. issues.md 167 / Trello T37.
   */
  imageWidth: number;
  imageHeight: number;
}

export type ImageSubjectType = MarkingImage["subjectType"];

interface ImageApiResponse {
  count?: number;
  next?: string | null;
  previous?: string | null;
  results?: unknown[];
}

interface ImageApiRow {
  image_id?: unknown;
  subject_type?: unknown;
  subject_id?: unknown;
  image_url?: unknown;
  image_view?: unknown;
  original_filename?: unknown;
  storage_filename?: unknown;
  image_description?: unknown;
  is_tracing?: unknown;
  display_order?: unknown;
  image_width?: unknown;
  image_height?: unknown;
}

function mapImageRow(raw: unknown): MarkingImage | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as ImageApiRow;
  const imageId = toIdOrNull(o.image_id);
  const subjectTypeRaw = String(o.subject_type ?? "").toUpperCase();
  const subjectType: MarkingImage["subjectType"] =
    subjectTypeRaw === "COVER" ? "COVER" : "MARKING";
  const subjectId = toIdOrNull(o.subject_id);
  if (imageId == null || subjectId == null) return null;
  return {
    imageId,
    subjectType,
    subjectId,
    imageUrl: typeof o.image_url === "string" ? o.image_url : null,
    imageView: toStr(o.image_view),
    originalFilename: toStr(o.original_filename),
    storageFilename: toStr(o.storage_filename),
    imageDescription: toStr(o.image_description),
    isTracing: Boolean(o.is_tracing),
    displayOrder: toNumOrNull(o.display_order) ?? 0,
    imageWidth: toNumOrNull(o.image_width) ?? 0,
    imageHeight: toNumOrNull(o.image_height) ?? 0,
  };
}

/** Pixel size for multipart image metadata (server still recomputes from bytes). */
async function readImagePixelSize(file: File): Promise<{ width: number; height: number }> {
  if (typeof createImageBitmap === "function") {
    const bmp = await createImageBitmap(file);
    try {
      return { width: bmp.width, height: bmp.height };
    } finally {
      bmp.close?.();
    }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({
        width: img.naturalWidth || img.width || 1,
        height: img.naturalHeight || img.height || 1,
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not decode image"));
    };
    img.src = url;
  });
}

export async function getImagesForSubject(params: {
  subjectType: ImageSubjectType;
  subjectId: number;
}): Promise<MarkingImage[]> {
  try {
    const res = await apiClient.get<ImageApiResponse>("/images/", {
      params: {
        subject_type: params.subjectType,
        subject_id: String(params.subjectId),
        ordering: "display_order",
      },
    });
    const results = Array.isArray(res.data?.results) ? res.data.results : [];
    return results.map(mapImageRow).filter((x): x is MarkingImage => x != null);
  } catch {
    return [];
  }
}

export async function createImageForSubject(params: {
  file: File;
  subjectType: ImageSubjectType;
  subjectId: number;
  imageView: string;
  imageDescription?: string | null;
  isTracing?: boolean;
  displayOrder?: number;
}): Promise<MarkingImage | null> {
  const form = new FormData();
  form.append("file", params.file, params.file.name);
  const safeName = (params.file.name || "image").slice(0, 255);
  form.append("original_filename", safeName);
  const mime =
    params.file.type && params.file.type.startsWith("image/")
      ? params.file.type
      : "image/jpeg";
  form.append("mime_type", mime);
  form.append("file_size_bytes", String(params.file.size));
  try {
    const { width, height } = await readImagePixelSize(params.file);
    form.append("image_width", String(width));
    form.append("image_height", String(height));
  } catch {
    form.append("image_width", "1");
    form.append("image_height", "1");
  }
  form.append("subject_type", params.subjectType);
  form.append("subject_id", String(params.subjectId));
  form.append("image_view", params.imageView);
  if (params.imageDescription != null) {
    form.append("image_description", params.imageDescription);
  }
  if (params.isTracing != null) {
    form.append("is_tracing", String(params.isTracing));
  }
  if (params.displayOrder != null) {
    form.append("display_order", String(params.displayOrder));
  }
  try {
    await ensureCsrfToken();
    const res = await apiClient.post("/images/", form);
    return mapImageRow(res.data);
  } catch {
    return null;
  }
}

export async function updateImage(
  imageId: number,
  patch: Partial<Pick<MarkingImage, "displayOrder" | "isTracing" | "imageDescription">>,
): Promise<boolean> {
  const payload: Record<string, unknown> = {};
  if (patch.displayOrder != null) payload.display_order = patch.displayOrder;
  if (patch.isTracing != null) payload.is_tracing = patch.isTracing;
  if (patch.imageDescription != null) payload.image_description = patch.imageDescription;
  try {
    await apiClient.patch(`/images/${imageId}/`, payload);
    return true;
  } catch {
    return false;
  }
}

/**
 * PATCH /api/v2/images/{image_id}/ -- reassign an image to another subject
 * (issue #48). image_view must be valid for the target subject type
 * (MARKING: FULL/DETAIL; COVER: FRONT/BACK/INTERIOR/DETAIL); the backend
 * validates target existence and view pairing and handles default-image
 * promotion on the source subject.
 */
export async function moveImageSubject(
  imageId: number,
  subjectType: "MARKING" | "COVER",
  subjectId: number,
  imageView: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    await ensureCsrfToken();
    await apiClient.patch(`/images/${imageId}/`, {
      subject_type: subjectType,
      subject_id: subjectId,
      image_view: imageView,
    });
    return { ok: true };
  } catch (err: unknown) {
    const ax = err as {
      response?: {
        data?: { detail?: string; subject_id?: string[]; image_view?: string[] };
      };
    };
    const data = ax.response?.data;
    const message =
      data?.detail ?? data?.subject_id?.[0] ?? data?.image_view?.[0];
    return {
      ok: false,
      message: typeof message === "string" ? message : "Could not reassign image.",
    };
  }
}

/**
 * POST /api/v2/images/{image_id}/crop/ -- save a rectangle of this image as a
 * new image on the same subject (issue #77).
 *
 * Used to cut the marking out of a scan of a whole cover, so the full scan can
 * then be moved to a Cover with moveImageSubject without leaving the marking
 * imageless. The source image is not modified.
 *
 * Coordinates are in the source image's own pixels, not display pixels -- the
 * caller must scale for any on-screen resizing before sending.
 */
export type CropDestination = {
  subjectType: "MARKING";
  subjectId: number;
  imageView?: "FULL" | "DETAIL";
};

export async function cropImage(
  imageId: number,
  rect: { x: number; y: number; width: number; height: number },
  /**
   * Send the crop to an associated Marking that has no image instead of the
   * source's own subject (Trello T37, workspace issues.md #182). The server
   * validates the destination; the client only offers eligible ones.
   */
  destination?: CropDestination,
  /**
   * Clockwise degrees to turn the image before cutting the rect, which is in
   * the turned image's pixels (workspace issue #193). Sent only when non-zero.
   */
  angle = 0,
): Promise<{ ok: true; imageId: number } | { ok: false; message: string }> {
  const turn = normalizeAngle(angle);
  await ensureCsrfToken();
  try {
    const { data } = await apiClient.post(`/images/${imageId}/crop/`, {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      ...(destination
        ? {
            subject_type: destination.subjectType,
            subject_id: destination.subjectId,
            image_view: destination.imageView ?? "FULL",
          }
        : {}),
      ...(turn !== 0 ? { angle: turn } : {}),
    });
    return { ok: true, imageId: data.image_id };
  } catch (err: unknown) {
    const ax = err as {
      response?: { data?: { detail?: string; image_view?: string[]; subject_id?: string[] } };
    };
    const data = ax.response?.data;
    const message = data?.detail ?? data?.image_view?.[0] ?? data?.subject_id?.[0];
    return {
      ok: false,
      message: typeof message === "string" ? message : "Could not crop image.",
    };
  }
}

/**
 * POST /api/v2/images/{image_id}/rotate/ -- turn a Marking or Cover image clockwise in
 * place by any angle (Trello T66, workspace issue #193). The server writes the
 * turned pixels to a new file, so the refreshed record carries a new URL; the
 * previous file is kept.
 */
export async function rotateImage(
  imageId: number,
  angle: number,
): Promise<{ ok: true } | { ok: false; message: string }> {
  await ensureCsrfToken();
  try {
    await apiClient.post(`/images/${imageId}/rotate/`, { angle: normalizeAngle(angle) });
    return { ok: true };
  } catch (err: unknown) {
    const message = (err as { response?: { data?: { detail?: string } } }).response?.data?.detail;
    return {
      ok: false,
      message: typeof message === "string" ? message : "Could not rotate image.",
    };
  }
}

/**
 * POST /api/v2/images/{image_id}/caption/ -- change a saved image's caption
 * (Trello T87). The server logs it to the Entry's Record History.
 */
export async function updateImageCaption(
  imageId: number,
  caption: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  await ensureCsrfToken();
  try {
    await apiClient.post(`/images/${imageId}/caption/`, { image_description: caption });
    return { ok: true };
  } catch (err: unknown) {
    const message = (err as { response?: { data?: { detail?: string } } }).response?.data?.detail;
    return {
      ok: false,
      message: typeof message === "string" ? message : "Could not save the caption.",
    };
  }
}

/**
 * DELETE /api/v2/images/{image_id}/ -- remove one image row.
 *
 * Cwd for manual verification: frontend/.
 * Command: npm run build
 * Expected exit code: 0.
 *
 * The backend deletes only the Image row; shared files remain on disk. That is
 * the intended quick-delete behavior for an editor cleaning up a bad catalog
 * image from a detail page without visiting the full edit flow.
 */
export async function deleteImage(
  imageId: number,
): Promise<{ ok: true } | { ok: false; message: string }> {
  await ensureCsrfToken();
  try {
    await apiClient.delete(`/images/${imageId}/`);
    return { ok: true };
  } catch (err: unknown) {
    const ax = err as { response?: { data?: { detail?: string } } };
    const detail = ax.response?.data?.detail;
    return {
      ok: false,
      message: typeof detail === "string" ? detail : "Could not delete image.",
    };
  }
}

/**
 * Toggle the state-editor "reviewed/confirmed" flag on a marking (Issue #22).
 * Persisted via the same editor-gated PATCH path as other catalog edits; the
 * backend rejects the write unless the caller is the state editor responsible
 * for the marking's region (or an admin). Returns false on any error.
 */
export async function updateMarkingReviewed(
  markingId: number,
  reviewed: boolean,
): Promise<boolean> {
  try {
    await apiClient.patch(`/markings/${markingId}/`, { is_reviewed: reviewed });
    return true;
  } catch {
    return false;
  }
}

/**
 * Subset of ReferenceWork fields embedded in a Citation row, sufficient
 * to render a citation entry without a second /reference-works/ call.
 * Mirrors the read-only `reference_work_details` field on the v2
 * CitationSerializer. Numeric ids come from the Django default `id` PK.
 */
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

/** One Citation row attached to a marking via (subject_type=MARKING, subject_id=id). */
export interface MarkingCitation {
  id: number;
  /** Optional catalog entry number within the reference work (e.g. AB35, RU 1). */
  catalogNumber: string;
  /**
   * Page, section, or URL within the reference work. Backend column is
   * non-null with max_length=500; we still defensively trim/coerce.
   */
  citationDetail: string;
  /** Nested reference work data; null only if the API omits it. */
  referenceWork: MarkingCitationReferenceWork | null;
}

/** One territory/state a town belonged to (multi-territory support, #24). */
export interface MarkingRegion {
  id: number;
  name: string;
  abbrev: string;
  regionTier: string;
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
  /**
   * Issue #123. True when this is a West Virginia marking with evidence of use
   * on or before WV's separation from Virginia (1863-06-20), so it ALSO appears
   * under a Virginia state filter. `state` still reads "West Virginia" -- a
   * marking has one home state; this is a second filter membership, not a
   * second classification of the record.
   */
  crossListedPreStatehood?: boolean;
  town: string;
  shapeName: string;
  letteringName: string;
  colorName: string;
  colorHex?: string;
  postOfficeName: string;
  regionName: string;
  // All territories/states this town belonged to over time (current-first).
  // regionName/state remain the single primary region for back-compat.
  regions: MarkingRegion[];
  earliestSeen: string | null;
  earliestSeenGranularity: string | null;
  earliestSeenCoverId: number | null;
  latestSeen: string | null;
  latestSeenGranularity: string | null;
  latestSeenCoverId: number | null;
  // All MARKING-scoped DateSeen rows the catalog records for this marking (one
  // per observed date), ordered by date. Detail view only; used to render a
  // "Dates Seen" listing when there are multiple dates (issue #25).
  datesSeen: AssociatedDateSeen[];
  mainImage: MarkingImage | null;
  secondImage: MarkingImage | null;
  images: MarkingImage[];
  citations: MarkingCitation[];
  isRemoved: boolean;
  canRemove: boolean;
  /** issues.md 107: this viewer may add/correct/remove the marking's own dates (region-scoped, server-decided). */
  canEditDates: boolean;
  /**
   * Recycle-bin metadata: only GET /markings/recycle-bin/ returns these, so they
   * are optional rather than required -- a marking built from any other endpoint
   * (or a test fixture) legitimately has no removal record (#89).
   */
  removedAt?: string | null;
  removedByUsername?: string | null;
  removalReason?: string;
  // Whether a state editor has personally vetted this record (Issue #22).
  isReviewed: boolean;
  /** Submitter opted in to show their name on the public marking detail page. */
  displaySubmitterName: boolean;
  /** Submitter display name; null unless they opted in (server-gated). */
  submitterName: string | null;
  // Contributor's "comment for editor" and the editor's review feedback, sourced
  // from the marking's approved Submission. The backend returns "" to anyone
  // who is not that contributor or an editor, so a non-empty value is safe to show.
  commentForEditor: string;
  editorFeedback: string;
  // Issue #110. The ingest's "[VPHC: ...]" markers are stripped out of `desc`
  // on approval because `desc` is public; this is the doubt they carried,
  // returned only to editors and the contributor. Null for everyone else, so a
  // non-null value is already authorised to render.
  vphcProvenance: Record<string, unknown> | null;
}

export interface MarkingChangelogEvent {
  event_id: number;
  transaction_uuid: string;
  timestamp: string;
  action: string;
  action_label: string;
  actor: string | null;
  /**
   * Email address of the user who performed the event. Surfaced separately
   * from `actor` so the Record History panel can guarantee an email-based
   * audit trail even when the username happens to differ.
   */
  actor_email: string | null;
  source: string;
  submission_id: number | null;
  version_no: number | null;
  summary: string;
  diff: Array<{ field: string; before: unknown; after: unknown }>;
  /** Set on "Image caption changed" entries only (Trello T87). */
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

/** Normalize image URL to absolute using the API origin when needed. */
export function normalizeImageUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;
  const base = apiClient.defaults.baseURL;
  if (!base || !/^https?:\/\//i.test(base)) return path;
  try {
    const url = new URL(base);
    const relative = path.startsWith("/") ? path : `/${path}`;
    return `${url.origin}${relative}`;
  } catch {
    return path;
  }
}

/** Pull a usable URL out of an API image payload (or string). */
export function getMarkingListImageUrl(
  img: MarkingImage | string | null | undefined
): string | null {
  if (img == null) return null;
  if (typeof img === "string") return img || null;
  return img.imageUrl ?? null;
}

function toStr(v: unknown): string {
  if (v == null) return "";
  return String(v).trim();
}

function toNumOrNull(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
}

function toIdOrNull(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return toIdOrNull(o.id);
  }
  const n = parseInt(String(v), 10);
  return Number.isFinite(n) ? n : null;
}

function decimalToString(v: unknown): string | null {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

function mapImage(raw: unknown): MarkingImage | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const subjectType = toStr(o.subject_type) || "MARKING";
  const subjectId = toIdOrNull(o.subject_id) ?? 0;
  const imageId = toIdOrNull(o.image_id) ?? 0;
  return {
    imageId,
    subjectType: (subjectType === "COVER" ? "COVER" : "MARKING") as "COVER" | "MARKING",
    subjectId,
    imageUrl: typeof o.image_url === "string" ? o.image_url : null,
    imageView: toStr(o.image_view),
    originalFilename: toStr(o.original_filename),
    storageFilename: toStr(o.storage_filename),
    imageDescription: toStr(o.image_description),
    isTracing: Boolean(o.is_tracing),
    displayOrder: toNumOrNull(o.display_order) ?? 0,
    imageWidth: toNumOrNull(o.image_width) ?? 0,
    imageHeight: toNumOrNull(o.image_height) ?? 0,
  };
}

function mapImageList(raw: unknown): MarkingImage[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(mapImage).filter((x): x is MarkingImage => x !== null);
}

function mapCitationReferenceWork(raw: unknown): MarkingCitationReferenceWork | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = toIdOrNull(o.id);
  if (id == null) return null;
  return {
    id,
    code: typeof o.code === "string" && o.code ? o.code : null,
    title: toStr(o.title),
    authorship: toStr(o.authorship),
    publisher: toStr(o.publisher),
    publicationYear: toNumOrNull(o.publication_year),
    edition: toStr(o.edition),
    volume: toStr(o.volume),
    isbn: toStr(o.isbn),
    url: toStr(o.url),
  };
}

function mapCitation(raw: unknown): MarkingCitation | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = toIdOrNull(o.id);
  if (id == null) return null;
  return {
    id,
    catalogNumber: toStr(o.catalog_number),
    citationDetail: toStr(o.citation_detail),
    referenceWork: mapCitationReferenceWork(o.reference_work_details),
  };
}

function mapCitationList(raw: unknown): MarkingCitation[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(mapCitation).filter((x): x is MarkingCitation => x !== null);
}

/**
 * Default sub-jurisdiction tiers (APMC). Live displays read the active site
 * pack's subregion_tiers (Trello T126) so BPMC can treat COUNTY as primary.
 */
const DEFAULT_SUBREGION_TIERS = ["COUNTY", "CITY"] as const;

function resolveSubregionTierSet(subregionTiers?: readonly string[]): Set<string> {
  const list = subregionTiers ?? getActiveSiteInfo()?.subregionTiers ?? DEFAULT_SUBREGION_TIERS;
  return new Set(list.map((tier) => tier.toUpperCase()));
}

/** Primary jurisdiction affiliations of a marking's town, configured subregions removed. */
export function primaryRegions(
  record: Pick<MarkingRecord, "regions">,
  subregionTiers?: readonly string[],
): MarkingRegion[] {
  const excluded = resolveSubregionTierSet(subregionTiers);
  return record.regions.filter((r) => !excluded.has(r.regionTier.toUpperCase()));
}

/** Subregion county rows of a marking's town (empty when COUNTY is a primary tier). */
export function countyRegions(
  record: Pick<MarkingRecord, "regions">,
  subregionTiers?: readonly string[],
): MarkingRegion[] {
  if (!resolveSubregionTierSet(subregionTiers).has("COUNTY")) {
    return [];
  }
  return record.regions.filter((r) => r.regionTier.toUpperCase() === "COUNTY");
}

/**
 * Display string for the primary Region row: every primary jurisdiction a town
 * belonged to, current-first, comma-separated (multi-territory support, #24).
 * Falls back to the single primary region (`state`) when the regions list is
 * absent or only holds subregions.
 */
export function regionsDisplay(
  record: Pick<MarkingRecord, "regions" | "state">,
  subregionTiers?: readonly string[],
): string {
  const names = primaryRegions(record, subregionTiers)
    .map((r) => r.name.trim())
    .filter((n) => n !== "");
  return names.length > 0 ? names.join(", ") : record.state;
}

/** Display string for the subregion "County" row: comma-separated county names, or "". */
export function countyDisplay(
  record: Pick<MarkingRecord, "regions">,
  subregionTiers?: readonly string[],
): string {
  return countyRegions(record, subregionTiers)
    .map((r) => r.name.trim())
    .filter((n) => n !== "")
    .join(", ");
}


function mapRegionList(raw: unknown): MarkingRegion[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((r): MarkingRegion | null => {
      const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
      const id = toIdOrNull(o.id);
      const name = toStr(o.name);
      if (id == null || !name) return null;
      return { id, name, abbrev: toStr(o.abbrev), regionTier: toStr(o.region_tier) };
    })
    .filter((x): x is MarkingRegion => x !== null);
}

/**
 * Convert a /markings/ list or detail payload into MarkingRecord.
 * Single-pass mapper: snake_case in, camelCase out, no fallbacks. The API
 * is now the canonical shape; if a field is missing, the empty default is
 * what the UI renders.
 */
export function mapApiMarkingToRecord(raw: unknown): MarkingRecord {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const idVal = toIdOrNull(o.id) ?? 0;
  const images = mapImageList(o.images);
  const mainImage = mapImage(o.main_image) ?? images[0] ?? null;
  const secondImage = mapImage(o.second_image) ?? images[1] ?? null;
  const typeRaw = toStr(o.type).toUpperCase();
  const type: MarkingTypeValue =
    typeRaw === "RATEMARK" ? "RATEMARK" : typeRaw === "AUXMARK" ? "AUXMARK" : "TOWNMARK";
  return {
    id: idVal,
    code: toStr(o.code),
    type,
    catalogTxt: toStr(o.catalog_txt),
    inscriptionTxt: toStr(o.inscription_txt),
    desc: toStr(o.desc),
    isManuscript: Boolean(o.is_manuscript),
    isIrreg: o.is_irreg == null ? null : Boolean(o.is_irreg),
    width: decimalToString(o.width),
    height: decimalToString(o.height),
    sizeDisplay: typeof o.size_display === "string" ? o.size_display : null,
    dateFmt: toStr(o.date_fmt),
    impression: toStr(o.impression),
    rateVal: decimalToString(o.rate_val),
    postOfficeId: toIdOrNull(o.post_office),
    shapeId: toIdOrNull(o.shape),
    letteringId: toIdOrNull(o.lettering),
    colorId: toIdOrNull(o.color),
    state: toStr(o.state),
    stateAbbrev: toStr(o.state_abbrev),
    crossListedPreStatehood: Boolean(o.cross_listed_pre_statehood),
    town: toStr(o.town),
    shapeName: toStr(o.shape_name),
    letteringName: toStr(o.lettering_name),
    colorName: toStr(o.color_name),
    colorHex: toStr(o.color_hex),
    postOfficeName: toStr(o.post_office_name),
    regionName: toStr(o.region_name),
    regions: mapRegionList(o.regions),
    earliestSeen: typeof o.earliest_seen === "string" && o.earliest_seen ? o.earliest_seen : null,
    earliestSeenGranularity:
      typeof o.earliest_seen_granularity === "string" && o.earliest_seen_granularity
        ? o.earliest_seen_granularity
        : null,
    earliestSeenCoverId: toIdOrNull(o.earliest_seen_cover_id),
    latestSeen: typeof o.latest_seen === "string" && o.latest_seen ? o.latest_seen : null,
    latestSeenGranularity:
      typeof o.latest_seen_granularity === "string" && o.latest_seen_granularity
        ? o.latest_seen_granularity
        : null,
    latestSeenCoverId: toIdOrNull(o.latest_seen_cover_id),
    datesSeen: (Array.isArray(o.dates_seen) ? o.dates_seen : [])
      .map(mapAssociatedDateSeen)
      .filter((x): x is AssociatedDateSeen => x !== null),
    mainImage,
    secondImage,
    images,
    citations: mapCitationList(o.citations),
    isRemoved: Boolean((raw as { is_removed?: boolean }).is_removed),
    canRemove: Boolean((raw as { can_remove?: boolean }).can_remove),
    canEditDates: Boolean((raw as { can_edit_dates?: boolean }).can_edit_dates),
    removedAt: (raw as { removed_at?: string | null }).removed_at ?? null,
    removedByUsername:
      (raw as { removed_by_username?: string | null }).removed_by_username ?? null,
    removalReason: String((raw as { removal_reason?: string }).removal_reason ?? ""),
    isReviewed: Boolean((raw as { is_reviewed?: boolean }).is_reviewed),
    displaySubmitterName: Boolean(o.display_submitter_name),
    submitterName:
      typeof o.submitter_name === "string" && o.submitter_name
        ? o.submitter_name
        : null,
    commentForEditor: toStr(o.comment_for_editor),
    editorFeedback: toStr(o.editor_feedback),
    vphcProvenance:
      o.vphc_provenance && typeof o.vphc_provenance === "object"
        && !Array.isArray(o.vphc_provenance)
        ? (o.vphc_provenance as Record<string, unknown>)
        : null,
  };
}

/** GET /markings/ paginated list with the standard catalog filters. */
export async function getMarkingsPage(
  page: number = 1,
  pageSize: number = 10,
  options?: {
    search?: string;
    shapeId?: string | number;
    type?: MarkingTypeValue | "all";
    manuscripts?: "both" | "only" | "none";
    color?: string;
    state?: string;
    town?: string;
    /**
     * Exact post office id. Distinct from `town`, which is a name-contains
     * match server-side and so cannot be used to enumerate one office's
     * markings ("Richmond" also matches "New Richmond"). Issue #104 / C3.
     */
    postOfficeId?: number;
    beginYear?: string;
    endYear?: string;
    height?: string;
    width?: string;
    hasImages?: boolean;
    /** Only markings carrying at least one non-removed cover (issue #133). */
    hasCovers?: boolean;
    institutional?: boolean;
    referenceWorkCode?: string;
    reviewed?: "reviewed" | "unreviewed";
    deferCount?: boolean;
    ordering?: string;
  }
): Promise<GetMarkingsPageResult> {
  const params: Record<string, string> = { page: String(page), page_size: String(pageSize) };
  const opt = options ?? {};
  if (opt.search?.trim()) params.search = opt.search.trim();
  if (opt.shapeId != null && opt.shapeId !== "" && String(opt.shapeId) !== "all") {
    params.shape = String(opt.shapeId);
  }
  if (opt.type && opt.type !== "all") params.type = opt.type;
  if (opt.manuscripts === "only") params.is_manuscript = "true";
  else if (opt.manuscripts === "none") params.is_manuscript = "false";
  if (opt.color != null && opt.color !== "" && opt.color !== "all") params.color = opt.color;
  if (opt.state != null && opt.state !== "" && opt.state !== "all") params.state = opt.state.trim();
  if (opt.town?.trim()) params.town = opt.town.trim();
  if (opt.postOfficeId != null && Number.isFinite(opt.postOfficeId)) {
    params.post_office = String(opt.postOfficeId);
  }
  if (opt.beginYear?.trim()) params.earliest_use_year_min = opt.beginYear.trim();
  if (opt.endYear?.trim()) params.latest_use_year_max = opt.endYear.trim();
  if (opt.height?.trim()) params.height = opt.height.trim();
  if (opt.width?.trim()) params.width = opt.width.trim();
  if (opt.hasImages === true) params.has_images = "true";
  if (opt.hasCovers === true) params.has_covers = "true";
  if (opt.institutional === true) params.institutional = "true";
  if (opt.referenceWorkCode?.trim()) params.reference_work_code = opt.referenceWorkCode.trim();
  if (opt.reviewed === "reviewed") params.reviewed = "true";
  else if (opt.reviewed === "unreviewed") params.reviewed = "false";
  if (opt.deferCount === true) params.include_count = "false";
  if (opt.ordering?.trim()) params.ordering = opt.ordering.trim();

  const res = await apiClient.get<MarkingApiResponse>("/markings/", { params });
  const data = res.data;
  if (!Array.isArray(data.results)) {
    throw new Error("Markings API: invalid response (missing results array)");
  }
  return {
    results: data.results.map(mapApiMarkingToRecord),
    count: data.count,
    next: data.next,
    previous: data.previous,
    count_capped: data.count_capped,
  };
}

/** GET /markings/my-assigned/ for state editors (auth required). */
export async function getAssignedCatalogPage(
  page: number = 1,
  pageSize: number = 10,
  options?: {
    filters?: { state?: string; town?: string; shape?: string; color?: string; search?: string };
  }
): Promise<GetMarkingsPageResult> {
  const params: Record<string, string> = { page: String(page), page_size: String(pageSize) };
  const f = options?.filters;
  if (f?.state && f.state !== "all") params.state = f.state;
  if (f?.town?.trim()) params.town = f.town.trim();
  if (f?.shape && f.shape !== "all") params.shape = f.shape;
  if (f?.color && f.color !== "all") params.color = f.color;
  if (f?.search?.trim()) params.search = f.search.trim();

  const res = await apiClient.get<MarkingApiResponse>("/markings/my-assigned/", {
    params,
    withCredentials: true,
    headers: { Accept: "application/json" },
  });
  const data = res.data;
  if (!Array.isArray(data.results)) {
    throw new Error("Assigned catalog API: invalid response (missing results array)");
  }
  return {
    results: data.results.map(mapApiMarkingToRecord),
    count: data.count ?? null,
    next: data.next ?? null,
    previous: data.previous ?? null,
    count_capped: data.count_capped,
  };
}

/** GET /markings/{id}/ - returns the canonical detail shape. */
export async function getMarkingById(markingId: number): Promise<MarkingRecord | null> {
  try {
    const res = await apiClient.get(`/markings/${markingId}/`);
    return mapApiMarkingToRecord(res.data);
  } catch {
    return null;
  }
}

const HTTP_NOT_FOUND = 404;
const HTTP_GONE = 410;

/**
 * GET /markings/{id}/, telling a record that is not there from a request that failed
 * (Trello T135). `getMarkingById` answers null for both, which is fine for a caller that only
 * needs "have it or not", but the record page caches what it loads: it must drop a copy the
 * server says is gone, and keep one it merely could not refresh.
 *
 * Resolves null when the server answers that there is no such record; throws for anything else
 * that goes wrong.
 */
export async function fetchMarkingById(markingId: number): Promise<MarkingRecord | null> {
  try {
    const res = await apiClient.get(`/markings/${markingId}/`);
    return mapApiMarkingToRecord(res.data);
  } catch (err) {
    const status = httpStatusOf(err);
    if (status === HTTP_NOT_FOUND || status === HTTP_GONE) return null;
    throw err;
  }
}

/** Region string used to route submissions to a Collection (abbrev preferred). */
export function routingStateFromMarkingRecord(record: MarkingRecord | null): string {
  if (!record) return "";
  return (
    (record.stateAbbrev ?? "").trim() ||
    (record.state ?? "").trim() ||
    (record.regionName ?? "").trim()
  );
}

/**
 * Resolve collection routing state for a marking (for cover draft POST).
 * Falls back to GET /post-offices/{id}/ when marking detail omits region fields.
 */
export async function resolveMarkingRoutingState(markingId: number): Promise<string> {
  const record = await getMarkingById(markingId);
  let route = routingStateFromMarkingRecord(record);
  if (route) return route;

  const raw = await getMarkingByIdRaw(markingId);
  if (!raw) return "";

  route =
    toStr(raw.state_abbrev) ||
    toStr((raw as { stateAbbrev?: string }).stateAbbrev) ||
    toStr(raw.state) ||
    toStr(raw.region_name) ||
    toStr((raw as { regionName?: string }).regionName);
  if (route.trim()) return route.trim();

  const postOfficeId = record?.postOfficeId ?? toIdOrNull(raw.post_office);
  if (postOfficeId == null) return "";

  try {
    const res = await apiClient.get(`/post-offices/${postOfficeId}/`);
    const po = res.data as Record<string, unknown>;
    route =
      toStr(po.region_abbrev) ||
      toStr((po as { regionAbbrev?: string }).regionAbbrev) ||
      toStr(po.region_name) ||
      toStr((po as { regionName?: string }).regionName);
    return route.trim();
  } catch {
    return "";
  }
}

/** Raw detail payload (snake_case) for callers that need server fields directly. */
export async function getMarkingByIdRaw(markingId: number): Promise<Record<string, unknown> | null> {
  try {
    const res = await apiClient.get(`/markings/${markingId}/`);
    return (res.data ?? null) as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

/**
 * PATCH /api/v2/images/{image_id}/ -- update display_order on a single image.
 * Returns the updated MarkingImage on success, or null on failure.
 *
 * Used by the editor reorder controls on the Record Detail page. The
 * server's ImageViewSet is a plain ModelViewSet so PATCHing display_order
 * is the canonical lever for "which image is the Catalog Search thumbnail"
 * (display_order=0) and "what order do thumbnails appear in the Associated
 * Thumbnails strip".
 */
export async function updateImageDisplayOrder(
  imageId: number,
  displayOrder: number,
): Promise<MarkingImage | null> {
  try {
    const res = await apiClient.patch(
      `/images/${imageId}/`,
      { display_order: displayOrder },
      {
        withCredentials: true,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
      },
    );
    return mapImage(res.data);
  } catch {
    return null;
  }
}

/**
 * Reassign display_order across an ordered list of image IDs in one round
 * of parallel PATCHes (index 0 -> display_order=0, index 1 -> 1, etc.).
 * Returns true when every PATCH succeeded so callers know whether to
 * refetch the marking or surface an error to the user.
 */
export async function reorderImages(
  imageIdsInOrder: number[],
): Promise<boolean> {
  if (imageIdsInOrder.length === 0) return true;
  const results = await Promise.all(
    imageIdsInOrder.map((id, idx) => updateImageDisplayOrder(id, idx)),
  );
  return results.every((row) => row !== null);
}

export async function getMarkingChangelog(markingId: number): Promise<MarkingChangelogResponse | null> {
  try {
    const res = await apiClient.get<MarkingChangelogResponse>(
      `/markings/${markingId}/changelog/`,
      {
        withCredentials: true,
        headers: { Accept: "application/json" },
      }
    );
    return res.data;
  } catch {
    return null;
  }
}

/** The Cover's own Record History (same event shape as a Marking's). */
export async function getCoverChangelog(coverId: number): Promise<MarkingChangelogResponse | null> {
  try {
    const res = await apiClient.get<MarkingChangelogResponse>(
      `/covers/${coverId}/changelog/`,
      {
        withCredentials: true,
        headers: { Accept: "application/json" },
      }
    );
    return res.data;
  } catch {
    return null;
  }
}

/** One current-vs-version field row of a restore preview (Trello T74). */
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

export type RestorePreviewResult = { ok: true; preview: RestorePreview } | { ok: false; message: string };

export type RestoreVersionResult =
  | { ok: true; detail: string; newVersionNo: number; limitations: string[] }
  | { ok: false; message: string };

function restoreErrorMessage(err: unknown, fallback: string): string {
  const detail = (err as { response?: { data?: { detail?: unknown } } }).response?.data?.detail;
  return typeof detail === "string" && detail ? detail : fallback;
}

async function getRestorePreview(path: string, versionNo: number): Promise<RestorePreviewResult> {
  try {
    const res = await apiClient.get<RestorePreview>(path, {
      params: { version_no: versionNo },
      withCredentials: true,
      headers: { Accept: "application/json" },
    });
    return { ok: true, preview: res.data };
  } catch (err: unknown) {
    return { ok: false, message: restoreErrorMessage(err, "Could not load what this restore would change.") };
  }
}

async function postRestoreVersion(path: string, versionNo: number): Promise<RestoreVersionResult> {
  await ensureCsrfToken();
  try {
    const res = await apiClient.post<{ detail?: string; new_version_no?: number; limitations?: string[] }>(
      path,
      { version_no: versionNo },
      {
        withCredentials: true,
        headers: { "Content-Type": "application/json", Accept: "application/json" },
      },
    );
    return {
      ok: true,
      detail: res.data?.detail ?? "",
      newVersionNo: Number(res.data?.new_version_no ?? 0),
      limitations: Array.isArray(res.data?.limitations) ? res.data.limitations : [],
    };
  } catch (err: unknown) {
    return { ok: false, message: restoreErrorMessage(err, "Could not restore this version.") };
  }
}

/** GET /api/v2/markings/{id}/restore-preview/ -- what restoring a version would change (Trello T74). */
export function getMarkingRestorePreview(markingId: number, versionNo: number): Promise<RestorePreviewResult> {
  return getRestorePreview(`/markings/${markingId}/restore-preview/`, versionNo);
}

/** GET /api/v2/covers/{id}/restore-preview/ -- the Cover counterpart. */
export function getCoverRestorePreview(coverId: number, versionNo: number): Promise<RestorePreviewResult> {
  return getRestorePreview(`/covers/${coverId}/restore-preview/`, versionNo);
}

/** POST /api/v2/markings/{id}/restore-version/ -- restore the marking to that version. */
export function restoreMarkingVersion(markingId: number, versionNo: number): Promise<RestoreVersionResult> {
  return postRestoreVersion(`/markings/${markingId}/restore-version/`, versionNo);
}

/** POST /api/v2/covers/{id}/restore-version/ -- restore the cover to that version. */
export function restoreCoverVersion(coverId: number, versionNo: number): Promise<RestoreVersionResult> {
  return postRestoreVersion(`/covers/${coverId}/restore-version/`, versionNo);
}

/**
 * A single DateSeen row attached to an associated cover. The backing API row
 * is polymorphic (subject_type COVER|MARKING + subject_id); inside an
 * AssociatedCover the only rows the caller sees are the COVER-scoped ones,
 * so the discriminator is implicit and we expose just the observation fields.
 */
export interface AssociatedDateSeen {
  id: number;
  date: string | null;
  granularity: DateSeenGranularity;
  dateYear: number | null;
  dateMonth: number | null;
  dateDay: number | null;
}

/** Cover attributes shown inside an Associated Cover row. */
export interface AssociatedCoverDetails {
  id: number;
  code: string | null;
  /**
   * FK id of the Color row (or null when no color is set). Carried alongside
   * colorName so the cover edit dialog can prefill the colour <Select>
   * (which is keyed by id) without a second round-trip.
   */
  colorId: number | null;
  colorName: string;
  type: string | null;
  width: string | null;
  height: string | null;
  hasAdhesive: boolean | null;
  isInstitutional: boolean | null;
  displaySubmitterName: boolean;
  canChangeSubmitterName: boolean;
  /** Free-text description / notes; prefilled into the cover edit form. */
  description: string;
  datesSeen: AssociatedDateSeen[];
}

/** One CoverMarking row (a marking-on-cover association). */
export type CoverMarkingReviewStatus = "pending" | "approved" | "rejected" | "needs_revision";

export interface AssociatedCover {
  id: number;
  /** Editor moderation for this cover<->marking link (defaults to approved for legacy rows). */
  reviewStatus: CoverMarkingReviewStatus;
  reviewNotes: string | null;
  reviewedAt: string | null;
  reviewerUsername: string;
  isBackstamp: boolean;
  placement: string | null;
  /** Optional contributor note stored on the CoverMarking row for reviewers. */
  contributorComment?: string | null;
  coverDetails: AssociatedCoverDetails | null;
  /**
   * When set, this row is a saved Submission draft (not yet a CoverMarking).
   * Thumbnail opens the cover editor with `?edit={id}`.
   */
  submissionDraftId?: number;
  /** Submission.status for draft rows (`draft`, `needs_revision`, ...). */
  submissionStatus?: string;
  /** Human-readable title for draft rows (from submitted_data). */
  displayLabel?: string;
  /**
   * Optional client enrichment: URL of the cover's default image
   * (`display_order` 0, else first image). Set by
   * `enrichAssociatedCoversWithDefaultImages` on the record detail page.
   */
  defaultImageUrl?: string | null;
}

interface CoverMarkingApiResponse {
  count?: number;
  next?: string | null;
  previous?: string | null;
  results: unknown[];
}

function mapAssociatedDateSeen(raw: unknown): AssociatedDateSeen | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = toIdOrNull(o.id);
  const date = typeof o.date === "string" && o.date.trim() ? o.date : null;
  const dateYear = toNumOrNull(o.date_year ?? o.dateYear);
  const dateMonth = toNumOrNull(o.date_month ?? o.dateMonth);
  const dateDay = toNumOrNull(o.date_day ?? o.dateDay);
  if (id == null || (!date && dateYear == null && dateMonth == null && dateDay == null)) return null;
  const gRaw = String(o.granularity ?? "").toUpperCase();
  const granularity: AssociatedDateSeen["granularity"] =
    gRaw === "MONTH"
      ? "MONTH"
      : gRaw === "YEAR"
        ? "YEAR"
        : gRaw === "MONTH_ONLY"
          ? "MONTH_ONLY"
          : gRaw === "DAY_ONLY"
            ? "DAY_ONLY"
            : gRaw === "YEAR_DAY"
              ? "YEAR_DAY"
              : gRaw === "MONTH_DAY"
                ? "MONTH_DAY"
                : "DAY";
  return { id, date, granularity, dateYear, dateMonth, dateDay };
}

function mapAssociatedCoverDetails(raw: unknown): AssociatedCoverDetails | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = toIdOrNull(o.id);
  if (id == null) return null;
  // Backend serializer exposes the nested array under `dates_seen` (it used
  // to be `cover_dates` before the polymorphic refactor). Caller code only
  // sees COVER-scoped rows here because CoverSerializer.get_dates_seen
  // filters by subject_type=COVER for this cover's pk.
  const datesRaw = Array.isArray(o.dates_seen) ? o.dates_seen : [];
  const datesSeen = datesRaw
    .map(mapAssociatedDateSeen)
    .filter((x): x is AssociatedDateSeen => x !== null);
  return {
    id,
    code: typeof o.code === "string" && o.code ? o.code : null,
    colorId: toIdOrNull(o.color),
    colorName: toStr(o.color_name),
    type: typeof o.type === "string" && o.type ? o.type : null,
    width: decimalToString(o.width),
    height: decimalToString(o.height),
    hasAdhesive: o.has_adhesive == null ? null : Boolean(o.has_adhesive),
    isInstitutional: o.is_institutional == null ? null : Boolean(o.is_institutional),
    displaySubmitterName: Boolean(o.display_submitter_name),
    canChangeSubmitterName: o.can_change_submitter_name === true,
    description: typeof o.description === "string" ? o.description : "",
    datesSeen,
  };
}

function normalizeCoverMarkingReviewStatus(raw: unknown): CoverMarkingReviewStatus {
  const s = String(raw ?? "").toLowerCase();
  if (s === "pending" || s === "approved" || s === "rejected" || s === "needs_revision") return s;
  return "approved";
}

function mapAssociatedCover(raw: unknown): AssociatedCover | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = toIdOrNull(o.id);
  if (id == null) return null;
  return {
    id,
    reviewStatus: normalizeCoverMarkingReviewStatus(o.review_status),
    reviewNotes: typeof o.review_notes === "string" ? o.review_notes : null,
    reviewedAt: typeof o.reviewed_at === "string" ? o.reviewed_at : null,
    reviewerUsername:
      typeof o.reviewer_username === "string"
        ? o.reviewer_username
        : typeof (o as { reviewerUsername?: string }).reviewerUsername === "string"
          ? (o as { reviewerUsername?: string }).reviewerUsername!
          : "",
    isBackstamp: Boolean(o.is_backstamp),
    placement:
      typeof o.placement === "string" && o.placement ? o.placement : null,
    contributorComment:
      typeof o.contributor_comment === "string"
        ? o.contributor_comment
        : typeof (o as { contributorComment?: string }).contributorComment === "string"
          ? (o as { contributorComment?: string }).contributorComment!
          : null,
    coverDetails: mapAssociatedCoverDetails(o.cover_details),
  };
}

/**
 * GET /cover-markings/?marking={id} - covers associated with a marking.
 * Returns [] on error or empty.
 *
 * Example response item shape (snake_case in, camelCase out):
 *   {
 *     "id": 7,
 *     "is_backstamp": false,
 *     "placement": null,
 *     "cover_details": {
 *       "id": 12,
 *       "code": "C-1234",
 *       "color_name": "Black",
 *       "type": "FC",
 *       "width": "20.00",
 *       "height": "10.50",
 *       "has_adhesive": false,
 *       "is_institutional": null,
 *       "dates_seen": [
 *         { "id": 99, "date": "1851-04-12", "granularity": "DAY" }
 *       ]
 *     }
 *   }
 */
export type MarkingCoversResult = {
  covers: AssociatedCover[];
  error: string | null;
};

export async function getMarkingCovers(markingId: number): Promise<MarkingCoversResult> {
  try {
    // Every page, not the first ten (issues.md 174): the API's default page
    // size is 10 and its maximum 100, so ask for the maximum and follow
    // `next` until the list is complete, the way getColors() does.
    const results: unknown[] = [];
    let nextUrl: string | null = "/cover-markings/";
    let params: Record<string, string> | undefined = {
      marking: String(markingId),
      page_size: "100",
    };
    let safetyCounter = 0;
    while (nextUrl && safetyCounter < 50) {
      const res: { data?: CoverMarkingApiResponse } = await apiClient.get<CoverMarkingApiResponse>(
        nextUrl,
        params ? { params } : undefined,
      );
      if (Array.isArray(res.data?.results)) results.push(...res.data.results);
      const next: unknown = res.data?.next;
      nextUrl = typeof next === "string" && next.trim() !== "" ? next : null;
      params = undefined; // `next` already carries the query string
      safetyCounter += 1;
    }
    const covers = results
      .map(mapAssociatedCover)
      .filter((x): x is AssociatedCover => x !== null);
    return { covers, error: null };
  } catch (err: unknown) {
    const ax = err as { response?: { data?: { detail?: unknown } } };
    const detail = ax.response?.data?.detail;
    // Only words the server wrote for a person: anything else (an object, a
    // list of objects) keeps the fixed text rather than showing raw JSON.
    let message = "Could not load associated covers.";
    if (typeof detail === "string") {
      message = detail;
    } else if (Array.isArray(detail) && detail.every((part) => typeof part === "string")) {
      message = detail.join(" ");
    }
    return { covers: [], error: message };
  }
}

/** Cover<->marking link row from GET /cover-markings/?cover={id}. */
export interface CoverMarkingLink {
  id: number;
  coverId: number;
  markingId: number;
  isBackstamp: boolean;
  reviewStatus: CoverMarkingReviewStatus;
  reviewNotes: string | null;
}

function mapCoverMarkingLink(raw: unknown): CoverMarkingLink | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = toIdOrNull(o.id);
  const coverId = toIdOrNull(o.cover);
  const markingId = toIdOrNull(o.marking);
  if (id == null || coverId == null || markingId == null) return null;
  return {
    id,
    coverId,
    markingId,
    isBackstamp: Boolean(o.is_backstamp),
    reviewStatus: normalizeCoverMarkingReviewStatus(o.review_status),
    reviewNotes: typeof o.review_notes === "string" ? o.review_notes : null,
  };
}

export type CoverMarkingsByCoverResult = {
  links: CoverMarkingLink[];
  error: string | null;
};

/** GET /cover-markings/?cover={id} -- markings linked to a cover. */
export async function getCoverMarkingsByCover(
  coverId: number,
): Promise<CoverMarkingsByCoverResult> {
  try {
    const results: unknown[] = [];
    let nextUrl: string | null = "/cover-markings/";
    let params: Record<string, string> | undefined = {
      cover: String(coverId),
      page_size: "100",
    };
    let pages = 0;
    while (nextUrl && pages < 50) {
      const res: { data?: CoverMarkingApiResponse } = await apiClient.get<CoverMarkingApiResponse>(
        nextUrl,
        params ? { params } : undefined,
      );
      if (Array.isArray(res.data?.results)) results.push(...res.data.results);
      const next: unknown = res.data?.next;
      nextUrl = typeof next === "string" && next.trim() ? next : null;
      params = undefined;
      pages += 1;
    }
    if (nextUrl) return { links: [], error: "Too many associated Marking pages to load." };
    const links = results
      .map(mapCoverMarkingLink)
      .filter((x): x is CoverMarkingLink => x !== null);
    return { links, error: null };
  } catch (err: unknown) {
    const ax = err as { response?: { data?: { detail?: unknown } } };
    const detail = ax.response?.data?.detail;
    // Only words the server wrote for a person: anything else (an object, a
    // list of objects) keeps the fixed text rather than showing raw JSON.
    let message = "Could not load associated markings.";
    if (typeof detail === "string") {
      message = detail;
    } else if (Array.isArray(detail) && detail.every((part) => typeof part === "string")) {
      message = detail.join(" ");
    }
    return { links: [], error: message };
  }
}

export type AssociatedMarkingOnCover = {
  link: CoverMarkingLink;
  marking: MarkingRecord;
  defaultImageUrl: string | null;
};

/** Load marking rows (and default thumbnails) for each cover-marking link. */
export async function loadAssociatedMarkingsForCover(
  links: CoverMarkingLink[],
): Promise<AssociatedMarkingOnCover[]> {
  if (links.length === 0) return [];
  const markingIds = [...new Set(links.map((l) => l.markingId))];
  const markings = await Promise.all(markingIds.map((id) => getMarkingById(id)));
  const byId = new Map<number, MarkingRecord>();
  for (const m of markings) {
    if (m) byId.set(m.id, m);
  }
  const rows: AssociatedMarkingOnCover[] = [];
  for (const link of links) {
    const marking = byId.get(link.markingId);
    if (!marking) continue;
    let defaultImageUrl: string | null = null;
    const sorted = [...marking.images].sort((a, b) => a.displayOrder - b.displayOrder);
    const def = sorted.find((img) => img.displayOrder === 0) ?? sorted[0];
    if (def?.imageUrl) defaultImageUrl = normalizeImageUrl(def.imageUrl);
    rows.push({ link, marking, defaultImageUrl });
  }
  return rows;
}

function resolveCoverSubmissionThumbnail(
  submittedData: SubmittedData,
  contrib?: Submission,
): string | null {
  const direct = normalizeImageUrl(contrib?.imageUrl);
  if (direct) return direct;

  for (const meta of submissionImageMetasFromSubmittedData(submittedData)) {
    const url = submissionMetaImageUrl(meta);
    if (url) return normalizeImageUrl(url) ?? url;
  }
  return null;
}

function datesSeenFromCoverSubmission(sd: SubmittedData): AssociatedDateSeen[] {
  const input = partialDateInputFromSubmittedData(sd);
  const parsed = validatePartialDate(input);
  if (!parsed.ok || parsed.value.unknown || parsed.value.granularity == null) return [];
  return [{
    id: 0,
    date: parsed.value.legacyDate,
    granularity: parsed.value.granularity,
    dateYear: parsed.value.year,
    dateMonth: parsed.value.month,
    dateDay: parsed.value.day,
  }];
}

function mapCoverSubmissionToAssociatedCover(
  contrib: Submission,
  markingId: number,
): AssociatedCover | null {
  const id = toIdOrNull(contrib.id);
  if (id == null) return null;
  const sd = contrib.submittedData;
  if (!isCoverSubmissionData(sd)) return null;
  if (parentMarkingIdFromSubmission(sd) !== markingId) return null;

  const status = String(contrib.status ?? "draft").trim().toLowerCase();
  if (status !== "draft") return null;
  const sdMaterialized =
    sd.materialized_cover_marking_id;
  if (sdMaterialized != null && String(sdMaterialized).trim() !== "") return null;

  // Only "draft" rows reach this point (guarded above), so a draft cover is
  // always surfaced as "pending" review.
  const reviewStatus: CoverMarkingReviewStatus = "pending";

  const widthRaw = sd.width_mm;
  const heightRaw = sd.height_mm;
  const typeRaw = sd.type;
  const type =
    typeof typeRaw === "string" && typeRaw.trim() ? typeRaw.trim() : null;

  return {
    id: -id,
    submissionDraftId: id,
    submissionStatus: status,
    displayLabel: coverSubmissionDisplayLabel(contrib, sd, id),
    reviewStatus,
    reviewNotes: contrib.reviewNotes,
    reviewedAt: null,
    reviewerUsername: "",
    isBackstamp: Boolean(sd.is_backstamp),
    placement:
      typeof sd.placement === "string" && sd.placement.trim()
        ? sd.placement.trim()
        : null,
    coverDetails: {
      id: -id,
      code: null,
      colorId: null,
      colorName: typeof sd.color === "string" ? sd.color : "",
      type,
      width: widthRaw != null && String(widthRaw).trim() ? String(widthRaw) : null,
      height: heightRaw != null && String(heightRaw).trim() ? String(heightRaw) : null,
      hasAdhesive:
        typeof sd.has_adhesive === "boolean" ? sd.has_adhesive : null,
      isInstitutional:
        typeof sd.is_institutional === "boolean" ? sd.is_institutional : null,
      displaySubmitterName: Boolean(sd.display_submitter_name),
      canChangeSubmitterName: false,
      description: typeof sd.description === "string" ? sd.description : "",
      datesSeen: datesSeenFromCoverSubmission(sd),
    },
    defaultImageUrl: resolveCoverSubmissionThumbnail(sd, contrib),
  };
}

/**
 * The signed-in user's own cover drafts for a marking (not yet CoverMarking
 * rows). The submissions list is owner-scoped by the API, so nobody else's
 * drafts can come back. Trello T92: asks for draft rows only, at the largest
 * page the API allows (100), instead of the unfiltered default page of 10 that
 * used to hide a draft behind ten newer submissions. Anything past the page
 * is unreachable here, which is acceptable: a contributor with more than a
 * hundred open drafts has the Dashboard.
 */
export const COVER_DRAFTS_PAGE_SIZE = 100;

export async function getCoverSubmissionDraftsForMarking(
  markingId: number,
): Promise<AssociatedCover[]> {
  try {
    const { items } = await listSubmissions({
      status: "draft",
      pageSize: COVER_DRAFTS_PAGE_SIZE,
      ordering: "-created_at",
    });
    return items
      .map((row) =>
        mapCoverSubmissionToAssociatedCover(row, markingId),
      )
      .filter((x): x is AssociatedCover => x !== null);
  } catch {
    return [];
  }
}

/** Approved cover-marking rows for a marking (record-detail Associated Covers). */
export async function loadAssociatedCoversForMarking(
  markingId: number,
): Promise<MarkingCoversResult> {
  const { covers, error } = await getMarkingCovers(markingId);
  // Only editor-approved cover-marking links appear on the record's Associated
  // Covers panel (and its count). Covers still pending review (or rejected /
  // returned-for-revision) are hidden, mirroring how an unapproved marking
  // submission does not appear on the record. Pending and returned cover
  // submissions are reached from Dashboard / My Submissions. The signed-in
  // user's own unsubmitted cover DRAFTS are the one exception (Trello T92):
  // the record page fetches them separately with
  // getCoverSubmissionDraftsForMarking and lists them outside the count.
  const approved = covers.filter((c) => c.reviewStatus === "approved");
  // Earliest observed date first, undated last (issues.md 174). The API
  // orders by link id, which is the order editors happened to attach them.
  const enriched = await enrichAssociatedCoversWithDefaultImages(sortCoversEarliestFirst(approved));
  return { covers: enriched, error };
}

/** Parallel fetch of default thumbnail URLs for associated covers (cover image API). */
export async function enrichAssociatedCoversWithDefaultImages(
  covers: AssociatedCover[],
): Promise<AssociatedCover[]> {
  if (covers.length === 0) return [];
  return Promise.all(
    covers.map(async (c) => {
      if (c.submissionDraftId != null) {
        if (c.defaultImageUrl) {
          return { ...c, defaultImageUrl: normalizeImageUrl(c.defaultImageUrl) ?? c.defaultImageUrl };
        }
        return { ...c, defaultImageUrl: null };
      }
      try {
        const cid = c.coverDetails?.id;
        if (cid == null || cid < 0) return { ...c, defaultImageUrl: null };
        const imgs = await getImagesForSubject({
          subjectType: "COVER",
          subjectId: cid,
        });
        const sorted = [...imgs].sort((a, b) => a.displayOrder - b.displayOrder);
        const def = sorted.find((img) => img.displayOrder === 0) ?? sorted[0];
        return {
          ...c,
          defaultImageUrl: def?.imageUrl ? normalizeImageUrl(def.imageUrl) : null,
        };
      } catch {
        return { ...c, defaultImageUrl: null };
      }
    }),
  );
}

/** Editor moderation: POST /cover-markings/{id}/approve|reject|request-revision/ */
export type CoverMarkingReviewActionApi = "approve" | "reject" | "request-revision";

export async function postCoverMarkingReview(
  coverMarkingId: number,
  action: CoverMarkingReviewActionApi,
  reviewNotes?: string,
): Promise<{ ok: true } | { ok: false; message: string; uncertain: boolean }> {
  await ensureCsrfToken();
  try {
    await apiClient.post(`/cover-markings/${coverMarkingId}/${action}/`, {
      review_notes: reviewNotes ?? "",
    });
    return { ok: true };
  } catch (err: unknown) {
    const ax = err as { response?: { data?: { detail?: string } } };
    const d = ax.response?.data?.detail;
    // Without a sentence from the server, the shared client's own says more
    // than a general one (no connection, too large, the support reference).
    const message = typeof d === "string" ? d : err instanceof Error && err.message ? err.message : requestMessage();
    // No answer is not a refusal: the decision may have been saved, and the
    // caller must not word it as "try again".
    return { ok: false, message, uncertain: isUncertainWrite(err) };
  }
}

/** Contributor: POST /cover-markings/{id}/resubmit/ after addressing revision notes. */
export async function postCoverMarkingResubmit(coverMarkingId: number): Promise<void> {
  await ensureCsrfToken();
  await apiClient.post(`/cover-markings/${coverMarkingId}/resubmit/`);
}

/**
 * Editor: POST /markings/{id}/remove/ - soft-remove the marking into the
 * recycle bin (reversible). Optional reason is recorded in the changelog.
 * Backend gates on the responsible editor/superuser.
 */
export async function removeMarking(
  markingId: number,
  reason?: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  await ensureCsrfToken();
  try {
    await apiClient.post(`/markings/${markingId}/remove/`, { reason: reason ?? "" });
    return { ok: true };
  } catch (err: unknown) {
    const ax = err as { response?: { data?: { detail?: string } } };
    const d = ax.response?.data?.detail;
    return { ok: false, message: typeof d === "string" ? d : "Could not remove marking." };
  }
}

/** Editor: POST /markings/{id}/restore/ - restore a removed marking from the recycle bin. */
export async function restoreMarking(
  markingId: number,
): Promise<{ ok: true } | { ok: false; message: string }> {
  await ensureCsrfToken();
  try {
    await apiClient.post(`/markings/${markingId}/restore/`, {});
    return { ok: true };
  } catch (err: unknown) {
    const ax = err as { response?: { data?: { detail?: string } } };
    const d = ax.response?.data?.detail;
    return { ok: false, message: typeof d === "string" ? d : "Could not restore marking." };
  }
}

/**
 * Editor: GET /markings/recycle-bin/ - removed markings, region-scoped server
 * side. Same return shape as getMarkingsPage; uses MarkingListSerializer +
 * pagination, so isRemoved/canRemove default to false on these rows.
 */
export async function getRecycleBinMarkings(
  page: number = 1,
  pageSize: number = 10,
): Promise<GetMarkingsPageResult> {
  const params: Record<string, string> = { page: String(page), page_size: String(pageSize) };
  const res = await apiClient.get<MarkingApiResponse>("/markings/recycle-bin/", { params });
  const data = res.data;
  if (!Array.isArray(data.results)) {
    throw new Error("Recycle bin API: invalid response (missing results array)");
  }
  return {
    results: data.results.map(mapApiMarkingToRecord),
    count: data.count,
    next: data.next,
    previous: data.previous,
    count_capped: data.count_capped,
  };
}

/** Returns the exact visible Marking count without loading catalog rows. */
export async function getMarkingCount(): Promise<number> {
  const res = await apiClient.get<{ count: number }>("/markings/count/");
  return typeof res.data.count === "number" ? res.data.count : 0;
}

/** GET /markings-range/ - earliest/latest dates_seen year across catalog. */
export async function getMarkingYearRange(): Promise<MarkingYearRange> {
  const res = await apiClient.get<Record<string, number | null | undefined>>(
    "/markings-range/"
  );
  const data = res.data ?? {};
  const earliest = data.earliest_year ?? data.earliestYear;
  const latest = data.latest_year ?? data.latestYear;
  return {
    earliestYear: typeof earliest === "number" ? earliest : null,
    latestYear: typeof latest === "number" ? latest : null,
  };
}
