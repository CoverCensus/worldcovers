import apiClient, { ensureCsrfToken } from "@/lib/api";
import { getApiErrorMessage } from "@/lib/apiHelpers";
import { httpStatusOf } from "@/lib/httpStatus";
import {
  mapApiMarkingToRecord,
  routingStateFromMarkingRecord,
  toIdOrNull,
  toStr,
} from "./mappers";
import type {
  GetMarkingsPageResult,
  MarkingApiResponse,
  MarkingRecord,
  MarkingTypeValue,
  MarkingYearRange,
} from "./types";

export async function updateMarkingReviewed(
  markingId: number,
  reviewed: boolean,
): Promise<boolean> {
  try {
    await ensureCsrfToken();
    await apiClient.patch(`/markings/${markingId}/`, { is_reviewed: reviewed });
    return true;
  } catch {
    return false;
  }
}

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
    postOfficeId?: number;
    beginYear?: string;
    endYear?: string;
    height?: string;
    width?: string;
    hasImages?: boolean;
    hasCovers?: boolean;
    institutional?: boolean;
    referenceWorkCode?: string;
    reviewed?: "reviewed" | "unreviewed";
    deferCount?: boolean;
    ordering?: string;
  },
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

export async function getMarkingByIdRaw(
  markingId: number,
): Promise<Record<string, unknown> | null> {
  try {
    const res = await apiClient.get(`/markings/${markingId}/`);
    return (res.data ?? null) as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

export async function getMarkingById(markingId: number): Promise<MarkingRecord | null> {
  const raw = await getMarkingByIdRaw(markingId);
  return raw ? mapApiMarkingToRecord(raw) : null;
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

/**
 * Resolve collection routing state for a marking in a single GET /markings/{id}/
 * call, falling back to GET /post-offices/{id}/ only when marking detail omits
 * region fields.
 */
export async function resolveMarkingRoutingState(markingId: number): Promise<string> {
  const raw = await getMarkingByIdRaw(markingId);
  if (!raw) return "";

  const record = mapApiMarkingToRecord(raw);
  let route =
    routingStateFromMarkingRecord(record) ||
    toStr(raw.state_abbrev) ||
    toStr((raw as { stateAbbrev?: string }).stateAbbrev) ||
    toStr(raw.state) ||
    toStr(raw.region_name) ||
    toStr((raw as { regionName?: string }).regionName);
  if (route.trim()) return route.trim();

  const postOfficeId = record.postOfficeId ?? toIdOrNull(raw.post_office);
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

export async function removeMarking(
  markingId: number,
  reason?: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  await ensureCsrfToken();
  try {
    await apiClient.post(`/markings/${markingId}/remove/`, { reason: reason ?? "" });
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, message: getApiErrorMessage(err, "Could not remove marking.") };
  }
}

export async function restoreMarking(
  markingId: number,
): Promise<{ ok: true } | { ok: false; message: string }> {
  await ensureCsrfToken();
  try {
    await apiClient.post(`/markings/${markingId}/restore/`, {});
    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, message: getApiErrorMessage(err, "Could not restore marking.") };
  }
}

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

export async function getMarkingCount(): Promise<number> {
  const res = await apiClient.get<{ count: number }>("/markings/count/");
  return typeof res.data.count === "number" ? res.data.count : 0;
}

export async function getMarkingYearRange(): Promise<MarkingYearRange> {
  const res = await apiClient.get<Record<string, number | null | undefined>>("/markings-range/");
  const data = res.data ?? {};
  const earliest = data.earliest_year ?? data.earliestYear;
  const latest = data.latest_year ?? data.latestYear;
  return {
    earliestYear: typeof earliest === "number" ? earliest : null,
    latestYear: typeof latest === "number" ? latest : null,
  };
}
