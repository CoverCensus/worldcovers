import apiClient from "@/lib/api";
import { getActiveSiteInfo } from "@/services/site";
import type {
  AssociatedCover,
  AssociatedCoverDetails,
  AssociatedDateSeen,
  CoverMarkingLink,
  CoverMarkingReviewStatus,
  MarkingCitation,
  MarkingCitationReferenceWork,
  MarkingImage,
  MarkingRecord,
  MarkingRegion,
  MarkingTypeValue,
} from "./types";

const DEFAULT_SUBREGION_TIERS = ["COUNTY", "CITY"] as const;

export function toStr(v: unknown): string {
  if (v == null) return "";
  return String(v).trim();
}

export function toNumOrNull(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
}

export function toIdOrNull(v: unknown): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return toIdOrNull(o.id);
  }
  const n = parseInt(String(v), 10);
  return Number.isFinite(n) ? n : null;
}

export function decimalToString(v: unknown): string | null {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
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
  img: MarkingImage | string | null | undefined,
): string | null {
  if (img == null) return null;
  if (typeof img === "string") return img || null;
  return img.imageUrl ?? null;
}

export function mapImage(
  raw: unknown,
  options?: { requireIds?: boolean },
): MarkingImage | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const parsedImageId = toIdOrNull(o.image_id);
  const parsedSubjectId = toIdOrNull(o.subject_id);
  if (options?.requireIds && (parsedImageId == null || parsedSubjectId == null)) {
    return null;
  }
  const subjectTypeRaw = toStr(o.subject_type).toUpperCase();
  const subjectType: MarkingImage["subjectType"] =
    subjectTypeRaw === "COVER" ? "COVER" : "MARKING";
  return {
    imageId: parsedImageId ?? 0,
    subjectType,
    subjectId: parsedSubjectId ?? 0,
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

export function mapImageList(raw: unknown): MarkingImage[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => mapImage(item)).filter((x): x is MarkingImage => x !== null);
}

export function mapAssociatedDateSeen(raw: unknown): AssociatedDateSeen | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = toIdOrNull(o.id);
  const date = typeof o.date === "string" && o.date.trim() ? o.date : null;
  const dateYear = toNumOrNull(o.date_year ?? o.dateYear);
  const dateMonth = toNumOrNull(o.date_month ?? o.dateMonth);
  const dateDay = toNumOrNull(o.date_day ?? o.dateDay);
  if (id == null || (!date && dateYear == null && dateMonth == null && dateDay == null)) {
    return null;
  }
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

export function regionsDisplay(
  record: Pick<MarkingRecord, "regions" | "state">,
  subregionTiers?: readonly string[],
): string {
  const names = primaryRegions(record, subregionTiers)
    .map((r) => r.name.trim())
    .filter((n) => n !== "");
  return names.length > 0 ? names.join(", ") : record.state;
}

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
      o.vphc_provenance &&
      typeof o.vphc_provenance === "object" &&
      !Array.isArray(o.vphc_provenance)
        ? (o.vphc_provenance as Record<string, unknown>)
        : null,
  };
}

export function routingStateFromMarkingRecord(record: MarkingRecord | null): string {
  if (!record) return "";
  return (
    (record.stateAbbrev ?? "").trim() ||
    (record.state ?? "").trim() ||
    (record.regionName ?? "").trim()
  );
}

export function normalizeCoverMarkingReviewStatus(raw: unknown): CoverMarkingReviewStatus {
  const s = String(raw ?? "").toLowerCase();
  if (s === "pending" || s === "approved" || s === "rejected" || s === "needs_revision") return s;
  return "approved";
}

function mapAssociatedCoverDetails(raw: unknown): AssociatedCoverDetails | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = toIdOrNull(o.id);
  if (id == null) return null;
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

export function mapAssociatedCover(raw: unknown): AssociatedCover | null {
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
    placement: typeof o.placement === "string" && o.placement ? o.placement : null,
    contributorComment:
      typeof o.contributor_comment === "string"
        ? o.contributor_comment
        : typeof (o as { contributorComment?: string }).contributorComment === "string"
          ? (o as { contributorComment?: string }).contributorComment!
          : null,
    coverDetails: mapAssociatedCoverDetails(o.cover_details),
  };
}

export function mapCoverMarkingLink(raw: unknown): CoverMarkingLink | null {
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
