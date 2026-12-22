import {
  isCoverSubmittedData,
  readSubmittedData,
  SubmissionFormData,
  type SubmittedData,
  type SubmissionRequest,
} from "@/lib/submission";
/**
 * Submissions (v2 Submission moderation tickets): list, read, submit, and
 * editor decisions (approve / reject / request-revision).
 *
 * Single source for the submission transport that used to be copy-pasted as
 * raw fetch() across SubmissionDetail, CoverSubmissionDetail, Dashboard,
 * Contribute, and CoverEdit. Each of those sites manually
 * re-read VITE_API_URL, read the CSRF cookie, hand-built headers, parsed res.ok,
 * and re-implemented camelCase/snake_case normalization. All of that lives here
 * now and goes through the configured apiClient.
 *
 * The backend renders responses with CamelCaseJSONRenderer, so reads use
 * camelCase first and fall back to snake_case. ensureCsrfToken() runs before
 * every unsafe verb so a freshly-landed user does not 403 on the first write.
 */
import apiClient, { ensureCsrfToken } from "@/lib/api";
import { getApiErrorMessage } from "@/lib/apiHelpers";
import { DEFAULT_DASHBOARD_SORT, editorOrderingParam } from "@/lib/dashboardParams";
import { requestMessage } from "@/lib/requestMessage";
import { isUncertainWrite } from "@/lib/uncertainWrite";
import type { AuthUser } from "@/lib/auth";
import { countyIntentFromApi, type CountyIntent } from "@/lib/submissionDisplay";
import {
  sourceMarkingImageFromSubmission,
  type SourceMarkingImage,
} from "@/lib/coverFromImageHandoff";

const SUBMISSION_UPLOAD_TIMEOUT_MS = 300000;

/**
 * One submission row off the wire. Tolerates camelCase (renderer) and
 * snake_case, plus the optional display fields the editor lists read.
 */
export interface SubmissionApiItem {
  id: number;
  collection?: number | null;
  status?: string;
  contributor?: number | null;
  contributorId?: number | null;
  contributor_username?: string;
  contributorUsername?: string;
  review_notes?: string | null;
  reviewNotes?: string | null;
  created_at?: string;
  createdAt?: string;
  submitted_data?: unknown;
  submittedData?: unknown;
  display_name?: string;
  displayName?: string;
  updatedAt?: string;
  townDisplay?: string;
  stateDisplay?: string;
  typeDisplay?: string;
  shapeDisplay?: string;
  colorDisplay?: string;
  sizeDisplay?: string;
  imageUrl?: string;
  description?: string;
  isArchived?: boolean;
  archivedAt?: string;
  archivedByUsername?: string;
  archiveReason?: string;
  marking_id?: number | null;
  markingId?: number | null;
  cover_id?: number | null;
  coverId?: number | null;
  batch_id?: number | null;
  batchId?: number | null;
  batch_item_count?: number | null;
  batchItemCount?: number | null;
  batch_links?: unknown;
  batchLinks?: unknown;
  // SubmissionDetailSerializer exposes the approved marking link as plain
  // "marking" (the FK pk), distinct from the list serializer's "marking_id".
  marking?: number | null;
  // SubmissionDetailSerializer resolves a "Create cover from this image"
  // submission's carried-over marking image (Trello T37); list rows omit it.
  source_marking_image?: unknown;
  sourceMarkingImage?: unknown;
  // SubmissionDetailSerializer: a pending edit's target as it stands now,
  // in the submit keys (Trello T39); null otherwise and on list rows.
  edit_baseline?: unknown;
  editBaseline?: unknown;
  county_intent?: unknown;
  [k: string]: unknown;
}

/** DRF paginated envelope for GET /submissions/ (count/results survive camelCasing). */
export interface SubmissionListResponse {
  count?: number;
  next?: string | null;
  previous?: string | null;
  results?: SubmissionApiItem[];
}

export interface SubmissionBatchCoverSummary {
  kind: "submission" | "cover";
  id: number;
  status: string;
  collectionId: number | null;
  type: string;
  label: string;
  dateLabel: string;
  isEdit: boolean;
  targetCoverId: number | null;
  thumbnailUrl: string | null;
  canReview: boolean;
}

export interface SubmissionBatchMarkingSummary {
  kind: "submission" | "marking";
  id: number;
  status: string;
  collectionId: number | null;
  type: string;
  town: string;
  state: string;
  inscriptionTxt: string;
  label: string;
  isEdit: boolean;
  targetMarkingId: number | null;
  thumbnailUrl: string | null;
  canReview: boolean;
}

export interface SubmissionBatchLink {
  id: number;
  batchId: number | null;
  coverSubmissionId: number | null;
  coverId: number | null;
  markingSubmissionId: number | null;
  markingId: number | null;
  isBackstamp: boolean;
  placement: string;
  coverMarkingId: number | null;
  coverSummary: SubmissionBatchCoverSummary | null;
  markingSummary: SubmissionBatchMarkingSummary | null;
}

/**
 * Normalized submission for the SPA. Replaces the inline Submission /
 * SubmissionRecord / SubmittedData interfaces that used to live in the page
 * components. `submittedData` is read once at this API boundary into the shared
 * Submission type. Display helpers receive that type.
 */
export interface Submission {
  id: number;
  batchId: number | null;
  batchItemCount: number | null;
  batchLinks: SubmissionBatchLink[];
  collectionId: number | null;
  contributorId: number | null;
  status: string;
  contributorUsername: string;
  reviewNotes: string | null;
  createdAt: string;
  submittedData: SubmittedData;
  unsupportedSubmissionFields?: string[];
  displayName?: string;
  updatedAt?: string;
  townDisplay?: string;
  stateDisplay?: string;
  typeDisplay?: string;
  shapeDisplay?: string;
  colorDisplay?: string;
  sizeDisplay?: string;
  imageUrl?: string;
  description?: string;
  isArchived?: boolean;
  archivedAt?: string;
  archivedByUsername?: string;
  archiveReason?: string;
  markingId: number | null;
  coverId: number | null;
  /**
   * The marking image a "Create cover from this image" submission carries,
   * resolved by the detail endpoint; null when there is none, when it has
   * since moved off the marking, or on list rows (Trello T37).
   */
  sourceMarkingImage: SourceMarkingImage | null;
  /**
   * The edit's target as it stands now, in the same keys as submittedData, for
   * the review page's current-vs-proposed table. Null unless a reviewer is
   * viewing an edit that awaits a decision (Trello T39).
   */
  editBaseline: SubmittedData | null;
  /** The server's verdict on the submission's county, or null (Trello T70). */
  countyIntent: CountyIntent | null;
}

export interface CatalogCodeSuggestion {
  catalogCode: string;
  prefix: string;
  referenceCode: string;
  regionAbbrev: string;
  subjectType: "MARKING" | "COVER";
}

function toNumberOrNull(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function listImageUrl(item: SubmissionApiItem): string {
  const image = item.mainImage ?? item.main_image;
  if (typeof image === "string") return image;
  if (image && typeof image === "object") {
    const row = image as { imageUrl?: unknown; image_url?: unknown };
    const url = row.imageUrl ?? row.image_url;
    if (typeof url === "string") return url;
  }
  return String(item.imageUrl ?? item.image_url ?? "");
}

/** First value that is neither null nor undefined, else null. */
function firstDefined(...vals: unknown[]): unknown {
  for (const v of vals) {
    if (v !== undefined && v !== null) return v;
  }
  return null;
}

function mapBatchCoverSummary(raw: unknown): SubmissionBatchCoverSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = toNumberOrNull(o.id);
  if (id == null) return null;
  return {
    kind: String(o.kind || "").toLowerCase() === "submission" ? "submission" : "cover",
    id,
    status: String(o.status ?? ""),
    collectionId: toNumberOrNull(firstDefined(o.collectionId, o.collection_id)),
    type: String(o.type ?? ""),
    label: String(o.label ?? ""),
    dateLabel: String(firstDefined(o.dateLabel, o.date_label) ?? ""),
    isEdit: Boolean(firstDefined(o.isEdit, o.is_edit)),
    targetCoverId: toNumberOrNull(firstDefined(o.targetCoverId, o.target_cover_id)),
    thumbnailUrl: (firstDefined(o.thumbnailUrl, o.thumbnail_url) as string | null) ?? null,
    canReview: Boolean(firstDefined(o.canReview, o.can_review)),
  };
}

function mapBatchMarkingSummary(raw: unknown): SubmissionBatchMarkingSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = toNumberOrNull(o.id);
  if (id == null) return null;
  return {
    kind: String(o.kind || "").toLowerCase() === "submission" ? "submission" : "marking",
    id,
    status: String(o.status ?? ""),
    collectionId: toNumberOrNull(firstDefined(o.collectionId, o.collection_id)),
    type: String(o.type ?? ""),
    town: String(o.town ?? ""),
    state: String(o.state ?? ""),
    inscriptionTxt: String(firstDefined(o.inscriptionTxt, o.inscription_txt) ?? ""),
    label: String(o.label ?? ""),
    isEdit: Boolean(firstDefined(o.isEdit, o.is_edit)),
    targetMarkingId: toNumberOrNull(firstDefined(o.targetMarkingId, o.target_marking_id)),
    thumbnailUrl: (firstDefined(o.thumbnailUrl, o.thumbnail_url) as string | null) ?? null,
    canReview: Boolean(firstDefined(o.canReview, o.can_review)),
  };
}

export function mapSubmissionBatchLink(raw: unknown): SubmissionBatchLink | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = toNumberOrNull(o.id);
  if (id == null) return null;
  return {
    id,
    batchId: toNumberOrNull(firstDefined(o.batchId, o.batch_id)),
    coverSubmissionId: toNumberOrNull(firstDefined(o.coverSubmissionId, o.cover_submission_id)),
    coverId: toNumberOrNull(firstDefined(o.coverId, o.cover_id)),
    markingSubmissionId: toNumberOrNull(firstDefined(o.markingSubmissionId, o.marking_submission_id)),
    markingId: toNumberOrNull(firstDefined(o.markingId, o.marking_id)),
    isBackstamp: Boolean(firstDefined(o.isBackstamp, o.is_backstamp)),
    placement: String(o.placement ?? ""),
    coverMarkingId: toNumberOrNull(firstDefined(o.coverMarkingId, o.cover_marking_id)),
    coverSummary: mapBatchCoverSummary(firstDefined(o.coverSummary, o.cover_summary)),
    markingSummary: mapBatchMarkingSummary(firstDefined(o.markingSummary, o.marking_summary)),
  };
}

export function mapApiItemToSubmission(item: SubmissionApiItem): Submission {
  const submittedRaw = item.submitted_data ?? item.submittedData ?? {};
  const parsed = readSubmittedData(submittedRaw);
  const baselineRaw = firstDefined(item.edit_baseline, item.editBaseline);
  const baseline = baselineRaw == null ? null : readSubmittedData(baselineRaw);
  const linksRaw = firstDefined(item.batchLinks, item.batch_links);
  const batchLinks = Array.isArray(linksRaw)
    ? linksRaw.map(mapSubmissionBatchLink).filter((row): row is SubmissionBatchLink => row !== null)
    : [];
  return {
    id: item.id,
    batchId: toNumberOrNull(firstDefined(item.batchId, item.batch_id)),
    batchItemCount: toNumberOrNull(firstDefined(item.batchItemCount, item.batch_item_count)),
    batchLinks,
    collectionId: toNumberOrNull(item.collection),
    contributorId: toNumberOrNull(firstDefined(item.contributor, item.contributorId)),
    status: item.status ?? "pending",
    contributorUsername: String(
      item.contributor_username ?? item.contributorUsername ?? "",
    ),
    reviewNotes: (item.review_notes ?? item.reviewNotes ?? null) as string | null,
    createdAt: String(item.created_at ?? item.createdAt ?? ""),
    submittedData: parsed.data,
    unsupportedSubmissionFields: [...parsed.unsupported, ...(baseline?.unsupported ?? [])],
    displayName: (item.display_name ?? item.displayName) as string | undefined,
    updatedAt: String(item.updated_at ?? item.updatedAt ?? item.created_at ?? item.createdAt ?? ""),
    townDisplay: String(item.town_display || item.townDisplay || parsed.data.town || ""),
    stateDisplay: String(item.state_display || item.stateDisplay || parsed.data.state || ""),
    typeDisplay: String(item.type_display || item.typeDisplay || item.type || parsed.data.type || ""),
    shapeDisplay: String(item.shape_display || item.shapeDisplay || item.shapeName || item.shape || parsed.data.shape || ""),
    colorDisplay: String(item.color_display || item.colorDisplay || item.color || parsed.data.color || ""),
    sizeDisplay: String(item.sizeDisplay || item.size || parsed.data.dimensions || ""),
    imageUrl: listImageUrl(item),
    description: String(item.description || parsed.data.description || ""),
    isArchived: (item.is_archived ?? item.isArchived) === true,
    archivedAt: String(item.archived_at ?? item.archivedAt ?? ""),
    archivedByUsername: String(item.archived_by_username ?? item.archivedByUsername ?? ""),
    archiveReason: String(item.archive_reason ?? item.archiveReason ?? ""),
    // "marking" is what the detail serializer returns; without it the detail
    // page sees a null marking id and the approved-to-record redirect never fires.
    markingId: toNumberOrNull(firstDefined(item.marking_id, item.markingId, item.marking)),
    coverId: toNumberOrNull(firstDefined(item.cover_id, item.coverId)),
    sourceMarkingImage: sourceMarkingImageFromSubmission(item),
    editBaseline: baseline?.data ?? null,
    countyIntent: countyIntentFromApi(item.county_intent),
  };
}

export function canReviewSubmission(user: AuthUser | null, submission: Submission | null): boolean {
  if (!user || !submission || submission.status !== "pending") return false;
  if (user.is_superuser || user.role === "administrator") return true;
  return (
    user.role === "editor" && submission.collectionId != null &&
    (user.assigned_collections ?? []).some((collection) => collection.id === submission.collectionId)
  );
}

/** Query filters for GET /submissions/. camelCase here maps to snake_case params. */
export interface SubmissionListParams {
  /** "archived" is the editor recycle bin -- same scoping as "editor" (#89). */
  mode?: "editor" | "archived";
  status?: string;
  state?: string;
  /**
   * Free text (#109). Matches town, state, type, inscription, the VPHC
   * reference code and the contributor's username, plus the entry number when
   * the text is all digits.
   */
  q?: string;
  town?: string;
  /** Shape NAME as stored in submitted_data ("C - Circle"), not the Shape id. */
  shape?: string;
  color?: string;
  /** ISO yyyy-mm-dd. Both ends inclusive; anything else is a 400. */
  submittedFrom?: string;
  submittedTo?: string;
  /**
   * Where the row came from (#101). "vphc" is the ingest, "human" is a person
   * who used the submission form. Bulk review defaults to "vphc" so a
   * select-all cannot sweep up a real submission -- the queue is live, and a
   * whole-queue operation nearly destroyed eight of them once already.
   */
  source?: "vphc" | "human" | "all";
  /** Filter to submissions belonging to a specific SubmissionBatch id. */
  batch?: number;
  /** Exclude draft children belonging to a draft SubmissionBatch (shown as one batch card instead). */
  excludeBatchDrafts?: boolean;
  page?: number;
  pageSize?: number;
  ordering?: string;
}

export interface SubmissionListResult {
  items: Submission[];
  /** null when the API returns a bare array instead of a paginated envelope. */
  count: number | null;
  next: string | null;
}

/** GET /submissions/ with optional filters. Handles array or paginated responses. */
/**
 * Wire params for the queue, shared by the list and by "select all matching".
 *
 * Both endpoints MUST send the same filters. The backend runs each through the
 * identical filter_queryset(get_queryset()) path, so if these two callers built
 * their query differently, "select all 14 matching" would select a different 14
 * from the ones on screen -- and an editor would approve rows they never saw.
 * Pagination is excluded: the id list is the whole match set, not a page of it.
 */
function buildSubmissionQuery(
  params?: SubmissionListParams,
): Record<string, string | number> {
  const query: Record<string, string | number> = {};
  if (params?.mode) query.mode = params.mode;
  if (params?.status) query.status = params.status;
  if (params?.state) query.state = params.state;
  // Issue #109: these have to reach the API. They used to be applied in the
  // browser to the page it had already fetched, so at 2,440 rows a search
  // silently returned "nothing" unless the target was on the current page.
  if (params?.q?.trim()) query.q = params.q.trim();
  if (params?.town?.trim()) query.town = params.town.trim();
  if (params?.shape && params.shape !== "all") query.shape = params.shape;
  if (params?.color && params.color !== "all") query.color = params.color;
  if (params?.submittedFrom) query.submitted_from = params.submittedFrom;
  if (params?.submittedTo) query.submitted_to = params.submittedTo;
  if (params?.source) query.source = params.source;
  if (params?.batch != null) query.batch = params.batch;
  if (params?.excludeBatchDrafts) query.exclude_batch_drafts = "true";
  return query;
}

export async function listSubmissions(
  params?: SubmissionListParams,
  options?: { signal?: AbortSignal },
): Promise<SubmissionListResult> {
  const query = buildSubmissionQuery(params);
  if (params?.page != null) query.page = params.page;
  if (params?.pageSize != null) query.page_size = params.pageSize;
  if (params?.ordering) query.ordering = params.ordering;

  const res = await apiClient.get("/submissions/", { params: query, signal: options?.signal });
  const data = res.data;
  const rawItems: SubmissionApiItem[] = Array.isArray(data)
    ? (data as SubmissionApiItem[])
    : Array.isArray((data as SubmissionListResponse)?.results)
      ? ((data as SubmissionListResponse).results as SubmissionApiItem[])
      : [];
  const count = Array.isArray(data)
    ? data.length
    : typeof (data as SubmissionListResponse)?.count === "number"
      ? ((data as SubmissionListResponse).count as number)
      : null;
  const next = !Array.isArray(data) && typeof (data as SubmissionListResponse)?.next === "string"
    ? (data as SubmissionListResponse).next as string
    : null;
  return { items: rawItems.map(mapApiItemToSubmission), count, next };
}

/** Load every submission owned by the signed-in user for My Submissions. */
export async function listMySubmissions(options?: {
  excludeBatchDrafts?: boolean;
}): Promise<{
  items: Submission[];
  incomplete: boolean;
}> {
  const pageSize = 100;
  const all: Submission[] = [];
  for (let page = 1; ; page += 1) {
    let result: SubmissionListResult;
    try {
      result = await listSubmissions({
        page,
        pageSize,
        excludeBatchDrafts: options?.excludeBatchDrafts,
      });
    } catch (error) {
      if (page === 1) throw error;
      return { items: all, incomplete: true };
    }
    all.push(...result.items);
    if (!result.next) {
      return { items: all, incomplete: result.count !== null && all.length < result.count };
    }
  }
}

/** Statuses in which a person's own submission still awaits an editor, or awaits them. */
const OWN_WAITING_STATUSES = ["pending", "needs_revision"] as const;
/** The API's largest page: the check below reads one page per status and no more. */
const OWN_WAITING_CHECK_PAGE_SIZE = 100;

export interface OwnWaitingChange {
  /** The person's own waiting Marking submission for that Marking, newest first; null when none was seen. */
  submission: Submission | null;
  /**
   * False when a status held more rows than the one page read, so "none was
   * seen" does not mean "there is none".
   */
  complete: boolean;
}

/**
 * Whether the signed-in person already has a change waiting for a Marking
 * (Trello T145). It matters because a second non-draft send for the same
 * Marking deletes the first on the server (submission_consolidation.py).
 *
 * GET /submissions/ has no filter for the target Marking, so this reads the
 * person's own rows (the default "My Submissions" lens) in each waiting
 * status, one page of 100, newest first, and looks for the Marking there.
 * `marking_id` on a list row is the server's own idea of the row's target;
 * for a Cover row it is the parent Marking, so Cover rows are left out.
 * Drafts are not looked at: the edit form already sends a person to their
 * open draft, and a draft is never deleted by a later send.
 */
export async function findOwnWaitingMarkingChange(
  markingId: number,
  options?: { signal?: AbortSignal },
): Promise<OwnWaitingChange> {
  const pages = await Promise.all(
    OWN_WAITING_STATUSES.map((status) =>
      listSubmissions({ status, pageSize: OWN_WAITING_CHECK_PAGE_SIZE, ordering: "-created_at" }, options),
    ),
  );
  const match = pages
    .flatMap((page) => page.items)
    .find(
      (row) =>
        !isCoverSubmittedData(row.submittedData) &&
        (row.markingId === markingId || Number(row.submittedData.edit_marking_id) === markingId),
    );
  return { submission: match ?? null, complete: pages.every((page) => !page.next) };
}

/** GET /submissions/{id}/ -- normalized single submission. Errors propagate. */
export async function getSubmission(id: number): Promise<Submission> {
  const res = await apiClient.get(`/submissions/${id}/`);
  return mapApiItemToSubmission(res.data as SubmissionApiItem);
}

/** Minimal write result; `raw` is the untouched response for any field not unified here. */
export interface SubmissionWriteResult {
  submissionId: number | null;
  markingId: number | null;
  coverId: number | null;
  raw: Record<string, unknown>;
}

function mapWriteResult(raw: unknown): SubmissionWriteResult {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    submissionId: toNumberOrNull(
      firstDefined(o.submissionId, o.submission_id, o.id),
    ),
    markingId: toNumberOrNull(firstDefined(o.marking_id, o.markingId)),
    coverId: toNumberOrNull(firstDefined(o.cover_id, o.coverId)),
    raw: o,
  };
}

export interface SubmissionSendOptions {
  /**
   * Called as the request body goes up, with a whole percentage from 0 to
   * 100. Only a form-data send reports, and the caller passes this only when
   * a picture file is in the request: the pictures travel in the same request
   * as the form, so this is the progress of the whole send, not of one
   * picture.
   */
  onUploadProgress?: (percent: number) => void;
}

/**
 * POST /submissions/ -- submit a submission (new, draft, edit, or abandon).
 *
 * The caller builds the body. Pass a FormData when uploading images (apiClient
 * strips Content-Type so the browser sets the multipart boundary) or a plain
 * object for JSON submissions (axios sets application/json). The 30-field body
 * builders stay in the page components since they are tightly coupled to form
 * state; this function owns only CSRF + transport + response normalization.
 */
export async function createSubmission(
  body: SubmissionFormData | SubmissionRequest,
  options?: SubmissionSendOptions,
): Promise<SubmissionWriteResult> {
  await ensureCsrfToken();
  const isMultipart = typeof FormData !== "undefined" && body instanceof FormData;
  const report = options?.onUploadProgress;
  const res = await apiClient.post(
    "/submissions/",
    body,
    isMultipart
      ? {
          timeout: SUBMISSION_UPLOAD_TIMEOUT_MS,
          ...(report
            ? {
                onUploadProgress: (event: { loaded: number; total?: number }) => {
                  // No total: the browser cannot say how far along it is.
                  if (!event.total) return;
                  report(Math.min(100, Math.max(0, Math.round((event.loaded / event.total) * 100))));
                },
              }
            : {}),
        }
      : undefined,
  );
  return mapWriteResult(res.data);
}

export type SubmissionAction = "approve" | "reject" | "revision";

export interface DecideOptions {
  officeCode?: string;
  markingCode?: string;
  markingIsBackstamp?: boolean;
  /** Saved as review_notes; sent only when non-empty. */
  reviewNotes?: string;
  /** Approve only; sent only when provided. */
  estimatedValue?: number;
  /** Approve only; editor-owned catalog code. Empty means regenerate. */
  catalogCode?: string | null;
}

export interface DecideResult {
  markingId: number | null;
  coverId: number | null;
  /** Trello T37: the Cover submission approval created from a Marking that carried one. */
  pendingCoverSubmissionId: number | null;
  /** T153: already-approved Covers left with zero linked Markings after rejecting this Marking. */
  unlinkedCoverIds: number[];
  /** Optional warning returned by the review endpoint (e.g. unlinked Covers after reject). */
  warning: string | null;
  raw: Record<string, unknown>;
}

/**
 * GET /submissions/ids/ -- every id matching the current filters (#101).
 *
 * This is what "select all matching" means. It deliberately does NOT reuse the
 * fetched page: #109's lesson is that anything derived client-side from one
 * page lies at scale, and here that lie would approve the wrong rows.
 */
export async function listSubmissionIds(
  params?: SubmissionListParams,
  options?: { signal?: AbortSignal },
): Promise<{ ids: number[]; count: number }> {
  const res = await apiClient.get("/submissions/ids/", {
    params: buildSubmissionQuery(params),
    signal: options?.signal,
  });
  const data = res.data as { ids?: unknown; count?: unknown };
  const ids = Array.isArray(data.ids)
    ? data.ids.filter((v): v is number => typeof v === "number")
    : [];
  return { ids, count: typeof data.count === "number" ? data.count : ids.length };
}

/** The list endpoint's largest page. */
export const MATCH_SET_PAGE_SIZE = 100;
/** 20,000 rows. A match set beyond this is refused rather than paged for ever. */
export const MATCH_SET_MAX_PAGES = 200;

/**
 * Every id the LIST endpoint returns for `params`, collected page by page.
 *
 * The slow, certain way to learn the match set, for when /submissions/ids/
 * disagrees with the list on screen. It does today: the backend applies the
 * review-queue rules (the State filter, no drafts, no archived rows) only when
 * the action is "list", so /ids/ can return rows the queue never shows, and
 * approving those would publish rows the editor did not see. The list is the
 * set the editor is looking at, so the list is what this reads.
 *
 * Sequential and in the queue's default order with `id` as the tie-break, so
 * pages do not overlap. Throws if the request fails, is aborted, or the set is
 * larger than MATCH_SET_MAX_PAGES pages.
 */
export async function listAllMatchingSubmissionIds(
  params?: SubmissionListParams,
  options?: { signal?: AbortSignal },
): Promise<{ ids: number[] }> {
  const ordering = editorOrderingParam(DEFAULT_DASHBOARD_SORT);
  const maxRows = MATCH_SET_MAX_PAGES * MATCH_SET_PAGE_SIZE;
  const tooMany = () => new Error(`More than ${maxRows} matching rows. Narrow the filters first.`);
  // A Set: the queue can shift between pages, and a row seen twice is one row.
  const seen = new Set<number>();
  for (let page = 1; page <= MATCH_SET_MAX_PAGES; page += 1) {
    const { items, count, next } = await listSubmissions(
      { ...params, page, pageSize: MATCH_SET_PAGE_SIZE, ordering },
      options,
    );
    // Known from the first page: refuse now, not 200 requests later.
    if (count !== null && count > maxRows) throw tooMany();
    for (const item of items) seen.add(item.id);
    const complete = count !== null && seen.size >= count;
    if (items.length === 0 || next === null || complete) return { ids: [...seen] };
  }
  throw tooMany();
}

export interface BulkReviewFailure {
  id: number;
  reason: string;
}

export interface BulkReviewResult {
  succeeded: number[];
  failed: BulkReviewFailure[];
  /**
   * Ids in the request that was in flight when the caller stopped the run.
   * The server may or may not have saved them, so they are neither succeeded
   * nor failed, and must not be offered for an unasked retry.
   */
  interrupted: number[];
  /** Ids never sent because the caller stopped the run. Unchanged on the server. */
  notSent: number[];
}

/**
 * Rows per request. The server caps at 50; this is the client's working size.
 *
 * Measured on a full-size queue (2,443 pending): one approval is ~174 ms mean,
 * ~274 ms worst, so 25 rows is ~4.4 s and the whole queue is ~7 minutes. Small
 * enough to stay far clear of any proxy timeout, large enough that draining the
 * queue is ~98 requests rather than 2,443.
 */
export const BULK_REVIEW_BATCH_SIZE = 25;

/**
 * POST /submissions/bulk-{approve,reject}/ over `ids`, in batches.
 *
 * Sequential, not parallel: every row in a batch mints catalog codes off the
 * same prefix, and concurrent requests would race for the same serial. The
 * server retries that race, but there is no reason to manufacture it -- and
 * sequential batches give an honest progress bar.
 *
 * Failures never abort the run. Each row commits independently server-side, so
 * a bad row is reported and the rest still land (#101 AC-4); the caller gets
 * every failure at the end and can retry just those ids.
 *
 * Only the caller's `signal` ends a run early. Every id still comes back in
 * exactly one of the four lists, so a stopped run can be described truthfully.
 */
export async function bulkReviewSubmissions(
  action: "approve" | "reject",
  ids: number[],
  options?: {
    reviewNotes?: string;
    onProgress?: (done: number, total: number) => void;
    signal?: AbortSignal;
  },
): Promise<BulkReviewResult> {
  await ensureCsrfToken();
  const path = action === "approve" ? "bulk-approve" : "bulk-reject";
  const key = action === "approve" ? "approved" : "rejected";
  const succeeded: number[] = [];
  const failed: BulkReviewFailure[] = [];
  const interrupted: number[] = [];
  let attempted = 0;

  for (let i = 0; i < ids.length; i += BULK_REVIEW_BATCH_SIZE) {
    if (options?.signal?.aborted) break;
    const slice = ids.slice(i, i + BULK_REVIEW_BATCH_SIZE);
    attempted = i + slice.length;
    try {
      const res = await apiClient.post(
        `/submissions/${path}/`,
        { ids: slice, review_notes: options?.reviewNotes ?? "" },
        { signal: options?.signal, timeout: 60000 },
      );
      const data = res.data as Record<string, unknown>;
      const ok = Array.isArray(data[key]) ? (data[key] as number[]) : [];
      succeeded.push(...ok);
      const bad = Array.isArray(data.failed) ? (data.failed as BulkReviewFailure[]) : [];
      failed.push(...bad);
    } catch (err) {
      if (options?.signal?.aborted) {
        // Stopped mid-request. This is not a failure with a reason: nobody
        // knows whether the server finished the slice.
        interrupted.push(...slice);
        break;
      }
      // A transport-level failure loses the whole slice, not the run. Report
      // every id in it so the editor can retry them rather than being told
      // "1,150 of 2,443" with no account of the missing ones.
      const detail = getApiErrorMessage(err, requestMessage());
      for (const id of slice) failed.push({ id, reason: detail });
    }
    options?.onProgress?.(attempted, ids.length);
  }

  return { succeeded, failed, interrupted, notSent: ids.slice(attempted) };
}

/**
 * POST /submissions/{id}/{approve|reject|request-revision}/.
 * "revision" maps to the "request-revision" path.
 */
export async function decideSubmission(
  id: number,
  action: SubmissionAction,
  opts?: DecideOptions,
): Promise<DecideResult> {
  await ensureCsrfToken();
  const actionPath =
    action === "approve" ? "approve" : action === "reject" ? "reject" : "request-revision";
  const body: Record<string, unknown> = {};
  const notes = opts?.reviewNotes?.trim();
  if (notes) body.review_notes = notes;
  if (opts?.officeCode) body.office_code = opts.officeCode;
  if (opts?.markingCode) {
    body.marking_code = opts.markingCode;
    body.marking_is_backstamp = Boolean(opts.markingIsBackstamp);
  }
  if (opts?.estimatedValue != null) body.estimated_value = opts.estimatedValue;
  if (opts && "catalogCode" in opts) body.catalog_code = opts.catalogCode ?? "";

  const res = await apiClient.post(`/submissions/${id}/${actionPath}/`, body);
  const o = res.data && typeof res.data === "object" ? (res.data as Record<string, unknown>) : {};
  const rawUnlinked = firstDefined(o.unlinkedCoverIds, o.unlinked_cover_ids);
  const unlinkedCoverIds = Array.isArray(rawUnlinked)
    ? rawUnlinked
        .map((v) => toNumberOrNull(v))
        .filter((v): v is number => v !== null)
    : [];
  const warning = typeof o.warning === "string" && o.warning.trim() ? o.warning.trim() : null;
  return {
    markingId: toNumberOrNull(firstDefined(o.marking_id, o.markingId)),
    coverId: toNumberOrNull(firstDefined(o.cover_id, o.coverId)),
    pendingCoverSubmissionId: toNumberOrNull(
      firstDefined(o.pendingCoverSubmissionId, o.pending_cover_submission_id),
    ),
    unlinkedCoverIds,
    warning,
    raw: o,
  };
}

/**
 * Result of approveSubmittedEntry. Literal shapes:
 *   { status: "approved", result: { markingId: 12, coverId: null, pendingCoverSubmissionId: null, raw: {...} } }
 *   { status: "not_approved", error: "You do not have permission to review this submission." }
 * A string discriminant, not a boolean: tsconfig has strictNullChecks off,
 * which stops TypeScript narrowing a union on a true/false literal.
 */
export type SubmitAndApproveOutcome =
  | { status: "approved"; result: DecideResult }
  | { status: "not_approved"; error: string; uncertain?: boolean };

/**
 * Second half of "Submit & Approve": approve a submission the editor just
 * created, the same way the Approve button on the review screen does.
 *
 * No catalogCode is sent, so the server keeps the code stored in
 * submitted_data (the Marking form always sends one for editors) or mints
 * the next one -- the same behavior as bulk approve
 * (final_code_for_submission in backend common/catalog_codes.py).
 *
 * Approves exactly one submission. A new Marking that carried a Cover yields
 * a separate pending Cover submission on approval
 * (result.pendingCoverSubmissionId); it is NOT approved here, per DECISIONS.md
 * "Submit A Marking And Its Cover Together, Approve Each".
 *
 * The forms show the button to editor, administrator, and superuser roles
 * only, and leave the per-collection check to the server: the approve
 * endpoint runs _user_may_review_submission (backend common/api/v2/views.py),
 * so an editor submitting outside their assigned states gets a 403 here,
 * reported as status "not_approved".
 *
 * Never throws. A failed approval leaves the submission pending. `uncertain`
 * marks an approval the server never answered: it may have gone through.
 */
export async function approveSubmittedEntry(submissionId: number): Promise<SubmitAndApproveOutcome> {
  try {
    return { status: "approved", result: await decideSubmission(submissionId, "approve") };
  } catch (err) {
    const error = err instanceof Error && err.message ? err.message : "Approval failed.";
    return { status: "not_approved", error, ...(isUncertainWrite(err) ? { uncertain: true } : {}) };
  }
}

function mapCatalogCodeSuggestion(raw: unknown): CatalogCodeSuggestion {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    catalogCode: String(o.catalog_code ?? o.catalogCode ?? ""),
    prefix: String(o.prefix ?? ""),
    referenceCode: String(o.reference_code ?? o.referenceCode ?? ""),
    regionAbbrev: String(o.region_abbrev ?? o.regionAbbrev ?? ""),
    subjectType:
      String(o.subject_type ?? o.subjectType ?? "MARKING").toUpperCase() === "COVER"
        ? "COVER"
        : "MARKING",
  };
}

export async function getSubmissionCatalogCodeSuggestion(
  submissionId: number,
  opts?: { force?: boolean },
): Promise<CatalogCodeSuggestion> {
  await ensureCsrfToken();
  const res = await apiClient.post(
    `/submissions/${submissionId}/catalog-code-suggestion/`,
    opts?.force ? { force: true } : {},
  );
  return mapCatalogCodeSuggestion(res.data);
}

export async function getDirectCatalogCodeSuggestion(payload: {
  subjectType: "MARKING" | "COVER";
  state?: string;
  regionId?: number | null;
  markingId?: number | null;
  referenceWorkId?: number | null;
  referenceWorkIds?: number[];
  excludeId?: number | null;
}): Promise<CatalogCodeSuggestion> {
  await ensureCsrfToken();
  const res = await apiClient.post("/catalog-code-suggestions/", {
    subject_type: payload.subjectType,
    state: payload.state,
    region_id: payload.regionId ?? undefined,
    marking_id: payload.markingId ?? undefined,
    reference_work_id: payload.referenceWorkId ?? undefined,
    reference_work_ids: payload.referenceWorkIds,
    exclude_id: payload.excludeId ?? undefined,
  });
  return mapCatalogCodeSuggestion(res.data);
}

// DELETE /submissions/{id}/  -- hard-deletes (withdraws) an unapproved
// submission; backend enforces IsOwnDeletableSubmission (status must NOT be
// "approved" and requester must be the owner or a superuser). No response body.
export async function deleteOwnSubmission(submissionId: number): Promise<void> {
  await ensureCsrfToken();
  await apiClient.delete(`/submissions/${submissionId}/`);
}

/** Result shape shared by the archive/restore actions; mirrors removeMarking. */
type ArchiveResult = { ok: true } | { ok: false; message: string };

function archiveError(err: unknown, fallback: string): ArchiveResult {
  return { ok: false, message: getApiErrorMessage(err, fallback) };
}

/**
 * Editor: POST /submissions/{id}/archive/ -- clear a reviewed entry off the
 * review dashboard (Issue #89). Soft: the submission is untouched and stays
 * visible to its contributor. The backend rejects a pending submission.
 */
export async function archiveSubmission(
  submissionId: number,
  reason?: string,
): Promise<ArchiveResult> {
  await ensureCsrfToken();
  try {
    await apiClient.post(`/submissions/${submissionId}/archive/`, {
      reason: reason ?? "",
    });
    return { ok: true };
  } catch (err: unknown) {
    return archiveError(err, "Could not archive this entry.");
  }
}

/** Editor: POST /submissions/{id}/restore/ -- put an archived entry back in the queue. */
export async function restoreSubmission(
  submissionId: number,
): Promise<ArchiveResult> {
  await ensureCsrfToken();
  try {
    await apiClient.post(`/submissions/${submissionId}/restore/`, {});
    return { ok: true };
  } catch (err: unknown) {
    return archiveError(err, "Could not restore this entry.");
  }
}
