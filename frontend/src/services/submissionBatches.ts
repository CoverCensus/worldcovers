/**
 * SubmissionBatch API client for the reverse workflow (T153/T154/T155).
 *
 * Wraps /api/v2/submission-batches/ CRUD and atomic /submit/. Responses pass
 * through CamelCaseJSONRenderer on the backend, so mappers accept camelCase
 * first and fall back to snake_case.
 */
import apiClient, { ensureCsrfToken } from "@/lib/api";
import {
  mapApiItemToSubmission,
  mapSubmissionBatchLink,
  type Submission,
  type SubmissionApiItem,
  type SubmissionBatchLink,
} from "@/services/submissions";

export interface SubmissionBatchSummary {
  id: number;
  contributorId: number | null;
  contributorUsername: string;
  status: "draft" | "submitted";
  notes: string;
  coverCount: number;
  markingCount: number;
  linkCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SubmissionBatchChildItem {
  id: number;
  batchId: number | null;
  kind: "cover" | "marking";
  status: string;
  collectionId: number | null;
  markingId: number | null;
  coverId: number | null;
  townDisplay: string;
  stateDisplay: string;
  typeDisplay: string;
  canReview: boolean;
  /** Full normalized Submission when caller owns the batch or may review this child. */
  submission: Submission | null;
}

export interface SubmissionBatchDetail extends SubmissionBatchSummary {
  submissions: SubmissionBatchChildItem[];
  links: SubmissionBatchLink[];
}

export interface SubmissionBatchLinkInput {
  cover_submission_id?: number | null;
  cover_id?: number | null;
  marking_submission_id?: number | null;
  marking_id?: number | null;
  is_backstamp: boolean;
  placement?: string | null;
}

export interface SubmissionBatchSubmitResult {
  batchId: number;
  status: string;
  submissionIds: number[];
  markingSubmissionIds: number[];
  coverSubmissionIds: number[];
  batch: SubmissionBatchDetail | null;
}

function toNumOrNull(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function toNum(v: unknown, fallback = 0): number {
  return toNumOrNull(v) ?? fallback;
}

function toIdList(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(toNumOrNull).filter((v): v is number => v !== null);
}

function mapBatchSummary(raw: unknown): SubmissionBatchSummary {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const statusRaw = String(o.status ?? "draft").toLowerCase();
  return {
    id: toNum(o.id),
    contributorId: toNumOrNull(o.contributor ?? o.contributorId),
    contributorUsername: String(o.contributorUsername ?? o.contributor_username ?? ""),
    status: statusRaw === "submitted" ? "submitted" : "draft",
    notes: String(o.notes ?? ""),
    coverCount: toNum(o.coverCount ?? o.cover_count),
    markingCount: toNum(o.markingCount ?? o.marking_count),
    linkCount: toNum(o.linkCount ?? o.link_count),
    createdAt: String(o.createdAt ?? o.created_at ?? ""),
    updatedAt: String(o.updatedAt ?? o.updated_at ?? ""),
  };
}

function mapBatchChild(raw: unknown): SubmissionBatchChildItem | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = toNumOrNull(o.id);
  if (id == null) return null;
  const hasFullData =
    Object.prototype.hasOwnProperty.call(o, "submittedData") ||
    Object.prototype.hasOwnProperty.call(o, "submitted_data");
  const submission = hasFullData ? mapApiItemToSubmission(o as unknown as SubmissionApiItem) : null;
  const kindRaw = String(o.kind ?? "").toLowerCase();
  return {
    id,
    batchId: toNumOrNull(o.batchId ?? o.batch_id),
    kind: kindRaw === "cover" ? "cover" : "marking",
    status: String(o.status ?? "draft"),
    collectionId: toNumOrNull(o.collection ?? o.collectionId),
    markingId: toNumOrNull(o.markingId ?? o.marking_id ?? o.marking),
    coverId: toNumOrNull(o.coverId ?? o.cover_id ?? o.cover),
    townDisplay: String(o.townDisplay ?? o.town_display ?? submission?.townDisplay ?? ""),
    stateDisplay: String(o.stateDisplay ?? o.state_display ?? submission?.stateDisplay ?? ""),
    typeDisplay: String(o.typeDisplay ?? o.type_display ?? submission?.typeDisplay ?? ""),
    canReview: Boolean(o.canReview ?? o.can_review),
    submission,
  };
}

export function mapBatchDetail(raw: unknown): SubmissionBatchDetail {
  const base = mapBatchSummary(raw);
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const rawSubs = Array.isArray(o.submissions) ? o.submissions : [];
  const rawLinks = Array.isArray(o.links) ? o.links : [];
  return {
    ...base,
    submissions: rawSubs
      .map(mapBatchChild)
      .filter((item): item is SubmissionBatchChildItem => item !== null),
    links: rawLinks
      .map(mapSubmissionBatchLink)
      .filter((item): item is SubmissionBatchLink => item !== null),
  };
}

export async function listSubmissionBatches(params?: {
  status?: "draft" | "submitted";
}): Promise<SubmissionBatchSummary[]> {
  const query: Record<string, string> = {};
  if (params?.status) query.status = params.status;
  const res = await apiClient.get("/submission-batches/", { params: query });
  const data = res.data as Record<string, unknown> | unknown[];
  const rows = Array.isArray(data)
    ? data
    : Array.isArray(data?.results)
      ? (data.results as unknown[])
      : [];
  return rows.map(mapBatchSummary);
}

export async function createSubmissionBatch(notes = ""): Promise<SubmissionBatchDetail> {
  await ensureCsrfToken();
  const res = await apiClient.post("/submission-batches/", { notes });
  return mapBatchDetail(res.data);
}

export async function getSubmissionBatch(batchId: number): Promise<SubmissionBatchDetail> {
  const res = await apiClient.get(`/submission-batches/${batchId}/`);
  return mapBatchDetail(res.data);
}

export async function updateSubmissionBatch(
  batchId: number,
  payload: { notes?: string; links?: SubmissionBatchLinkInput[] },
): Promise<SubmissionBatchDetail> {
  await ensureCsrfToken();
  const res = await apiClient.patch(`/submission-batches/${batchId}/`, payload);
  return mapBatchDetail(res.data);
}

export async function deleteSubmissionBatch(batchId: number): Promise<void> {
  await ensureCsrfToken();
  await apiClient.delete(`/submission-batches/${batchId}/`);
}

export async function submitSubmissionBatch(
  batchId: number,
): Promise<SubmissionBatchSubmitResult> {
  await ensureCsrfToken();
  const res = await apiClient.post(`/submission-batches/${batchId}/submit/`, {});
  const o = res.data && typeof res.data === "object" ? (res.data as Record<string, unknown>) : {};
  return {
    batchId: toNum(o.batchId ?? o.batch_id, batchId),
    status: String(o.status ?? "submitted"),
    submissionIds: toIdList(o.submissionIds ?? o.submission_ids),
    markingSubmissionIds: toIdList(o.markingSubmissionIds ?? o.marking_submission_ids),
    coverSubmissionIds: toIdList(o.coverSubmissionIds ?? o.cover_submission_ids),
    batch: o.batch ? mapBatchDetail(o.batch) : null,
  };
}
