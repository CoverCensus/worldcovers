/**
 * Covers (v2 Cover entity): GET /covers/, plus full CRUD over the cover
 * graph (Cover, CoverMarking link, CoverDate child rows) used by the cover
 * add/edit dialog on the Record Detail page.
 */
import apiClient, { ensureCsrfToken } from "@/lib/api";
import { getApiErrorMessage } from "@/lib/apiHelpers";
import type { DateSeenGranularity as PartialDateSeenGranularity } from "@/lib/partialDate";
import { mapAssociatedDateSeen } from "@/services/markings/mappers";

/** One item from GET /covers/ (DRF snake_case) */
export interface CoverApiResultItem {
  cover_id: number;
  cover_key: string;
  owner_username: string;
  marking_count: number;
  created_date: string;
}

/** Paginated response from GET /covers/ */
export interface CoverApiResponse {
  count: number;
  next: string | null;
  previous: string | null;
  results: CoverApiResultItem[];
}

/** Normalized cover for list/detail */
export interface CoverRecord {
  id: number;
  coverKey: string;
  ownerUsername: string;
  markingCount: number;
  createdDate: string;
}

/* -------------------------------------------------------------------------
 * Write API for the Cover graph
 *
 * The backend exposes three sibling resources that together describe a
 * marking's covers:
 *   * /covers/         -- the Cover row itself (code, color, type, dims, ...)
 *   * /cover-markings/ -- the link row tying a Cover to a Marking, with
 *                        is_backstamp/placement
 *   * /dates-seen/     -- polymorphic date rows (subject_type=COVER, subject_id=cover pk)
 *
 * The dialog drives all three from a single form, so the helpers below are
 * intentionally thin: they each map to one HTTP verb on one resource. The
 * dialog orchestrates the multi-call sequencing (create cover -> link it ->
 * write dates, or PATCH-then-diff dates for edit).
 *
 * `ensureCsrfToken()` is called before each unsafe verb so that a user who
 * just landed on the page (and therefore has no `csrftoken` cookie yet)
 * doesn't get a confusing 403 on the first save. Once the cookie is in
 * place axios picks it up via xsrfCookieName/xsrfHeaderName.
 * ----------------------------------------------------------------------- */

/** Body shape accepted by both POST and PATCH for /covers/. */
export interface CoverWritePayload {
  code?: string | null;
  /** Color FK id; null clears the colour. */
  color?: number | null;
  /** A cover type code (see lib/coverTypes); null clears the choice. */
  type?: string | null;
  has_adhesive?: boolean;
  is_institutional?: boolean | null;
  /** Decimal mm; send "" or null to clear. */
  width?: string | number | null;
  height?: string | number | null;
}

/** Minimal response shape from /covers/ writes. */
export interface CoverWriteResult {
  id: number;
  code: string | null;
  color: number | null;
  type: string | null;
  has_adhesive: boolean;
  is_institutional: boolean | null;
  width: string | null;
  height: string | null;
}

/* Note: there is no raw DELETE for covers. CoverV2ViewSet rejects DELETE with
 * 405; removing a cover goes through the audited, reversible recycle bin via
 * removeCover() / restoreCover() below. */

/** Body shape accepted by both POST and PATCH for /cover-markings/. */
export interface CoverMarkingWritePayload {
  cover?: number;
  marking?: number;
  is_backstamp?: boolean;
  placement?: string | null;
  contributor_comment?: string | null;
}

export interface CoverMarkingWriteResult {
  id: number;
  cover: number;
  marking: number;
  is_backstamp: boolean;
  placement: string | null;
}

/** POST /cover-markings/ -- link a Cover to a Marking. */
export async function createCoverMarking(
  payload: CoverMarkingWritePayload,
): Promise<CoverMarkingWriteResult> {
  await ensureCsrfToken();
  const res = await apiClient.post<CoverMarkingWriteResult>(
    "/cover-markings/",
    payload,
  );
  return res.data;
}

// The former cover-date write helpers lived here. They sent a synthesised
// `date` + `granularity`, which the server rejects for partial precisions, and
// nothing called them. Writes go through services/datesSeen.ts (issues.md 107).

/* -------------------------------------------------------------------------
 * Cover detail (read)
 * ----------------------------------------------------------------------- */

export interface CoverDateSeenItem {
  id: number;
  date: string | null;
  granularity: PartialDateSeenGranularity;
  dateYear: number | null;
  dateMonth: number | null;
  dateDay: number | null;
}

function mapCoverDateSeen(raw: unknown): CoverDateSeenItem | null {
  return mapAssociatedDateSeen(raw);
}

function decimalToString(v: unknown): string | null {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  return s || null;
}

function toIdOrNull(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Public Marking summary attached to a Cover search/detail row. */
export interface CoverAssociatedMarkingSummary {
  id: number;
  type: string;
  inscriptionTxt: string;
  town: string;
  state: string;
  isBackstamp: boolean;
  placement: string;
}

/** Normalized GET /covers/{id}/ and GET /covers/?q=... payload. */
export interface CoverDetail {
  id: number;
  code: string | null;
  colorId: number | null;
  colorName: string;
  type: string | null;
  hasAdhesive: boolean;
  isInstitutional: boolean | null;
  /** Submitter opted in to show their name on the public detail page. */
  displaySubmitterName: boolean;
  canChangeSubmitterName: boolean;
  /** Submitter display name; null unless they opted in (server-gated). */
  submitterName: string | null;
  /** Free-text description / notes, shown on the public cover detail page. */
  description: string;
  width: string | null;
  height: string | null;
  datesSeen: CoverDateSeenItem[];
  thumbnailUrl: string | null;
  associatedMarkingsSummary: CoverAssociatedMarkingSummary[];
  /** True when this cover is in the recycle bin (soft-removed). */
  isRemoved: boolean;
  /** True when the current user may remove/restore this cover. */
  canRemove: boolean;
  createdDate: string;
  modifiedDate: string;
}

function mapAssociatedMarkingSummary(raw: unknown): CoverAssociatedMarkingSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = toIdOrNull(o.id);
  if (id == null) return null;
  return {
    id,
    type: typeof o.type === "string" ? o.type : "",
    inscriptionTxt:
      typeof o.inscriptionTxt === "string"
        ? o.inscriptionTxt
        : typeof o.inscription_txt === "string"
          ? o.inscription_txt
          : "",
    town: typeof o.town === "string" ? o.town : "",
    state: typeof o.state === "string" ? o.state : "",
    isBackstamp: Boolean(o.isBackstamp ?? o.is_backstamp),
    placement: typeof o.placement === "string" ? o.placement : "",
  };
}

function mapCoverDetail(data: unknown): CoverDetail | null {
  if (!data || typeof data !== "object") return null;
  const o = data as Record<string, unknown>;
  const id = toIdOrNull(o.id);
  if (id == null) return null;
  const colorName =
    typeof o.colorName === "string"
      ? o.colorName
      : typeof o.color_name === "string"
        ? o.color_name
        : "";
  const datesRaw = Array.isArray(o.datesSeen)
    ? o.datesSeen
    : Array.isArray(o.dates_seen)
      ? o.dates_seen
      : [];
  const datesSeen = datesRaw
    .map(mapCoverDateSeen)
    .filter((x): x is CoverDateSeenItem => x !== null);
  const markingsSummaryRaw = Array.isArray(o.associatedMarkingsSummary)
    ? o.associatedMarkingsSummary
    : Array.isArray(o.associated_markings_summary)
      ? o.associated_markings_summary
      : [];
  const associatedMarkingsSummary = markingsSummaryRaw
    .map(mapAssociatedMarkingSummary)
    .filter((x): x is CoverAssociatedMarkingSummary => x !== null);
  const rawHasAdhesive = o.hasAdhesive ?? o.has_adhesive;
  const hasAdhesive = rawHasAdhesive == null ? false : Boolean(rawHasAdhesive);
  const rawInstitutional = o.isInstitutional ?? o.is_institutional;
  const rawSubmitterName = o.submitterName ?? o.submitter_name;
  const rawThumb = o.thumbnailUrl ?? o.thumbnail_url;
  return {
    id,
    code: typeof o.code === "string" && o.code ? o.code : null,
    colorId: toIdOrNull(o.color),
    colorName,
    type: typeof o.type === "string" && o.type ? o.type : null,
    hasAdhesive,
    isInstitutional: rawInstitutional == null ? null : Boolean(rawInstitutional),
    displaySubmitterName: Boolean(o.displaySubmitterName ?? o.display_submitter_name),
    canChangeSubmitterName: (o.canChangeSubmitterName ?? o.can_change_submitter_name) === true,
    submitterName:
      typeof rawSubmitterName === "string" && rawSubmitterName
        ? rawSubmitterName
        : null,
    description: typeof o.description === "string" ? o.description : "",
    width: decimalToString(o.width),
    height: decimalToString(o.height),
    datesSeen,
    thumbnailUrl: typeof rawThumb === "string" && rawThumb ? rawThumb : null,
    associatedMarkingsSummary,
    isRemoved: Boolean(o.isRemoved ?? o.is_removed),
    canRemove: Boolean(o.canRemove ?? o.can_remove),
    createdDate:
      typeof o.createdDate === "string"
        ? o.createdDate
        : typeof o.created_date === "string"
          ? o.created_date
          : "",
    modifiedDate:
      typeof o.modifiedDate === "string"
        ? o.modifiedDate
        : typeof o.modified_date === "string"
          ? o.modified_date
          : "",
  };
}

export interface SearchCoversParams {
  q?: string;
  state?: string;
  town?: string;
  year?: number;
  page?: number;
  pageSize?: number;
}

export interface SearchCoversResult {
  results: CoverDetail[];
  count: number;
  next: string | null;
  previous: string | null;
}

/** GET /covers/?q=... -- search public Covers for the reverse workflow picker. */
export async function searchCovers(
  params?: SearchCoversParams,
): Promise<SearchCoversResult> {
  const query: Record<string, string | number> = {};
  if (params?.q?.trim()) query.q = params.q.trim();
  if (params?.state?.trim()) query.state = params.state.trim();
  if (params?.town?.trim()) query.town = params.town.trim();
  if (params?.year != null) query.year = params.year;
  if (params?.page != null) query.page = params.page;
  if (params?.pageSize != null) query.page_size = params.pageSize;

  const res = await apiClient.get("/covers/", { params: query });
  const data = res.data as Record<string, unknown> | unknown[];
  const rawList = Array.isArray(data)
    ? data
    : Array.isArray(data?.results)
      ? (data.results as unknown[])
      : [];
  const results = rawList
    .map(mapCoverDetail)
    .filter((item): item is CoverDetail => item !== null);
  const count = Array.isArray(data)
    ? results.length
    : typeof data?.count === "number"
      ? data.count
      : results.length;
  return {
    results,
    count,
    next: !Array.isArray(data) && typeof data?.next === "string" ? data.next : null,
    previous: !Array.isArray(data) && typeof data?.previous === "string" ? data.previous : null,
  };
}

/** GET /covers/{id}/ -- read a single cover row. */
export async function getCoverById(coverId: number): Promise<CoverDetail | null> {
  try {
    const res = await apiClient.get(`/covers/${coverId}/`);
    return mapCoverDetail(res.data);
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------
 * Recycle bin (editor soft-remove / restore)
 *
 * Mirrors removeMarking/restoreMarking/getRecycleBinMarkings in
 * services/markings.ts. Removing a cover moves it to the recycle bin (hidden
 * from the public catalog) and is reversible by restore. Both are editor-only
 * on the backend (responsible editor for the cover's region, or superuser).
 * ----------------------------------------------------------------------- */

/** Editor: POST /covers/{id}/remove/ -- soft-remove into recycle bin. */
export async function removeCover(
  coverId: number,
  reason?: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  await ensureCsrfToken();
  try {
    await apiClient.post(`/covers/${coverId}/remove/`, { reason: reason ?? "" });
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, message: getApiErrorMessage(err, "Could not remove cover.") };
  }
}

/** Editor: POST /covers/{id}/restore/ -- restore from recycle bin. */
export async function restoreCover(
  coverId: number,
): Promise<{ ok: true } | { ok: false; message: string }> {
  await ensureCsrfToken();
  try {
    await apiClient.post(`/covers/${coverId}/restore/`, {});
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, message: getApiErrorMessage(err, "Could not restore cover.") };
  }
}

/** One removed cover row from GET /covers/recycle-bin/ (CoverSerializer shape). */
export interface RecycleBinCover {
  id: number;
  code: string | null;
  colorName: string;
  type: string | null;
}

export interface GetRecycleBinCoversResult {
  results: RecycleBinCover[];
  count: number;
  next: string | null;
  previous: string | null;
}

/** Editor: GET /covers/recycle-bin/ -- removed covers (region-scoped). */
export async function getRecycleBinCovers(
  page: number = 1,
  pageSize: number = 10,
): Promise<GetRecycleBinCoversResult> {
  const params = { page: String(page), page_size: String(pageSize) };
  const res = await apiClient.get<{
    count: number;
    next: string | null;
    previous: string | null;
    results: unknown[];
  }>("/covers/recycle-bin/", { params });
  const data = res.data;
  if (!Array.isArray(data.results)) {
    throw new Error("Cover recycle bin API: invalid response (missing results array)");
  }
  const results: RecycleBinCover[] = data.results.map((raw) => {
    const o = raw as Record<string, unknown>;
    return {
      id: Number(o.id),
      code: typeof o.code === "string" && o.code ? o.code : null,
      colorName: typeof o.color_name === "string" ? o.color_name : "",
      type: typeof o.type === "string" && o.type ? o.type : null,
    };
  });
  return { results, count: data.count, next: data.next, previous: data.previous };
}
