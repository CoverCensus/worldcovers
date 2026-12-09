import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Copy, Crop, ImagePlus, Info, Loader2, MessageSquare, Pencil, Plus, Recycle, Star, Trash2, Undo2, ZoomIn } from "lucide-react";
import { Navigation } from "@/components/Navigation";
import { MAIN_CONTENT_ID } from "@/components/SkipLink";
import { PageTitle } from "@/components/PageTitle";
import { LoadFailed } from "@/components/LoadFailed";
import { useConfirmDialog } from "@/hooks/useConfirmDialog";
import { prefersReducedMotion } from "@/lib/motion";
import { AdminEditLink } from "@/components/AdminEditLink";
import { Footer } from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
  type CarouselApi,
} from "@/components/ui/carousel";
import imageNotAvailable from "@/assets/image-not-available.svg";
import { ImageOrPlaceholder } from "@/components/ImageOrPlaceholder";
import { CropImageDialog } from "@/components/CropImageDialog";
import { RotateImageDialog } from "@/components/RotateImageDialog";
import { ImageCaptionDialog } from "@/components/ImageCaptionDialog";
import { EntryCitationsCard } from "@/components/entry-detail/EntryCitationsCard";
import { EntryRecordHistoryCard } from "@/components/entry-detail/EntryRecordHistoryCard";
import { RestoreVersionDialog } from "@/components/entry-detail/RestoreVersionDialog";
import {
  formatDateSeen,
  formatDatesSeenList,
  markingTypeLabel,
  yearFromCatalogDate,
} from "@/lib/catalogRecordDisplay";
import { dashboardHrefForTab } from "@/lib/dashboardParams";
import { coverTypeLabel as sharedCoverTypeLabel } from "@/lib/coverTypes";
import { catalogHref } from "@/lib/catalogParams";
import { noteLeavingMarking } from "@/lib/catalogCursor";
import { useCatalogNeighbours, type CatalogNeighbour } from "@/hooks/useCatalogNeighbours";
import { useMarkingRecord, useWarmMarking } from "@/hooks/useMarkingRecord";
import { useDelayedFlag } from "@/hooks/useDelayedFlag";
import { CatalogNeighbourNav } from "@/components/entry-detail/CatalogNeighbourNav";
import { buildMarkingFields } from "@/lib/markingFields";
import { useSiteInfo } from "@/hooks/useSiteInfo";
import { regionFieldLabel, resolveSiteBrand } from "@/services/site";
import { formatRateValue } from "@/lib/rateDisplay";
import { isTrueCircleShapeName } from "@/lib/shapeDisplay";
import { MarkingFieldsDisplay } from "@/components/MarkingFieldsDisplay";
import { ThumbnailImageActions } from "@/components/entry-detail/ThumbnailImageActions";
import { CoverFromImagePrompt } from "@/components/entry-detail/CoverFromImagePrompt";
import { ImageFigcaption } from "@/components/entry-detail/ImageFigcaption";
import { ImageZoomDialog } from "@/components/entry-detail/ImageZoomDialog";
import { PictureMat } from "@/components/entry-detail/PictureMat";
import { ADD_PICTURE_COPY, addPictureHref } from "@/lib/addPicture";
import { usePictureZoom } from "@/components/entry-detail/usePictureZoom";
import {
  coverLikeMarkingImages,
  isLastMarkingImage,
} from "@/lib/coverLikeMarkingImages";
import { imageActionState } from "@/lib/imageActionState";
import {
  countyDisplay,
  getMarkingById,
  getMarkingChangelog,
  getMarkingRestorePreview,
  getCoverSubmissionDraftsForMarking,
  loadAssociatedCoversForMarking,
  normalizeImageUrl,
  primaryRegions,
  regionsDisplay,
  removeMarking,
  reorderImages,
  restoreMarking,
  restoreMarkingVersion,
  rotateImage,
  updateImageCaption,
  updateMarkingReviewed,
  type AssociatedCover,
  type AssociatedDateSeen,
  type MarkingChangelogEvent,
  type MarkingImage,
  type MarkingRecord,
  deleteImage,
} from "@/services/markings";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { ENTRY_LABELS } from "@/labels/entry";
import { SUBMISSION_LABELS } from "@/labels/submission";
import { useAuth } from "@/hooks/useAuth";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { readVphcProvenance } from "@/lib/vphcProvenance";
import { earliestDateSeen } from "@/lib/associatedCoverSort";
import { VphcProvenanceCard } from "@/components/VphcProvenanceCard";
import { getTenuresForPostOffice, type PostmasterTenure } from "@/services/postmasters";
import { PostmastersCard } from "@/components/PostmastersCard";

type GalleryImage = {
  imageUrl: string | null;
  originalFilename?: string;
  /**
   * Subject label shown in the upper-left tag stack: "Cover" when the image
   * is attached to an associated cover (subject_type=COVER), otherwise the
   * marking's type label (Townmark / Ratemark / Auxmark) since
   * subject_type=MARKING images belong to the marking itself.
   */
  subjectLabel: string;
  isDefault: boolean;
  isTracing: boolean;
  /**
   * Backing image_id (Image.image_id) used by the editor reorder controls
   * to call PATCH /api/v2/images/{id}/. null only on the synthetic
   * "image not available" placeholder slide.
   */
  imageId: number | null;
  /** Caption (Image.image_description); empty shows none. */
  description?: string;
  /** Stored pixel size; 0 when unknown. Reserves the picture's space before it loads (T129). */
  width?: number;
  height?: number;
};

const EMPTY = "-";
/** Shown by the covers card when its load threw; the card adds "Try again". */
const COVERS_LOAD_FAILED = "Could not load covers.";
/** The history load failed (as opposed to "no history kept for this record"). */
const HISTORY_LOAD_FAILED = "Unable to load record history.";

/**
 * False only when the router says this is the first entry of the session, where going back
 * would leave the site. React Router numbers its entries in history.state; without that
 * number (a memory router in tests) the answer is yes.
 */
function hasEntryBehind(): boolean {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx;
  return typeof idx !== "number" || idx > 0;
}

function dimensionsDisplay(record: MarkingRecord): string {
  const w = record.width?.trim() ?? "";
  const h = record.height?.trim() ?? "";

  // True circle-family shapes display as diameter, not WxH. Must run BEFORE the
  // sizeDisplay branch because the API serializer always populates
  // size_display as "WxH" (see common/api/v2/serializers.py
  // get_size_display); deferring this check would surface "28x28 mm" for
  // circles instead of "28 mm diameter" and disagree with the Search card.
  if (!record.isManuscript && isTrueCircleShapeName(record.shapeName)) {
    const d = w || h;
    if (d) return `${d} mm diameter`;
    return "";
  }
  if (record.sizeDisplay && record.sizeDisplay.trim()) {
    return record.sizeDisplay.trim().includes("mm")
      ? record.sizeDisplay.trim()
      : `${record.sizeDisplay.trim()} mm`;
  }
  if (w && h) return `${w}x${h} mm`;
  if (w) return `${w} mm`;
  if (h) return `${h} mm`;
  return "";
}

function coverDimensionsDisplay(width: string | null, height: string | null): string {
  const w = (width ?? "").trim();
  const h = (height ?? "").trim();
  if (w && h) return `${w}x${h} mm`;
  if (w) return `${w} mm`;
  if (h) return `${h} mm`;
  return EMPTY;
}

function coverTypeLabel(t: string | null): string {
  return sharedCoverTypeLabel(t) || EMPTY;
}

function formatCoverDate(d: AssociatedDateSeen): string {
  return formatDateSeen(d.date, d.granularity, {
    dateYear: d.dateYear,
    dateMonth: d.dateMonth,
    dateDay: d.dateDay,
  }) || d.date || "";
}

/** The cover's earliest observation, at its own precision, for the caption under its thumbnail. */
function associatedCoverEarliestDisplay(c: AssociatedCover["coverDetails"]): string {
  const earliest = c ? earliestDateSeen(c.datesSeen) : null;
  return earliest ? formatCoverDate(earliest) : "";
}

function associatedCoverDatesDisplay(
  c: AssociatedCover["coverDetails"],
): string {
  if (!c || c.datesSeen.length === 0) return EMPTY;
  const parts = c.datesSeen.map(formatCoverDate).filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : EMPTY;
}

/** Preview fields for an associated cover (matches Catalog Search card layout). */
function AssociatedCoverPreviewFields({ cover }: { cover: AssociatedCover }) {
  const c = cover.coverDetails;
  const typeText = coverTypeLabel(c?.type ?? null) || EMPTY;
  // The cover's own date is the per-cover evidence the marking's range is built
  // from, so it gets its own line at the foot of the card rather than a cell in
  // the grid -- see the "Dates seen" footer below.
  const dateText = associatedCoverDatesDisplay(c);
  const hasDate = Boolean(dateText) && dateText !== EMPTY;
  return (
    <>
    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
      <div className="min-w-0">
        <dt className="inline text-muted-foreground">Type:</dt>{" "}
        <dd className="inline text-foreground break-words">{typeText}</dd>
      </div>
      {cover.isBackstamp && (
        <div className="min-w-0">
          <dt className="inline text-muted-foreground">Backstamp:</dt>{" "}
          <dd className="inline text-foreground break-words">Yes</dd>
        </div>
      )}
      {c?.isInstitutional === true && (
        <div className="min-w-0">
          <dt className="inline text-muted-foreground">Institutional Ownership:</dt>{" "}
          <dd className="inline text-foreground break-words">Yes</dd>
        </div>
      )}
    </dl>
    {hasDate && (
      <p className="mt-3 pt-2 border-t border-border/60 text-sm text-muted-foreground break-words">
        Dates seen: {dateText}
      </p>
    )}
    </>
  );
}

function buildGalleryImages(record: MarkingRecord): GalleryImage[] {
  const typeLabel = markingTypeLabel(record.type) || "Marking";
  return record.images.map((img: MarkingImage) => ({
    imageUrl: normalizeImageUrl(img.imageUrl),
    originalFilename: img.originalFilename || undefined,
    subjectLabel: img.subjectType === "COVER" ? "Cover" : typeLabel,
    // display_order=0 is the canonical "default" slot -- matches the editor
    // tooling on SubmissionDetail.tsx where displayOrder===0 is what gets
    // labeled "Default" / "Set default".
    isDefault: img.displayOrder === 0,
    isTracing: img.subjectType === "MARKING" && img.isTracing,
    imageId: img.imageId > 0 ? img.imageId : null,
    description: img.imageDescription,
    width: img.imageWidth,
    height: img.imageHeight,
  }));
}

/** "TOWN, Region" as the page heading shows it, or "" when the record names neither. */
function markingPlaceName(record: MarkingRecord, subregionTiers: Parameters<typeof primaryRegions>[1]): string {
  const region =
    primaryRegions(record, subregionTiers)
      .map((r) => r.name)
      .join(" / ") || record.state;
  return [record.town, region].filter((part) => part && part.trim()).join(", ");
}

function coverLinkReviewBadgeLabel(cover: AssociatedCover): string {
  if (cover.submissionDraftId != null) {
    const st = (cover.submissionStatus ?? "draft").toLowerCase();
    if (st === "draft") return "Draft - not yet submitted";
    if (st === "needs_revision") return "Needs revision";
    if (st === "pending") return "Pending review";
    return st.charAt(0).toUpperCase() + st.slice(1);
  }
  switch (cover.reviewStatus) {
    case "pending":
      return "Pending review";
    case "needs_revision":
      return "Needs revision";
    case "rejected":
      return "Rejected";
    default:
      return "Approved";
  }
}

function associatedCoverShowsStatusBadge(cover: AssociatedCover): boolean {
  if (cover.submissionDraftId != null) return true;
  return cover.reviewStatus !== "approved";
}

const RecordDetail = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuth();
  const brand = resolveSiteBrand(useSiteInfo());
  const { toast } = useToast();
  const { id } = useParams();
  const [api, setApi] = useState<CarouselApi>();
  const [current, setCurrent] = useState(0);
  const [associatedCovers, setAssociatedCovers] = useState<AssociatedCover[]>([]);
  // Trello T92: the signed-in user's own unsubmitted cover drafts for this
  // marking (a cover-like upload moved off a Marking edit, or a draft saved
  // from Submit New Cover). Listed under Associated Covers so the owner can
  // find and finish them; never counted, never fetched for anonymous visitors,
  // and the API only ever returns the caller's own rows.
  const [ownCoverDrafts, setOwnCoverDrafts] = useState<AssociatedCover[]>([]);
  const { confirm: askFirst, dialog: confirmDialog } = useConfirmDialog();
  const [coversLoadError, setCoversLoadError] = useState<string | null>(null);
  // A picture action that failed, shown with the pictures until dismissed.
  const [pictureActionError, setPictureActionError] = useState<string | null>(null);
  // "Associated Covers (0) - No covers linked" must not show before the answer
  // is in (Trello T136), so the card starts in a loading state.
  const [coversLoading, setCoversLoading] = useState(true);
  const [coversReloadKey, setCoversReloadKey] = useState(0);
  const coversHeadingRef = useRef<HTMLHeadingElement>(null);
  const [historyEvents, setHistoryEvents] = useState<MarkingChangelogEvent[]>([]);
  // Starts true for the same reason: no "No audit events" before the first answer.
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [postmasterTenures, setPostmasterTenures] = useState<PostmasterTenure[]>([]);
  // Disables the editor's reorder buttons while a PATCH round-trip is in
  // flight. Without this an editor can fire two overlapping reorders before
  // the first one resolves, producing inconsistent display_order values.
  const [reorderingImages, setReorderingImages] = useState(false);
  // Remove/restore (recycle bin) controls -- only rendered when the backend
  // reports record.canRemove (superuser or responsible editor).
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removeReason, setRemoveReason] = useState("");
  const [removing, setRemoving] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoring, setRestoring] = useState(false);
  // Version an editor is about to restore the marking to (Trello T74).
  const [restoreVersionNo, setRestoreVersionNo] = useState<number | null>(null);
  // Image whose marking an editor is cropping out of a whole-cover scan (#77).
  const [cropImageTarget, setCropImageTarget] = useState<MarkingImage | null>(null);
  // Image an editor is turning a quarter at a time (Trello T66).
  const [rotateImageTarget, setRotateImageTarget] = useState<MarkingImage | null>(null);
  const [captionImageTarget, setCaptionImageTarget] = useState<MarkingImage | null>(null);
  // Bumped after an action that writes history, so the panel refetches.
  const [historyReloadKey, setHistoryReloadKey] = useState(0);
  // issues.md 167 / Trello T37: create a cover from a marking image.
  // Own busy/error pair rather than sharing the move-to-cover one: they are
  // two independent dialogs, and shared state lets a failure in one surface
  // in the other.
  const [savingReviewed, setSavingReviewed] = useState(false);
  const [deletingImageId, setDeletingImageId] = useState<number | null>(null);

  const markingId = id ? parseInt(String(id).replace(/^api-/, ""), 10) : null;
  const locationState = location.state as {
    fromDashboard?: boolean;
    dashboardTab?: "submissions" | "editor";
    /** Set by the catalog's own links: the list is the history entry before this one. */
    fromSearch?: boolean;
    /** Which Previous/Next control the viewer used to get here (Trello T95). */
    focus?: "previous" | "next";
  } | null;
  const fromDashboard = locationState?.fromDashboard === true;
  const fromCatalogList = locationState?.fromSearch === true;
  const dashboardTab = locationState?.dashboardTab;
  // Trello T95: Previous/Next through the catalog list this record was
  // opened from; null when there is no list context (new tab, deep link) and
  // never for a record opened from the Dashboard, whose Back goes there.
  const neighbours = useCatalogNeighbours(fromDashboard ? null : markingId);

  // Trello T135: the Marking is read through the query cache, and the Markings on either side
  // are fetched ahead, so Previous and Next usually open at once. `setRecord` writes the cache,
  // which keeps every in-place update below (reorder, confirm, restore) as it was.
  const validMarkingId = markingId != null && Number.isInteger(markingId) && markingId > 0;
  const { record, loading, loadFailed, refreshFailed, refreshing, refresh, setRecord } = useMarkingRecord(
    validMarkingId ? markingId : null,
  );
  useWarmMarking(neighbours?.previous?.id ?? null);
  useWarmMarking(neighbours?.next?.id ?? null);
  // No spinner for a wait under 300 ms; the page frame stays up either way.
  const showLoader = useDelayedFlag(loading);
  const error = !validMarkingId ? "Invalid record ID" : loadFailed ? "Failed to load record" : null;

  // The gallery and the words for its pictures (Trello T135): described by what the record
  // knows, never by a file name. The zoom view steps through the same list.
  const galleryImages = useMemo(() => (record ? buildGalleryImages(record) : []), [record]);
  const typeLabel = record ? markingTypeLabel(record.type) || "Townmark" : "";
  const placeName = record ? markingPlaceName(record, brand.subregionTiers) : "";
  const zoom = usePictureZoom(
    galleryImages,
    (slide) => ({
      what: slide.subjectLabel === "Cover" ? `Cover with the ${typeLabel.toLowerCase()}` : typeLabel,
      place: placeName,
    }),
    (slide) => api?.scrollTo(slide, true),
  );

  // Tell the catalog, should it be the next page shown, that the viewer comes from a Marking.
  useEffect(() => noteLeavingMarking, []);

  // After Previous or Next the pressed control takes focus again, and its name has not
  // changed, so a screen-reader user would not hear that the record did. Said once, in a
  // region that is on the page before the words are; not on a first open.
  const arrivedByStep = locationState?.focus != null;
  const [stepAnnouncement, setStepAnnouncement] = useState("");
  const loadedId = record?.id ?? null;
  useEffect(() => {
    if (!arrivedByStep || loadedId == null) return;
    setStepAnnouncement(`Now showing ${placeName || typeLabel}`);
    // Once per record: the words are fixed when the record arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arrivedByStep, loadedId]);

  // Editors see the Record History panel; everyone else doesn't even fire the
  // changelog request. Mirrors the same role gate used for the destructive
  // Delete buttons further down so a single role-string change can't desync
  // the two surfaces. user is `null` while we're still resolving auth, so
  // wait for that to settle before deciding.
  const canViewHistory = useMemo(() => {
    if (!user) return false;
    return (
      user.role === "editor" ||
      user.role === "administrator" ||
      user.is_superuser === true
    );
  }, [user]);


  // Fetcher extracted so both the initial mount and post-edit navigation
  // returns can refresh the cover list without duplicating request logic.
  useEffect(() => {
    if (markingId == null || Number.isNaN(markingId)) {
      setAssociatedCovers([]);
      setOwnCoverDrafts([]);
      setCoversLoadError(null);
      setCoversLoading(false);
      return;
    }
    let cancelled = false;
    const viewerId = user?.id;
    // A new marking (or a sign-out) must not show the previous one's drafts
    // while the fetch below is in flight.
    setOwnCoverDrafts([]);
    setCoversLoading(true);
    void (async () => {
      let rows: AssociatedCover[] = [];
      let coversErr: string | null = null;
      try {
        ({ covers: rows, error: coversErr } = await loadAssociatedCoversForMarking(markingId));
      } catch {
        coversErr = COVERS_LOAD_FAILED;
      }
      if (cancelled) return;
      setCoversLoadError(coversErr);
      setAssociatedCovers(rows);
      setCoversLoading(false);
      // Own drafts ride behind the approved list so the public panel never
      // waits on them; `cancelled` keeps a stale answer off a newer page.
      const drafts = viewerId != null ? await getCoverSubmissionDraftsForMarking(markingId) : [];
      if (cancelled) return;
      setOwnCoverDrafts(drafts);
    })();
    return () => {
      cancelled = true;
    };
  }, [markingId, user?.id, location.pathname, location.search, coversReloadKey]);

  // Editor-class test, hoisted above the component's early returns so the
  // hooks below it never run conditionally. `isStaff` further down is an alias
  // of this, so the two cannot drift.
  const userIsStaff =
    !!user &&
    (user.role === "editor" ||
      user.role === "administrator" ||
      user.is_superuser === true);

  // Depend on the primitive, not on `record`: the record is a fresh object on
  // every refresh, so depending on the object would refetch after each one.
  const recordPostOfficeId = record?.postOfficeId ?? null;

  // Postmasters who served this office (#125). Public, and it depends on the
  // primitive rather than on `record` for the reason above. There is no loading state on purpose: outside VA/WV
  // no office has postmasters, so a spinner would flash and vanish on almost
  // every page view. Late-appearing content beats a phantom card.
  useEffect(() => {
    if (recordPostOfficeId == null) {
      setPostmasterTenures([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const tenures = await getTenuresForPostOffice(recordPostOfficeId);
        if (!cancelled) setPostmasterTenures(tenures);
      } catch {
        // Supplementary context, never a page failure: on a miss the card
        // simply does not appear. Clearing rather than keeping the last good
        // list is deliberate -- this only re-runs when the office CHANGES, so
        // holding stale rows would show one town's postmasters under another
        // town's marking.
        if (!cancelled) setPostmasterTenures([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [recordPostOfficeId]);

  // Record History (audit trail). Only fires for editor-class users since the
  // backend `markings/{id}/changelog/` endpoint requires
  // `_user_is_responsible_for_marking` (assigned region OR superuser). For
  // unauthorized users the call returns null (see getMarkingChangelog), which
  // we surface as an empty-state message inside the panel instead of crashing
  // the page.
  useEffect(() => {
    if (markingId == null || Number.isNaN(markingId)) {
      setHistoryEvents([]);
      setHistoryError(null);
      setHistoryLoading(false);
      return;
    }
    if (!canViewHistory) {
      setHistoryEvents([]);
      setHistoryError(null);
      setHistoryLoading(false);
      return;
    }
    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError(null);
    setHistoryExpanded(false);
    getMarkingChangelog(markingId)
      .then((data) => {
        if (cancelled) return;
        if (!data) {
          setHistoryEvents([]);
          setHistoryError(
            "Direct import from catalog",
          );
          return;
        }
        setHistoryEvents(Array.isArray(data.events) ? data.events : []);
      })
      .catch(() => {
        if (cancelled) return;
        setHistoryEvents([]);
        setHistoryError(HISTORY_LOAD_FAILED);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [markingId, canViewHistory, historyReloadKey]);

  useEffect(() => {
    if (!api) return;
    setCurrent(api.selectedScrollSnap());
    const onSelect = () => setCurrent(api.selectedScrollSnap());
    api.on("select", onSelect);
    return () => {
      api.off("select", onSelect);
    };
  }, [api]);

  /**
   * Apply a new ordering to the marking's images. Optimistically rewrites
   * `record.images` so the UI re-renders immediately, fires parallel PATCHes
   * to /api/v2/images/{id}/, and refetches the marking on completion to
   * reconcile any drift (e.g. if a concurrent edit changed display_order).
   * Used by the "Move up", "Move down", and "Set as default" controls.
   */
  const applyImageOrder = async (newImages: MarkingImage[]) => {
    if (markingId == null || Number.isNaN(markingId)) return;
    if (newImages.length === 0) return;
    setReorderingImages(true);
    setRecord((prev) =>
      prev
        ? {
            ...prev,
            images: newImages.map((img, idx) => ({
              ...img,
              displayOrder: idx,
            })),
            mainImage: newImages[0] ?? null,
            secondImage: newImages[1] ?? null,
          }
        : prev,
    );
    try {
      const ok = await reorderImages(
        newImages.map((img) => img.imageId).filter((id) => id > 0),
      );
      if (!ok) {
        toast({
          title: "Reorder failed",
          description:
            "Could not save the new image order. Refreshing from the server.",
          variant: "destructive",
        });
      }
      const refreshed = await getMarkingById(markingId);
      if (refreshed) setRecord(refreshed);
    } finally {
      setReorderingImages(false);
    }
  };

  const moveImageBy = (index: number, offset: -1 | 1) => {
    if (!record) return;
    const target = index + offset;
    if (target < 0 || target >= record.images.length) return;
    const next = record.images.slice();
    [next[index], next[target]] = [next[target], next[index]];
    void applyImageOrder(next);
  };

  const setImageAsDefault = (index: number) => {
    if (!record) return;
    if (index <= 0 || index >= record.images.length) return;
    const next = record.images.slice();
    const [picked] = next.splice(index, 1);
    next.unshift(picked);
    setCurrent(0);
    void applyImageOrder(next);
  };

  // Issue #87: this used to send everyone to /search, so an editor who opened a
  // record from their review queue was dumped into catalog search. When they
  // arrived from the dashboard, go back to the dashboard view they left.
  const handleBack = () => {
    if (fromDashboard) navigate(dashboardHrefForTab(dashboardTab ?? "editor"));
    // Trello T135: opened from the list, so the list is one step back in history. Going back,
    // rather than forward to it, means the browser's own Back does not then re-enter this
    // Marking, and the list comes back at its scroll position.
    else if (fromCatalogList && hasEntryBehind()) navigate(-1);
    // Opened directly (a new tab, a pasted address). Not a plain "/search": a bare path would
    // clear the filters, sort and page the viewer last had.
    else navigate(catalogHref());
  };
  const backLabel = fromDashboard ? "Back to Dashboard" : "Back to catalog";
  const stepToNeighbour = (neighbour: CatalogNeighbour, direction: "previous" | "next") => {
    neighbours?.step(neighbour);
    // Trello T135: a step replaces this history entry, so however many Markings the viewer
    // walks through, one Back returns to the list (at the row `step` just remembered).
    // The page remounts per record (EntryDetail keys it by id), so the control
    // that was pressed is told to take focus again on the new page.
    navigate(`/record/${neighbour.id}`, {
      replace: true,
      state: { fromSearch: fromCatalogList, focus: direction },
    });
  };

  // Back and Previous/Next: the same elements, in the same place, while a Marking loads and
  // once it is shown, so React keeps them (and keyboard focus on them) across the wait.
  const topBar = (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <Button variant="ghost" size="lg" onClick={handleBack} className="-ml-4 px-4 text-base [&_svg]:size-5">
        <ArrowLeft aria-hidden="true" />
        {backLabel}
      </Button>
      <CatalogNeighbourNav
        neighbours={neighbours}
        onStep={stepToNeighbour}
        focus={locationState?.focus ?? null}
      />
      <span role="status" className="sr-only">{stepAnnouncement}</span>
    </div>
  );

  if (loading) {
    // Trello T135: the page frame stays on screen while the Marking loads. The wrappers mirror
    // the loaded page below one for one, which is what lets React keep `topBar` mounted.
    return (
      <div className="min-h-screen flex flex-col">
        <Navigation />
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="focus:outline-none flex-1 bg-background">
          <div className="max-w-7xl mx-auto px-4 pb-8 pt-3 sm:px-6 lg:px-8">
            <div className="mb-6 flex items-start justify-between gap-4">
              <div className="flex flex-col items-start gap-1">
                {topBar}
                <p role="status" className="mt-6 flex min-h-10 items-center gap-2 text-base text-muted-foreground">
                  {showLoader && (
                    <>
                      <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                      Loading marking...
                    </>
                  )}
                </p>
              </div>
            </div>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  if (error || !record) {
    return (
      <div className="min-h-screen flex flex-col">
        <Navigation />
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="focus:outline-none flex-1 flex flex-col items-center justify-center gap-4">
          <p className="text-muted-foreground">{error || "Record not found"}</p>
          <Button variant="outline" size="lg" onClick={handleBack}>{backLabel}</Button>
        </main>
        <Footer />
      </div>
    );
  }

  // Comment-for-editor and editor feedback come straight off the marking's
  // approved Submission. The backend returns "" unless the viewer is that
  // contributor or an editor, so a non-empty string is already authorized to show.
  const commentForEditor = record.commentForEditor?.trim() ?? "";
  const editorFeedback = record.editorFeedback?.trim() ?? "";
  // Issue #110. The ingest's "[VPHC: ...]" markers used to ride along in `desc`
  // and render publicly; they are now stripped on approval, so this card is the
  // only place the doubt is visible on a catalog record. Same gating as the two
  // above -- the backend returns null unless the viewer is an editor or the
  // contributor, so a non-null value is already authorised to show.
  // readVphcProvenance reads `.vphc` off a whole submitted_data blob; the
  // serializer hands back just that inner object, so re-wrap it rather than
  // duplicating the reader.
  const vphcProvenance = record.vphcProvenance
    ? readVphcProvenance({ vphc: record.vphcProvenance })
    : null;
  const submitterName = record.submitterName?.trim() ?? "";

  const openEditForm = (href: string) =>
    navigate(href, {
      state: {
        from: location.pathname + location.search,
        fromSearch: location.state?.fromSearch,
        fromDashboard,
        dashboardTab,
        fromDashboardViaDetail: !!fromDashboard,
        mode: "suggestion",
      },
    });
  const goEdit = () => openEditForm(`/edit/${record.id}?mode=suggestion`);
  // Trello T145: the same edit form, showing only the picture step.
  const goAddPicture = () => openEditForm(addPictureHref(record.id));

  // Create Similar (Trello T44): a NEW submission prefilled from this marking.
  const goCreateSimilar = () =>
    navigate(`/contribute?copy=${record.id}`, {
      state: { from: location.pathname + location.search },
    });

  // Re-pull the marking after a remove/restore so the buttons toggle in place
  // and the recycle-bin banner appears/disappears. Reuses the same loader the
  // page mounts with and refreshes after image edits. The editor/superuser
  // retrieve override (backend B1) keeps the page loadable once removed.
  const refetchRecord = async () => {
    if (markingId == null || Number.isNaN(markingId)) return;
    const refreshed = await getMarkingById(markingId);
    if (refreshed) setRecord(refreshed);
  };

  const handleDeleteImage = async (index: number) => {
    if (!record) return;
    const image = record.images[index];
    if (!image || image.imageId <= 0) return;
    // Worded buttons in the page's own dialog, as on a Cover (Trello T137);
    // this was the last browser OK / Cancel box.
    const confirmed = await askFirst({
      title: `Delete picture ${index + 1} from this Marking?`,
      description: image.originalFilename
        ? `"${image.originalFilename}" is removed from this Marking. This cannot be undone.`
        : "The picture is removed from this Marking. This cannot be undone.",
      confirmLabel: "Delete picture",
      cancelLabel: "Keep picture",
    });
    if (!confirmed) return;
    setDeletingImageId(image.imageId);
    setPictureActionError(null);
    try {
      const res = await deleteImage(image.imageId);
      if (res.ok) {
        toast({ title: "Image deleted" });
        await refetchRecord();
        setCurrent((prev) => Math.max(0, Math.min(prev, record.images.length - 2)));
      } else {
        // Said beside the pictures and kept there (Trello T136): the dialog
        // that asked has closed by now, and a toast was the only place.
        setPictureActionError(
          `Picture ${index + 1} was not deleted. ${"message" in res ? res.message : "Try again."}`,
        );
      }
    } finally {
      setDeletingImageId(null);
    }
  };

  // State-editor "reviewed/confirmed" toggle (Issue #22). Optimistically reflect
  // the new value, persist, then re-pull so the displayed state matches the
  // server (and reverts if the editor wasn't authorized for this region).
  const handleReviewedToggle = async (next: boolean) => {
    if (!record || savingReviewed) return;
    setSavingReviewed(true);
    const ok = await updateMarkingReviewed(record.id, next);
    if (ok) {
      setRecord({ ...record, isReviewed: next });
      toast({ title: next ? "Marking confirmed" : "Confirmation undone" });
    } else {
      toast({
        title: "Could not update review status",
        description: "You may not be the state editor for this record.",
        variant: "destructive",
      });
      await refetchRecord();
    }
    setSavingReviewed(false);
  };

  const handleRemoveConfirm = async () => {
    if (!record) return;
    setRemoving(true);
    try {
      const res = await removeMarking(record.id, removeReason.trim() || undefined);
      if (res.ok) {
        toast({ title: "Marking removed" });
        setRemoveOpen(false);
        setRemoveReason("");
        await refetchRecord();
      } else {
        toast({
          title: "Could not remove",
          description: "message" in res ? res.message : "Could not remove marking.",
          variant: "destructive",
        });
      }
    } finally {
      setRemoving(false);
    }
  };

  const handleRestoreConfirm = async () => {
    if (!record) return;
    setRestoring(true);
    try {
      const res = await restoreMarking(record.id);
      if (res.ok) {
        toast({ title: "Marking restored" });
        setRestoreOpen(false);
        await refetchRecord();
      } else {
        toast({
          title: "Could not restore",
          description: "message" in res ? res.message : "Could not restore marking.",
          variant: "destructive",
        });
      }
    } finally {
      setRestoring(false);
    }
  };

  const dimensionsValue = dimensionsDisplay(record) || EMPTY;
  const earliestValue = formatDateSeen(record.earliestSeen, record.earliestSeenGranularity);
  const latestValue = formatDateSeen(record.latestSeen, record.latestSeenGranularity);
  const earliestSeenTo =
    record.earliestSeenCoverId != null
      ? `/record/${record.id}/cover/${record.earliestSeenCoverId}`
      : undefined;
  const latestSeenTo =
    record.latestSeenCoverId != null
      ? `/record/${record.id}/cover/${record.latestSeenCoverId}`
      : undefined;
  // Issue #122: the row is shown only where it still adds something beyond the
  // Earliest/Latest rows above it, so it collapses on ~93% of markings.
  const datesSeenValue = formatDatesSeenList(record.datesSeen, [
    earliestValue,
    latestValue,
  ]);
  // Opens the Postmasters card on whoever was serving when this was struck
  // (#125). Earliest Seen is the marking's own date and is present on 98% of
  // the markings that have postmasters at all; without it the card falls back
  // to the earliest terms.
  const earliestSeenYear = Number(yearFromCatalogDate(record.earliestSeen));
  const postmasterFocusYear = Number.isFinite(earliestSeenYear)
    ? earliestSeenYear
    : null;
  const impressionValue =
    record.impression && record.impression.trim().toLowerCase() !== "normal"
      ? record.impression
      : "";
  // Same test as `userIsStaff` above, which had to be hoisted for the sibling
  // -markings hook; aliased rather than recomputed so the two cannot drift.
  const isStaff = userIsStaff;

  // Images on this marking whose shape reads as a whole cover. Reuses the
  // upload-form classifier over stored dimensions rather than a second
  // heuristic (issues.md 167 / Trello T37).
  const coverLikeImages = coverLikeMarkingImages(record.images);


  // Field order and visibility rules live in buildMarkingFields so
  // SubmissionDetail renders the same sequence.
  const detailRows = buildMarkingFields(
    {
      type: record.type,
      isManuscript: record.isManuscript,
      state: regionsDisplay(record, brand.subregionTiers),
      crossListedPreStatehood: record.crossListedPreStatehood,
      // Each primary Region becomes a chip linking to a region-filtered search.
      regionTags: primaryRegions(record, brand.subregionTiers).map((r) => ({
        label: r.name,
        to: `/search?state=${encodeURIComponent(r.name)}`,
      })),
      county: countyDisplay(record, brand.subregionTiers),
      town: record.town,
      postOfficeId: record.postOfficeId,
      inscriptionTxt: record.inscriptionTxt,
      earliestSeen: earliestValue,
      earliestSeenTo,
      latestSeen: latestValue,
      latestSeenTo,
      datesSeen: datesSeenValue,
      shapeName: record.shapeName,
      rateValFormatted: formatRateValue(record.rateVal, brand.rateUnit),
      dateFmt: record.dateFmt,
      impression: impressionValue,
      isIrreg: record.isIrreg,
      colorName: record.colorName,
      colorHex: record.colorHex,
      letteringName: record.letteringName,
      dimensions: dimensionsValue,
      catalogTxt: record.catalogTxt,
      code: record.code,
    },
    { isStaff, regionLabel: regionFieldLabel(brand) },
  );

  // PoC second pass: the page is titled with the marking itself (place, then the wording), with
  // one line that sums it up. Every part is a value the facts list below already shows.
  const headingPlace = placeName || typeLabel;
  const headingWording = record.inscriptionTxt.trim();
  const summaryFacts = [
    // Shape names carry their catalog code first ("SL - Straight Line"); the summary drops it.
    record.isManuscript ? "Manuscript" : record.shapeName.replace(/^[A-Z]+\s+-\s+/, ""),
    dimensionsDisplay(record),
    record.colorName ? record.colorName.toLowerCase() : "",
  ].filter((part) => part && part.trim());
  const summarySeen =
    earliestValue && latestValue && earliestValue !== latestValue
      ? `Seen ${earliestValue} to ${latestValue}.`
      : earliestValue
        ? `Seen ${earliestValue}.`
        : "";
  const summaryLine = [summaryFacts.length ? `${summaryFacts.join(", ")}.` : "", summarySeen]
    .filter(Boolean)
    .join(" ");

  const coverCount = associatedCovers.length;
  // Approved links first, then the viewer's own drafts (T92); the count above
  // stays the public number.
  const coverRows = ownCoverDrafts.length > 0 ? [...associatedCovers, ...ownCoverDrafts] : associatedCovers;
  // Unauthenticated visitors clicking a write-action button get bounced to
  // /auth with `from` state so the auth page can return them here after
  // login. Matches the pattern used in App.tsx for protected routes.
  const requireAuth = (): boolean => {
    if (user) return true;
    navigate("/auth", { state: { from: location } });
    return false;
  };
  /**
   * "Create cover from this image" -- Ian, 2026-09-21:
   *
   *   "change the 'move to cover' icon to 'Create cover from this image' then
   *    it takes the cover image, opens Create New Cover and puts the image in
   *    for the submitter to fill in the form and submit the cover"
   *
   * Reuses the ordinary Submit New Cover route rather than a bespoke dialog,
   * so the cover goes through the same submission and review path as any
   * other. The image travels in router state, and CoverEdit turns it back into
   * an upload on arrival.
   */
  const openCreateCoverFromImage = (image: MarkingImage) => {
    if (!requireAuth()) return;
    navigate(`/record/${markingId}/cover/new`, {
      state: {
        from: location.pathname + location.search,
        sourceMarkingImage: {
          imageId: image.imageId,
          imageUrl: image.imageUrl,
          originalFilename: image.originalFilename,
          storageFilename: image.storageFilename,
        },
      },
    });
  };

  const openNewCoverDialog = () => {
    if (!requireAuth()) return;
    navigate(`/record/${markingId}/cover/new`, {
      state: { from: location.pathname + location.search },
    });
  };




  // Where an associated cover card leads: the cover page, or the draft's edit form.
  const coverViewHref = (cover: AssociatedCover): string | null => {
    if (markingId == null) return null;
    if (cover.submissionDraftId != null) {
      return `/record/${markingId}/cover/new?edit=${cover.submissionDraftId}`;
    }
    const coverId = cover.coverDetails?.id;
    if (coverId == null || coverId < 0) return null;
    return `/record/${markingId}/cover/${coverId}`;
  };

  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="focus:outline-none flex-1 bg-background">
        <div className="max-w-7xl mx-auto px-4 pb-8 pt-3 sm:px-6 lg:px-8">
          <div className="mb-6 flex items-start justify-between gap-4">
            <div className="flex flex-col items-start gap-1">
              {topBar}
              <p className="mt-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Marking{typeLabel ? ` - ${typeLabel}` : ""}
              </p>
              <PageTitle title={`${headingPlace} - Marking`} />
              <h1 className="font-heading text-3xl font-semibold leading-tight text-foreground sm:text-[2.35rem]">
                {headingPlace}
              </h1>
              {headingWording && (
                <p className="whitespace-pre-line text-xl font-semibold text-foreground">
                  &quot;{headingWording}&quot;
                </p>
              )}
              {summaryLine && <p className="text-base text-muted-foreground">{summaryLine}</p>}
              <span aria-hidden="true" className="mt-2 block h-[3px] w-12 bg-[hsl(var(--brand-gold))]" />
            </div>
            {!record.isRemoved && (
              <AdminEditLink user={user} kind="marking" recordId={record.id} />
            )}
          </div>

          {/* Trello T135: the record on screen is a copy loaded earlier and the last attempt to
              refresh it failed. Said in one line; the region is always here, so the words are
              announced when they appear. A record the server says is gone never reaches here. */}
          <div role="status">
            {refreshFailed && (
              <p className="mb-6 flex flex-wrap items-center gap-3 rounded-md border border-border bg-muted/40 px-4 py-3 text-sm text-foreground">
                Could not refresh this record; showing the copy loaded earlier.
                <Button type="button" variant="outline" size="sm" aria-disabled={refreshing} onClick={() => !refreshing && refresh()}>
                  {refreshing ? "Retrying..." : "Retry"}
                </Button>
              </p>
            )}
          </div>

          {/* State-editor review control (Issue #22). Sits directly under the
              "Marking" heading and above the image/details columns so it reads
              the same on desktop and mobile. Only shown to editors/admins
              (isStaff) on non-removed markings; the backend independently
              enforces that the editor is responsible for this record's region.
              Two states, both driven by record.isReviewed:
                false -> "Marking listing not confirmed" + [Confirm]
                true  -> "Marking confirmed" + [Undo confirmation]
              Both buttons call handleReviewedToggle, which keeps the existing
              save, toast and refetch-on-failure behavior. */}
          {isStaff && !record.isRemoved && (
            <div
              className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-md border bg-muted/40 px-4 py-3"
              data-testid="marking-review-control"
            >
              {record.isReviewed ? (
                <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                  Marking confirmed
                </span>
              ) : (
                <span className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                  <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                  Marking listing not confirmed
                </span>
              )}
              {record.isReviewed ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={savingReviewed}
                  onClick={() => handleReviewedToggle(false)}
                >
                  {savingReviewed ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Undo2 className="mr-2 h-4 w-4" aria-hidden="true" />
                  )}
                  Undo confirmation
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={savingReviewed}
                  onClick={() => handleReviewedToggle(true)}
                >
                  {savingReviewed ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="mr-2 h-4 w-4" aria-hidden="true" />
                  )}
                  Confirm
                </Button>
              )}
            </div>
          )}

          <div className="grid items-start gap-8 md:grid-cols-12 lg:gap-10">
            <div className="min-w-0 space-y-6 md:col-span-6 lg:col-span-7">
              {/* PoC second pass: the picture sits on one mat, with no card around it. */}
              <Card className="border-0 bg-transparent">
                <CardContent className="p-0">
                  <Carousel setApi={setApi} className="w-full">
                    <CarouselContent>
                      {(galleryImages.length
                        ? galleryImages
                        : [
                            {
                              imageUrl: imageNotAvailable,
                              subjectLabel: typeLabel,
                              isDefault: false,
                              isTracing: false,
                              imageId: null,
                            } satisfies GalleryImage,
                          ]
                      ).map((img, index) => {
                        const src = img.imageUrl || imageNotAvailable;
                        // With no picture at all, the one slide is the "no image" artwork.
                        const pictureWords = galleryImages.length > 0 ? zoom.altFor(index) : null;
                        const hasFile = pictureWords != null;
                        const alt = pictureWords ?? "No picture available";
                        const isPlaceholder = !img.imageUrl;
                        const canSetDefaultImage =
                          isStaff &&
                          !record.isRemoved &&
                          img.imageId != null &&
                          !isPlaceholder;
                        const imageFrame = (
                          <PictureMat
                            src={src}
                            alt={alt}
                            width={img.width}
                            height={img.height}
                            placeholder={isPlaceholder}
                            // Trello T135: a click on the picture opens the zoom view, inside
                            // the page. The Enlarge button below is the keyboard's way in.
                            onEnlarge={hasFile ? () => zoom.open(index) : undefined}
                          >
                            <div className="absolute top-2 left-2 flex flex-wrap items-center gap-1">
                              {!isPlaceholder && img.isTracing && (
                                <Badge variant="secondary">Tracing</Badge>
                              )}
                            </div>
                          </PictureMat>
                        );
                        return (
                          <CarouselItem key={index}>
                            <figure>
                              <div className="relative">
                                {imageFrame}
                                {(hasFile || canSetDefaultImage) && (
                                  // Under the mat, not over it, so they never cover the marking.
                                  // Card C17: named in text, 44 px tall; same as EntryImageGalleryCard.
                                  <div className="mt-2 flex flex-wrap justify-end gap-2">
                                    {canSetDefaultImage && (
                                      <Button
                                        type="button"
                                        variant="outline"
                                        className={
                                          img.isDefault
                                            ? "h-auto min-h-11 whitespace-normal border-amber-400 bg-amber-100 text-amber-900 disabled:opacity-100"
                                            : "h-auto min-h-11 whitespace-normal"
                                        }
                                        disabled={reorderingImages || img.isDefault}
                                        onClick={() => setImageAsDefault(index)}
                                      >
                                        <Star
                                          aria-hidden="true"
                                          className={`mr-2 h-4 w-4 ${img.isDefault ? "fill-[hsl(var(--brand-gold-ink))] text-[hsl(var(--brand-gold-ink))]" : ""}`}
                                        />
                                        {img.isDefault ? "Main picture" : "Use as main picture"}
                                      </Button>
                                    )}
                                    {hasFile && (
                                      <Button
                                        type="button"
                                        variant="outline"
                                        className="h-11"
                                        ref={zoom.enlargeButtonRef(index)}
                                        onClick={() => zoom.open(index)}
                                      >
                                        <ZoomIn className="mr-2 h-4 w-4" aria-hidden="true" />
                                        Enlarge
                                        {zoom.countFor(index) && <span className="sr-only">, {zoom.countFor(index)}</span>}
                                      </Button>
                                    )}
                                  </div>
                                )}
                              </div>
                              <ImageFigcaption text={img.description} />
                            </figure>
                          </CarouselItem>
                        );
                      })}
                    </CarouselContent>
                    {galleryImages.length > 1 && (<><CarouselPrevious className="left-2" /><CarouselNext className="right-2" /></>)}
                  </Carousel>
                  {/* Trello T145: a listing with no picture offers the short way to send one.
                      Shown to everyone, like the edit button; the form is behind sign-in.
                      A removed marking is read-only. */}
                  {galleryImages.length === 0 && !record.isRemoved && (
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-3" data-testid="add-picture-offer">
                      <p className="text-base text-muted-foreground">{ADD_PICTURE_COPY.noPictureYet}</p>
                      <Button type="button" className="h-11" onClick={goAddPicture}>
                        <ImagePlus className="mr-2 h-4 w-4" aria-hidden="true" />
                        {ADD_PICTURE_COPY.action}
                      </Button>
                    </div>
                  )}
                  {galleryImages.length > 1 && (
                    <div className="flex flex-wrap justify-center gap-1 mt-2">
                      {galleryImages.map((_, index) => (
                        // The dot stays small; the button around it is the target: h-11 is 44 px at a 16 px root, 48.4 px at ours.
                        <button
                          key={index}
                          type="button"
                          onClick={() => api?.scrollTo(index, prefersReducedMotion())}
                          className="flex h-11 min-w-11 items-center justify-center rounded-full"
                          aria-label={`Go to image ${index + 1}`}
                          aria-current={index === current ? "true" : undefined}
                        >
                          <span
                            aria-hidden="true"
                            className={`h-2 rounded-full transition-all ${index === current ? "w-6 bg-primary" : "w-2 bg-muted-foreground"}`}
                          />
                        </button>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="shadow-archival-md">
                <CardHeader>
                  {/* Issue #138: names this screen, not the cover screen. */}
                  <CardTitle className="font-heading text-lg">
                    {ENTRY_LABELS.associatedThumbnails.marking}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  {/* issues.md 167 / Trello T37. Editor-only: every endpoint
                      behind it is editor-gated server-side. */}
                  {isStaff && !record.isRemoved && (
                    <CoverFromImagePrompt
                      count={coverLikeImages.length}
                      isOnlyImage={
                        coverLikeImages.length === 1 &&
                        coverLikeImages[0].imageId != null &&
                        isLastMarkingImage(record.images, coverLikeImages[0].imageId)
                      }
                      onCreate={() => {
                        const first = coverLikeImages[0];
                        if (first) openCreateCoverFromImage(first);
                      }}
                    />
                  )}
                  {pictureActionError && (
                    <div
                      role="alert"
                      className="flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
                    >
                      <span>{pictureActionError}</span>
                      <Button type="button" variant="outline" size="sm" onClick={() => setPictureActionError(null)}>
                        Dismiss
                      </Button>
                    </div>
                  )}
                  {galleryImages.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No approved images linked to this marking.</p>
                  ) : (
                    // Wraps onto more rows rather than scrolling sideways, so no
                    // thumbnail's buttons are cut off at the card's edge.
                    <div className="flex flex-wrap gap-3 pb-1">
                      {galleryImages.map((img, idx) => {
                        // issues.md 166: permission and image state are separate
                        // questions. A removed marking is read-only for everyone
                        // (only Restore survives) and an unsaved image has
                        // nothing to crop or move -- but both used to produce an
                        // empty space rather than a stated reason.
                        const actionState = imageActionState({
                          imageId: img.imageId,
                          isStaff,
                          isRemoved: record.isRemoved,
                        });
                        const canReorder = actionState.showControls && galleryImages.length > 1;
                        return (
                          <div
                            key={`${img.imageId ?? img.originalFilename ?? "img"}-${idx}`}
                            // With editor buttons under it, a thumbnail takes up to 18rem
                            // but never more than the card has; without, just its own size.
                            className={`flex flex-col items-center gap-1 ${
                              actionState.showControls ? "w-full min-w-0 max-w-72" : "shrink-0"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => api?.scrollTo(idx, prefersReducedMotion())}
                              aria-label={`Show image ${idx + 1}`}
                              aria-current={idx === current ? "true" : undefined}
                              className={`relative h-16 w-16 rounded overflow-hidden transition-all ${idx === current ? "border-[3px] border-primary" : "border border-border"}`}
                            >
                              {/* The button is named "Show image N"; the picture adds nothing to that. */}
                              <img
                                src={img.imageUrl || imageNotAvailable}
                                alt=""
                                className="h-full w-full object-contain bg-muted"
                              />
                            </button>
                            <ThumbnailImageActions
                              state={actionState}
                              canReorder={canReorder}
                              isFirst={idx === 0}
                              isLast={idx === galleryImages.length - 1}
                              isDefault={img.isDefault}
                              reordering={reorderingImages}
                              deleting={deletingImageId === img.imageId}
                              onMoveBy={(offset) => moveImageBy(idx, offset)}
                              onSetDefault={() => setImageAsDefault(idx)}
                              onCrop={() => {
                                const rawImg = record.images[idx];
                                if (!rawImg?.imageId) return;
                                setCropImageTarget(rawImg);
                              }}
                              onRotate={() => {
                                const rawImg = record.images[idx];
                                if (!rawImg?.imageId) return;
                                setRotateImageTarget(rawImg);
                              }}
                              onEditCaption={() => {
                                const rawImg = record.images[idx];
                                if (!rawImg?.imageId) return;
                                setCaptionImageTarget(rawImg);
                              }}
                              onCreateCoverFromImage={() => {
                                const rawImg = record.images[idx];
                                if (rawImg) openCreateCoverFromImage(rawImg);
                              }}
                              onDelete={() => handleDeleteImage(idx)}
                              suffix={`picture ${idx + 1}`}
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>

              {isStaff && (
                <EntryRecordHistoryCard
                  loading={historyLoading}
                  error={historyError}
                  onRetry={
                    historyError === HISTORY_LOAD_FAILED
                      ? () => setHistoryReloadKey((key) => key + 1)
                      : undefined
                  }
                  events={historyEvents}
                  expanded={historyExpanded}
                  onToggleExpanded={() => setHistoryExpanded((v) => !v)}
                  onRestoreVersion={record.isRemoved ? undefined : setRestoreVersionNo}
                />
              )}
            </div>

            <div className="min-w-0 space-y-6 md:col-span-6 lg:col-span-5">
              {record.isRemoved && (
                <div className="flex items-center gap-2 rounded-md border border-muted bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
                  <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>This entry has been marked for removal.</span>
                </div>
              )}
              <Card className="shadow-archival-md">
                <CardHeader>
                  <CardTitle className="font-heading text-lg">Marking Details</CardTitle>
                </CardHeader>
                <CardContent>
                  <MarkingFieldsDisplay rows={detailRows} mode="record" />
                  {/* A removed marking is read-only: no edits until it is restored.
                      PoC second pass: the facts come first; these two secondary actions follow
                      them and wrap, which also stops the page scrolling sideways on a phone. */}
                  {!record.isRemoved && (
                    <div className="mt-5 flex flex-wrap gap-2 border-t border-border pt-5">
                      <Button
                        variant="outline"
                        className="h-auto min-h-11 whitespace-normal text-left"
                        onClick={goCreateSimilar}
                      >
                        <Copy className="mr-2 h-4 w-4 shrink-0" />
                        {SUBMISSION_LABELS.action.createSimilarMarking}
                      </Button>
                      <Button
                        variant="outline"
                        className="h-auto min-h-11 whitespace-normal text-left"
                        onClick={goEdit}
                      >
                        <Pencil className="mr-2 h-4 w-4 shrink-0" />
                        {SUBMISSION_LABELS.action.submitEditToMarking}
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>

              {record.desc.trim() && (
                <Card className="shadow-archival-md">
                  <CardHeader><CardTitle className="font-heading text-lg">Description</CardTitle></CardHeader>
                  <CardContent>
                    <p className="text-base text-foreground leading-relaxed whitespace-pre-line">{record.desc}</p>
                  </CardContent>
                </Card>
              )}
            </div>
          </div>

          {/* PoC second pass: covers, postmasters, notes and citations run the full width under
              the picture and the facts, so the left column no longer ends in empty space. */}
          <div className="mt-10 space-y-6">
              <Card className="shadow-archival-md">
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <CardTitle
                      ref={coversHeadingRef}
                      tabIndex={-1}
                      className="font-heading text-lg rounded-sm"
                    >
                      {/* No count until it is known: "(0)" while loading, or after a
                          failed load, says there are none. */}
                      Associated Covers{coversLoading || coversLoadError ? "" : ` (${coverCount})`}
                    </CardTitle>
                    {/* No new covers can be attached to a removed marking. */}
                    {!record.isRemoved && (
                      <div className="flex gap-2">
                        <Button onClick={openNewCoverDialog} className="h-11">
                          <Plus className="mr-2 h-4 w-4" />
                          {SUBMISSION_LABELS.action.submitNewCover}
                        </Button>
                      </div>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="space-y-4 pt-0">
                  {coversLoading && coverRows.length === 0 && (
                    <p className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      Loading covers...
                    </p>
                  )}
                  {!coversLoading && coversLoadError && (
                    <LoadFailed
                      what="the covers linked to this marking"
                      onRetry={() => setCoversReloadKey((key) => key + 1)}
                      restoreFocusTo={coversHeadingRef}
                    />
                  )}
                  {!coversLoading && coverRows.length === 0 && !coversLoadError && (
                    <p className="text-sm text-muted-foreground">No covers linked to this marking yet.</p>
                  )}
                  {coverRows.length > 0 && (
                    <>
                    <div className="space-y-4">
                        {coverRows.map((cover) => {
                          const c = cover.coverDetails;
                          const thumb = cover.defaultImageUrl ?? null;
                          const earliestLabel = associatedCoverEarliestDisplay(c);
                          const codeLabel =
                            cover.displayLabel?.trim() ||
                            (isStaff ? c?.code?.trim() : "") ||
                            (cover.submissionDraftId != null
                              ? `Submission #${cover.submissionDraftId}`
                              : `Cover #${c?.id ?? cover.id}`);
                          const rs = cover.reviewStatus;
                          const canOpenCover =
                            markingId != null &&
                            (cover.submissionDraftId != null ||
                              (c?.id != null && c.id > 0));
                          const coverHref = canOpenCover ? coverViewHref(cover) : null;
                          return (
                            <Card
                              // Draft ids (Submission) and link ids (CoverMarking) are
                              // independent sequences, so prefix them (T92).
                              key={cover.submissionDraftId != null ? `draft-${cover.submissionDraftId}` : `link-${cover.id}`}
                              // The whole card opens the cover through the title link's stretched
                              // ::after (below). The card was a role="button" whose name "Open cover
                              // ..." did not match its visible text (WCAG 2.5.3) and that wrapped the
                              // admin edit link (a control inside a control).
                              className={`relative shadow-archival-md hover:shadow-archival-lg transition-shadow ${
                                coverHref ? "cursor-pointer" : ""
                              }`}
                            >
                              {cover.submissionDraftId == null && (
                                <AdminEditLink
                                  user={user}
                                  kind="cover"
                                  recordId={c?.id}
                                  className="absolute right-3 top-3 z-10 bg-background"
                                />
                              )}
                              <CardContent
                                className={user?.is_superuser === true && cover.submissionDraftId == null ? "p-4 pr-16" : "p-4"}
                              >
                                <div className="flex gap-6 md:flex-row flex-col">
                                  <div className="shrink-0 md:w-32 w-full">
                                    <ImageOrPlaceholder
                                      src={thumb}
                                      alt={codeLabel}
                                      className="md:w-32 md:h-32 w-full h-48 object-contain bg-muted rounded border border-border"
                                    />
                                    {/* Ian, 2026-09-23: the cover's date "under or on the thumbnail". */}
                                    {earliestLabel && (
                                      <p className="mt-1 text-xs text-center font-medium text-foreground">
                                        {earliestLabel}
                                      </p>
                                    )}
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <div className="flex items-start justify-between gap-3 mb-2 flex-wrap">
                                      <h3 className="font-heading text-xl font-semibold text-foreground min-w-0 break-words">
                                        {coverHref ? (
                                          <Link
                                            to={coverHref}
                                            state={{ from: location.pathname + location.search }}
                                            className="hover:underline focus-visible:outline-none after:absolute after:inset-0 after:rounded-lg after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-offset-2"
                                          >
                                            {codeLabel}
                                          </Link>
                                        ) : (
                                          codeLabel
                                        )}
                                      </h3>
                                      {associatedCoverShowsStatusBadge(cover) && (
                                        <Badge
                                          variant={
                                            cover.submissionDraftId != null
                                              ? "secondary"
                                              : rs === "pending"
                                                ? "secondary"
                                                : rs === "needs_revision"
                                                  ? "outline"
                                                  : "destructive"
                                          }
                                          className="font-normal shrink-0"
                                        >
                                          {coverLinkReviewBadgeLabel(cover)}
                                        </Badge>
                                      )}
                                    </div>
                                    <AssociatedCoverPreviewFields cover={cover} />
                                  </div>
                                </div>
                              </CardContent>
                            </Card>
                          );
                        })}
                    </div>
                    </>
                  )}
                </CardContent>
              </Card>

              <PostmastersCard
                tenures={postmasterTenures}
                postOfficeId={recordPostOfficeId}
                focusYear={postmasterFocusYear}
              />

              {submitterName && (
                <Card className="shadow-archival-md">
                  <CardHeader><CardTitle className="font-heading text-lg">Submitted by</CardTitle></CardHeader>
                  <CardContent>
                    <p className="text-sm text-muted-foreground">{submitterName}</p>
                  </CardContent>
                </Card>
              )}

              {vphcProvenance && <VphcProvenanceCard provenance={vphcProvenance} />}

              {commentForEditor && (
                <Card className="shadow-archival-md">
                  <CardHeader>
                    <CardTitle className="font-heading text-lg">Comment for editor</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="rounded-md border border-border bg-muted/40 px-3 py-2">
                      <p className="text-sm text-foreground whitespace-pre-line">{commentForEditor}</p>
                    </div>
                  </CardContent>
                </Card>
              )}

              {editorFeedback && (
                <Card className="shadow-archival-md border-amber-500/20 bg-amber-500/5">
                  <CardHeader>
                    <CardTitle className="font-heading text-lg flex items-center gap-2">
                      <MessageSquare className="h-5 w-5 text-amber-600" />
                      Editor feedback
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm text-foreground leading-relaxed whitespace-pre-line">{editorFeedback}</p>
                  </CardContent>
                </Card>
              )}

              {record.citations.length > 0 && (
                <EntryCitationsCard citations={record.citations} emptyMessage="" />
              )}
          </div>

          {isStaff && record.canRemove && (
            <div className="mt-8 flex justify-end">
              {record.isRemoved ? (
                <Button variant="outline" onClick={() => setRestoreOpen(true)}>
                  <Recycle className="mr-2 h-4 w-4" />
                  Restore Marking
                </Button>
              ) : (
                <Button variant="destructive" onClick={() => setRemoveOpen(true)}>
                  <Trash2 className="mr-2 h-4 w-4" />
                  Remove Marking
                </Button>
              )}
            </div>
          )}

          {/* Trello T135: Previous / Next again at the foot, where a reader finishes the record. */}
          {neighbours && (
            <div className="mt-10 flex justify-center border-t border-border pt-6">
              <CatalogNeighbourNav
                neighbours={neighbours}
                onStep={stepToNeighbour}
                label="Catalog neighbours, foot of page"
              />
            </div>
          )}
        </div>
      </main>

      <Dialog open={removeOpen} onOpenChange={(open) => !removing && setRemoveOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove Marking</DialogTitle>
            <DialogDescription>
              This moves the marking to the recycle bin and hides it from the public catalog.
              It can be restored later. Optionally record a reason.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            placeholder="Reason (optional)"
            value={removeReason}
            onChange={(e) => setRemoveReason(e.target.value)}
            disabled={removing}
          />
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setRemoveOpen(false)}
              disabled={removing}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => void handleRemoveConfirm()}
              disabled={removing}
            >
              {removing ? "Removing..." : "Remove Marking"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={restoreOpen} onOpenChange={(open) => !restoring && setRestoreOpen(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore Marking</AlertDialogTitle>
            <AlertDialogDescription>
              This returns the marking to the public catalog.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={restoring}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                void handleRestoreConfirm();
              }}
              disabled={restoring}
            >
              {restoring ? "Restoring..." : "Restore Marking"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ImageZoomDialog {...zoom.dialogProps} />
      {confirmDialog}
      <RestoreVersionDialog
        open={restoreVersionNo != null}
        onOpenChange={(open) => {
          if (!open) setRestoreVersionNo(null);
        }}
        entryLabel="marking"
        versionNo={restoreVersionNo}
        loadPreview={() =>
          markingId != null && restoreVersionNo != null
            ? getMarkingRestorePreview(markingId, restoreVersionNo)
            : Promise.resolve({ ok: false as const, message: "This record has no versions to restore." })
        }
        onConfirm={async () => {
          if (markingId == null || restoreVersionNo == null) return "This record has no versions to restore.";
          const result = await restoreMarkingVersion(markingId, restoreVersionNo);
          if (result.ok === false) return result.message;
          toast({ title: `Restored from version ${restoreVersionNo}` });
          await refetchRecord();
          setHistoryReloadKey((key) => key + 1);
          return null;
        }}
      />

      <RotateImageDialog
        open={rotateImageTarget != null}
        onOpenChange={(open) => {
          if (!open) setRotateImageTarget(null);
        }}
        imageUrl={rotateImageTarget?.imageUrl ?? null}
        description="Turn the image until the marking reads upright, then save. It replaces this image; the original file is kept."
        onSave={async (angle) => {
          const imageId = rotateImageTarget?.imageId;
          if (imageId == null) return "This image has not been saved to the catalog yet.";
          const result = await rotateImage(imageId, angle);
          if (result.ok === false) return result.message;
          toast({ title: "Rotation saved" });
          if (markingId != null) {
            const refreshed = await getMarkingById(markingId);
            if (refreshed) setRecord(refreshed);
          }
          return null;
        }}
      />

      <ImageCaptionDialog
        open={captionImageTarget != null}
        onOpenChange={(open) => {
          if (!open) setCaptionImageTarget(null);
        }}
        caption={captionImageTarget?.imageDescription ?? ""}
        onSave={async (caption) => {
          const imageId = captionImageTarget?.imageId;
          if (imageId == null) return "This image has not been saved to the catalog yet.";
          const result = await updateImageCaption(imageId, caption);
          if (result.ok === false) return result.message;
          toast({ title: "Caption saved" });
          await refetchRecord();
          setHistoryReloadKey((key) => key + 1);
          return null;
        }}
      />

      <CropImageDialog
        open={cropImageTarget != null}
        onOpenChange={(open) => {
          if (!open) setCropImageTarget(null);
        }}
        imageId={cropImageTarget?.imageId ?? null}
        imageUrl={cropImageTarget?.imageUrl ?? null}
        onCropped={async () => {
          toast({
            title: "Crop saved",
            description:
              "Added as a new image on this marking.",
          });
          if (markingId != null) {
            const refreshed = await getMarkingById(markingId);
            if (refreshed) setRecord(refreshed);
          }
        }}
      />


      <Footer />
    </div>
  );
};

export default RecordDetail;
