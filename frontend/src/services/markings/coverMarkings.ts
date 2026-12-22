import apiClient, { ensureCsrfToken } from "@/lib/api";
import { fetchAllPages, getApiErrorMessage } from "@/lib/apiHelpers";
import { sortCoversEarliestFirst } from "@/lib/associatedCoverSort";
import { partialDateInputFromSubmittedData, validatePartialDate } from "@/lib/partialDate";
import { requestMessage } from "@/lib/requestMessage";
import { type SubmittedData } from "@/lib/submission";
import { isUncertainWrite } from "@/lib/uncertainWrite";
import {
  coverSubmissionDisplayLabel,
  isCoverSubmissionData,
  parentMarkingIdFromSubmission,
} from "@/lib/submissionDisplay";
import {
  submissionImageMetasFromSubmittedData,
  submissionMetaImageUrl,
} from "@/lib/submissionImages";
import { listSubmissions, type Submission } from "@/services/submissions";
import { getMarkingById } from "./entries";
import { getImagesForSubject } from "./images";
import {
  mapAssociatedCover,
  mapCoverMarkingLink,
  normalizeImageUrl,
  toIdOrNull,
} from "./mappers";
import type {
  AssociatedCover,
  AssociatedDateSeen,
  AssociatedMarkingOnCover,
  CoverMarkingLink,
  CoverMarkingReviewActionApi,
  CoverMarkingReviewStatus,
  CoverMarkingsByCoverResult,
  MarkingCoversResult,
  MarkingRecord,
} from "./types";

export const COVER_DRAFTS_PAGE_SIZE = 100;

export async function getMarkingCovers(markingId: number): Promise<MarkingCoversResult> {
  try {
    const results = await fetchAllPages<unknown>("/cover-markings/", {
      params: { marking: String(markingId) },
      label: "Cover markings API",
    });
    const covers = results
      .map(mapAssociatedCover)
      .filter((x): x is AssociatedCover => x !== null);
    return { covers, error: null };
  } catch (err: unknown) {
    return {
      covers: [],
      error: getApiErrorMessage(err, "Could not load associated covers."),
    };
  }
}

export async function getCoverMarkingsByCover(
  coverId: number,
): Promise<CoverMarkingsByCoverResult> {
  try {
    const results = await fetchAllPages<unknown>("/cover-markings/", {
      params: { cover: String(coverId) },
      label: "Associated Markings",
    });
    const links = results
      .map(mapCoverMarkingLink)
      .filter((x): x is CoverMarkingLink => x !== null);
    return { links, error: null };
  } catch (err: unknown) {
    return {
      links: [],
      error: getApiErrorMessage(err, "Could not load associated markings."),
    };
  }
}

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
  return [
    {
      id: 0,
      date: parsed.value.legacyDate,
      granularity: parsed.value.granularity,
      dateYear: parsed.value.year,
      dateMonth: parsed.value.month,
      dateDay: parsed.value.day,
    },
  ];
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
  const sdMaterialized = sd.materialized_cover_marking_id;
  if (sdMaterialized != null && String(sdMaterialized).trim() !== "") return null;

  const reviewStatus: CoverMarkingReviewStatus = "pending";
  const widthRaw = sd.width_mm;
  const heightRaw = sd.height_mm;
  const typeRaw = sd.type;
  const type = typeof typeRaw === "string" && typeRaw.trim() ? typeRaw.trim() : null;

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
      typeof sd.placement === "string" && sd.placement.trim() ? sd.placement.trim() : null,
    coverDetails: {
      id: -id,
      code: null,
      colorId: null,
      colorName: typeof sd.color === "string" ? sd.color : "",
      type,
      width: widthRaw != null && String(widthRaw).trim() ? String(widthRaw) : null,
      height: heightRaw != null && String(heightRaw).trim() ? String(heightRaw) : null,
      hasAdhesive: typeof sd.has_adhesive === "boolean" ? sd.has_adhesive : null,
      isInstitutional: typeof sd.is_institutional === "boolean" ? sd.is_institutional : null,
      displaySubmitterName: Boolean(sd.display_submitter_name),
      canChangeSubmitterName: false,
      description: typeof sd.description === "string" ? sd.description : "",
      datesSeen: datesSeenFromCoverSubmission(sd),
    },
    defaultImageUrl: resolveCoverSubmissionThumbnail(sd, contrib),
  };
}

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
      .map((row) => mapCoverSubmissionToAssociatedCover(row, markingId))
      .filter((x): x is AssociatedCover => x !== null);
  } catch {
    return [];
  }
}

export async function enrichAssociatedCoversWithDefaultImages(
  covers: AssociatedCover[],
): Promise<AssociatedCover[]> {
  if (covers.length === 0) return [];
  return Promise.all(
    covers.map(async (c) => {
      if (c.submissionDraftId != null) {
        if (c.defaultImageUrl) {
          return {
            ...c,
            defaultImageUrl: normalizeImageUrl(c.defaultImageUrl) ?? c.defaultImageUrl,
          };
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

export async function loadAssociatedCoversForMarking(
  markingId: number,
): Promise<MarkingCoversResult> {
  const { covers, error } = await getMarkingCovers(markingId);
  const approved = covers.filter((c) => c.reviewStatus === "approved");
  const enriched = await enrichAssociatedCoversWithDefaultImages(sortCoversEarliestFirst(approved));
  return { covers: enriched, error };
}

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
    // No answer is not a refusal: the decision may have been saved, and the
    // caller must not word it as "try again".
    return {
      ok: false,
      message: getApiErrorMessage(err, requestMessage()),
      uncertain: isUncertainWrite(err),
    };
  }
}

export async function postCoverMarkingResubmit(coverMarkingId: number): Promise<void> {
  await ensureCsrfToken();
  await apiClient.post(`/cover-markings/${coverMarkingId}/resubmit/`);
}
