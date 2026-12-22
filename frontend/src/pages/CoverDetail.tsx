import { useCallback, useEffect, useMemo, useState } from "react";
import { LoadFailed } from "@/components/LoadFailed";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { CheckCircle, Copy, Info, Loader2, MessageSquare, Pencil, Plus, Trash2, XCircle } from "lucide-react";
import { Navigation } from "@/components/Navigation";
import { MAIN_CONTENT_ID } from "@/components/SkipLink";
import { PageTitle } from "@/components/PageTitle";
import { Footer } from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Pagination, PaginationContent, PaginationItem, PaginationNext, PaginationPrevious } from "@/components/ui/pagination";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { type CarouselApi } from "@/components/ui/carousel";
import { formatDateSeen } from "@/lib/catalogRecordDisplay";
import { coverTypeLabel as sharedCoverTypeLabel } from "@/lib/coverTypes";
import { EntryDetailLayout } from "@/components/entry-detail/EntryDetailLayout";
import { AdminEditLink } from "@/components/AdminEditLink";
import { EntryImageGalleryCard } from "@/components/entry-detail/EntryImageGalleryCard";
import { EntryAssociatedThumbnailsCard } from "@/components/entry-detail/EntryAssociatedThumbnailsCard";
import { EntryTargetPicker } from "@/components/entry-detail/EntryTargetPicker";
import { compareMarkingTargets, describeMarkingTarget } from "@/lib/moveTargetDisplay";
import {
  cropIntoMarkingDisabledReason,
  imagelessAssociatedMarkings,
  moveToMarkingDisabledReason,
} from "@/lib/coverImageActionState";
import { CropImageDialog } from "@/components/CropImageDialog";
import { ImageCaptionDialog } from "@/components/ImageCaptionDialog";
import { RotateImageDialog } from "@/components/RotateImageDialog";
import { EntryRecordHistoryCard } from "@/components/entry-detail/EntryRecordHistoryCard";
import { RestoreVersionDialog } from "@/components/entry-detail/RestoreVersionDialog";
import { EntryCitationsCard, type EntryCitationItem } from "@/components/entry-detail/EntryCitationsCard";
import { CoverRecordDetailFields } from "@/components/entry-detail/CoverRecordDetailFields";
import { AssociatedMarkingPreviewCard } from "@/components/entry-detail/AssociatedMarkingPreviewCard";
import type { EntryGalleryImage } from "@/components/entry-detail/types";
import { useToast } from "@/hooks/use-toast";
import { useConfirmDialog } from "@/hooks/useConfirmDialog";
import { useAuth } from "@/hooks/useAuth";
import {
  getImagesForSubject,
  getMarkingById,
  getMarkingsPage,
  getCoverChangelog,
  getCoverRestorePreview,
  restoreCoverVersion,
  updateImageCaption,
  getCoverMarkingsByCover,
  deleteImage,
  loadAssociatedMarkingsForCover,
  moveImageSubject,
  normalizeImageUrl,
  postCoverMarkingReview,
  reorderImages,
  rotateImage,
  type AssociatedMarkingOnCover,
  type CoverMarkingLink,
  type CoverMarkingReviewActionApi,
  type CoverMarkingReviewStatus,
  type MarkingChangelogEvent,
  type MarkingImage,
} from "@/services/markings";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  createCoverMarking,
  getCoverById,
  removeCover,
  restoreCover,
  type CoverDetail,
  type CoverDateSeenItem,
} from "@/services/covers";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useDebounce } from "@/hooks/useDebounce";
import { moveImageAndRefresh } from "@/lib/imageMoveRefresh";
import { listCitationsForSubject } from "@/services/citations";
import { getReferenceWorks, type ReferenceWorkRecord } from "@/services/referenceWorks";
import { ENTRY_LABELS } from "@/labels/entry";
import { SUBMISSION_LABELS } from "@/labels/submission";
import { dashboardHrefForTab } from "@/lib/dashboardParams";
import { catalogHref } from "@/lib/catalogParams";
import { requestMessage } from "@/lib/requestMessage";
import { COVER_DECISION_UNCERTAIN_NOTICE } from "@/lib/uncertainWrite";

const EMPTY = "-";
/** The history load failed (as opposed to "no history kept for this record"). */
const HISTORY_LOAD_FAILED = "Unable to load record history.";

type CoverDetailLocationState = {
  from?: string;
  fromDashboard?: boolean;
  dashboardTab?: "submissions" | "editor";
  markingId?: number;
  coverMarkingId?: number;
};

function buildCoverGalleryImages(images: MarkingImage[]): EntryGalleryImage[] {
  return images.map((img) => ({
    imageUrl: normalizeImageUrl(img.imageUrl),
    originalFilename: img.originalFilename || undefined,
    isDefault: img.displayOrder === 0,
    isTracing: img.isTracing,
    imageId: img.imageId > 0 ? img.imageId : null,
    description: img.imageDescription,
    width: img.imageWidth,
    height: img.imageHeight,
  }));
}

function coverTypeLabel(t: string | null): string {
  return sharedCoverTypeLabel(t) || EMPTY;
}

function formatCoverDate(d: CoverDateSeenItem): string {
  return formatDateSeen(d.date, d.granularity, {
    dateYear: d.dateYear,
    dateMonth: d.dateMonth,
    dateDay: d.dateDay,
  }) || d.date || "";
}




function coverLinkReviewBadgeLabel(status: CoverMarkingReviewStatus): string {
  switch (status) {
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


const CoverDetailPage = () => {
  const { id: markingIdParam, coverId: coverIdParam } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as CoverDetailLocationState | undefined;
  const user = useAuth();
  const { toast } = useToast();
  // Asks before a picture is deleted, with worded buttons.
  const { confirm: askFirst, dialog: confirmDialog } = useConfirmDialog();

  const markingIdFromRoute = useMemo(() => {
    if (!markingIdParam) return null;
    const n = parseInt(String(markingIdParam).replace(/^api-/, ""), 10);
    return Number.isFinite(n) ? n : null;
  }, [markingIdParam]);

  const markingId = markingIdFromRoute ?? state?.markingId ?? null;

  const coverPk = useMemo(() => {
    const n = coverIdParam ? parseInt(String(coverIdParam), 10) : NaN;
    return Number.isFinite(n) ? n : null;
  }, [coverIdParam]);

  const [api, setApi] = useState<CarouselApi>();
  const [current, setCurrent] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cover, setCover] = useState<CoverDetail | null>(null);
  const [images, setImages] = useState<MarkingImage[]>([]);
  const [captionImageTarget, setCaptionImageTarget] = useState<MarkingImage | null>(null);
  const [rotateImageTarget, setRotateImageTarget] = useState<MarkingImage | null>(null);
  // Bumped after an action that writes history, so the panel refetches.
  const [historyReloadKey, setHistoryReloadKey] = useState(0);
  const [reorderingImages, setReorderingImages] = useState(false);
  const [coverMarkingLink, setCoverMarkingLink] = useState<CoverMarkingLink | null>(null);
  const [coverMarkingLinks, setCoverMarkingLinks] = useState<CoverMarkingLink[]>([]);
  const [associatedMarkings, setAssociatedMarkings] = useState<AssociatedMarkingOnCover[]>([]);
  const [linksLoadError, setLinksLoadError] = useState<string | null>(null);
  const [markingsLoadError, setMarkingsLoadError] = useState<string | null>(null);
  // The whole page could not be loaded (as opposed to "Cover not found"); the
  // error screen then offers to try again, which re-runs the load.
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [citations, setCitations] = useState<EntryCitationItem[]>([]);
  const [historyEvents, setHistoryEvents] = useState<MarkingChangelogEvent[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [coverReviewNotes, setCoverReviewNotes] = useState("");
  const [coverReviewError, setCoverReviewError] = useState<string | null>(null);
  const [coverReviewBusy, setCoverReviewBusy] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removeReason, setRemoveReason] = useState("");
  const [removing, setRemoving] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  // Version an editor is about to restore the cover to (Trello T74).
  const [restoreVersionNo, setRestoreVersionNo] = useState<number | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [deletingImageId, setDeletingImageId] = useState<number | null>(null);
  // Trello T37 / workspace issues.md #182: crop from this cover into an
  // associated Marking that has no image. The picker step only appears when
  // more than one Marking qualifies.
  const [cropImageIndex, setCropImageIndex] = useState<number | null>(null);
  const [cropTargetMarkingId, setCropTargetMarkingId] = useState<number | null>(null);
  const [cropPickerOpen, setCropPickerOpen] = useState(false);
  const [linkMarkingOpen, setLinkMarkingOpen] = useState(false);
  const [linkMarkingQuery, setLinkMarkingQuery] = useState("");
  const [linkMarkingPage, setLinkMarkingPage] = useState(1);
  const [linkMarkingSelectedId, setLinkMarkingSelectedId] = useState<number | null>(null);
  const [linkMarkingIsBackstamp, setLinkMarkingIsBackstamp] = useState(false);
  const [linkMarkingBusy, setLinkMarkingBusy] = useState(false);
  const [linkMarkingLinksBusy, setLinkMarkingLinksBusy] = useState(false);
  const [linkMarkingError, setLinkMarkingError] = useState<string | null>(null);
  const debouncedLinkQuery = useDebounce(linkMarkingQuery, 800);
  const linkSearchReady = linkMarkingOpen &&
    linkMarkingQuery.trim().length > 0 &&
    linkMarkingQuery === debouncedLinkQuery;
  const linkSearch = useQuery({
    queryKey: ["link-marking-search", debouncedLinkQuery, linkMarkingPage],
    queryFn: () => getMarkingsPage(linkMarkingPage, 10, {
      search: debouncedLinkQuery,
      ordering: "primary_region_name,post_office__name,code,id",
    }),
    enabled: linkSearchReady,
    staleTime: 0,
  });
  const [moveImageIndex, setMoveImageIndex] = useState<number | null>(null);
  const [moveImageTargetMarkingId, setMoveImageTargetMarkingId] = useState<number | null>(null);
  const [moveImageView, setMoveImageView] = useState("FULL");
  const [moveImageBusy, setMoveImageBusy] = useState(false);
  const [moveImageError, setMoveImageError] = useState<string | null>(null);

  const isStaff =
    !!user &&
    (user.role === "editor" ||
      user.role === "administrator" ||
      user.is_superuser === true);

  const canViewHistory = useMemo(() => {
    if (!user) return false;
    return (
      user.role === "editor" ||
      user.role === "administrator" ||
      user.is_superuser === true
    );
  }, [user]);

  // A removed (recycle-binned) cover is hidden from the catalog, so its link is
  // no longer reviewable: hide approve/reject/return until it is restored.
  const canReviewCover =
    isStaff &&
    !cover?.isRemoved &&
    coverMarkingLink != null &&
    coverMarkingLink.reviewStatus === "pending";

  const refreshCoverMarkingLink = useCallback(async () => {
    if (coverPk == null) return;
    const { links, error } = await getCoverMarkingsByCover(coverPk);
    setCoverMarkingLinks(links);
    setLinksLoadError(error);
    setMarkingsLoadError(error);
    const link =
      markingId != null
        ? links.find((l) => l.markingId === markingId) ?? null
        : links[0] ?? null;
    setCoverMarkingLink(link);
  }, [coverPk, markingId]);

  const retryAssociatedMarkings = async () => {
    if (coverPk == null) return;
    setLinkMarkingLinksBusy(true);
    try {
      const { links, error } = await getCoverMarkingsByCover(coverPk);
      setCoverMarkingLinks(links);
      setLinksLoadError(error);
      setMarkingsLoadError(error);
      if (error) return;
      const link = markingId != null
        ? links.find((item) => item.markingId === markingId) ?? null
        : links[0] ?? null;
      setCoverMarkingLink(link);
      try {
        setAssociatedMarkings(await loadAssociatedMarkingsForCover(links));
      } catch {
        setMarkingsLoadError("Could not load associated Marking previews.");
      }
    } finally {
      setLinkMarkingLinksBusy(false);
    }
  };

  const submitCoverReview = async (kind: CoverMarkingReviewActionApi) => {
    if (!coverMarkingLink) return;
    if (kind !== "approve" && !coverReviewNotes.trim()) {
      setCoverReviewError("A comment is required to reject or request revision.");
      return;
    }
    setCoverReviewError(null);
    setCoverReviewBusy(true);
    try {
      const res = await postCoverMarkingReview(
        coverMarkingLink.id,
        kind,
        coverReviewNotes.trim() || undefined,
      );
      if (!res.ok) {
        const failed = "message" in res ? res : { message: requestMessage(), uncertain: false };
        toast({
          // The decision may have been saved: not worded as a plain failure.
          ...(failed.uncertain
            ? COVER_DECISION_UNCERTAIN_NOTICE
            : { title: "Could not update cover", description: failed.message }),
          variant: "destructive",
        });
        return;
      }
      toast({
        title: "Cover review saved",
        description:
          kind === "approve"
            ? "This cover link is now visible to everyone on the catalog record."
            : kind === "reject"
              ? "The contributor will see this cover as rejected on the record."
              : "The contributor can edit the cover and resubmit it for review.",
      });
      setCoverReviewNotes("");
      await refreshCoverMarkingLink();
    } finally {
      setCoverReviewBusy(false);
    }
  };

  // Re-fetch just the cover row so its is_removed/can_remove flags refresh after
  // a remove/restore action (the full page load is heavier than we need here).
  const reloadCover = useCallback(async () => {
    if (coverPk == null) return;
    const detail = await getCoverById(coverPk);
    if (detail) setCover(detail);
  }, [coverPk]);

  const handleRemoveConfirm = async () => {
    if (cover == null) return;
    setRemoving(true);
    try {
      const res = await removeCover(cover.id, removeReason.trim() || undefined);
      if (res.ok) {
        toast({ title: "Cover removed" });
        setRemoveOpen(false);
        setRemoveReason("");
        await reloadCover();
      } else {
        toast({
          title: "Could not remove",
          description: "message" in res ? res.message : "Could not remove cover.",
          variant: "destructive",
        });
      }
    } finally {
      setRemoving(false);
    }
  };

  const handleRestoreConfirm = async () => {
    if (cover == null) return;
    setRestoring(true);
    try {
      const res = await restoreCover(cover.id);
      if (res.ok) {
        toast({ title: "Cover restored" });
        setRestoreOpen(false);
        await reloadCover();
      } else {
        toast({
          title: "Could not restore",
          description: "message" in res ? res.message : "Could not restore cover.",
          variant: "destructive",
        });
      }
    } finally {
      setRestoring(false);
    }
  };

  const handleBack = () => {
    // Issue #87: a cover opened from the dashboard (e.g. the recycle bin list)
    // returns to that dashboard view. Otherwise the parent record is the
    // natural parent, and catalog search is the last resort.
    if (state?.fromDashboard) {
      navigate(dashboardHrefForTab(state.dashboardTab ?? "editor"));
      return;
    }
    const associatedMarkingId = markingId ?? associatedMarkings[0]?.marking.id ?? null;
    if (associatedMarkingId != null) {
      navigate(`/record/${associatedMarkingId}`);
      return;
    }
    navigate(catalogHref());
  };

  useEffect(() => {
    if (coverPk == null) {
      setError("Invalid cover ID");
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setLoadFailed(false);
    void (async () => {
      const [detail, imgs, linksResult, refWorks] = await Promise.all([
        getCoverById(coverPk),
        getImagesForSubject({ subjectType: "COVER", subjectId: coverPk }),
        getCoverMarkingsByCover(coverPk),
        getReferenceWorks(),
      ]);
      if (cancelled) return;
      if (!detail) {
        setCover(null);
        setImages([]);
        setAssociatedMarkings([]);
        setCitations([]);
        setCoverMarkingLink(null);
        setCoverMarkingLinks([]);
        setError("Cover not found");
        setLoading(false);
        return;
      }
      setCover(detail);
      setImages(imgs);
      setMarkingsLoadError(linksResult.error);
      setLinksLoadError(linksResult.error);
      setCoverMarkingLinks(linksResult.links);

      const linkForMarking =
        markingId != null
          ? linksResult.links.find((l) => l.markingId === markingId) ?? null
          : linksResult.links[0] ?? null;
      setCoverMarkingLink(linkForMarking);

      try {
        const markings = await loadAssociatedMarkingsForCover(linksResult.links);
        if (!cancelled) setAssociatedMarkings(markings);
      } catch {
        if (!cancelled) setMarkingsLoadError("Could not load associated Marking previews.");
      }

      const citationRows = await listCitationsForSubject({
        subjectType: "COVER",
        subjectId: coverPk,
      });
      const refById = new Map(refWorks.map((w) => [w.id, w]));
      const built: EntryCitationItem[] = citationRows.map((row) => {
        const rw = refById.get(row.referenceWorkId) ?? null;
        return {
          id: row.id,
          catalogNumber: row.catalogNumber,
          citationDetail: row.citationDetail,
          referenceWork: rw
            ? {
                code: rw.code,
                title: rw.title,
                authorship: rw.authorship,
                publisher: rw.publisher,
                publicationYear: rw.publicationYear,
                edition: rw.edition,
                volume: rw.volume,
                isbn: rw.isbn,
                url: rw.url,
              }
            : null,
        };
      });
      if (!cancelled) setCitations(built);
      if (!cancelled) setLoading(false);
    })().catch(() => {
      if (!cancelled) {
        setLoadFailed(true);
        setError("Could not load the Cover and its Citations.");
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [coverPk, markingId, loadAttempt]);

  // The Cover's own history (Trello T87); it used to show the parent Marking's.
  useEffect(() => {
    if (coverPk == null || Number.isNaN(coverPk) || !canViewHistory) {
      setHistoryEvents([]);
      setHistoryError(null);
      return;
    }
    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError(null);
    setHistoryExpanded(false);
    getCoverChangelog(coverPk)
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
  }, [coverPk, canViewHistory, historyReloadKey]);

  useEffect(() => {
    if (!api) return;
    setCurrent(api.selectedScrollSnap());
    const onSelect = () => setCurrent(api.selectedScrollSnap());
    api.on("select", onSelect);
    return () => {
      api.off("select", onSelect);
    };
  }, [api]);

  const applyImageOrder = useCallback(
    async (newImages: MarkingImage[]) => {
      if (coverPk == null || newImages.length === 0) return;
      setReorderingImages(true);
      setImages(
        newImages.map((img, idx) => ({
          ...img,
          displayOrder: idx,
        })),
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
        const refreshed = await getImagesForSubject({
          subjectType: "COVER",
          subjectId: coverPk,
        });
        setImages(refreshed);
      } finally {
        setReorderingImages(false);
      }
    },
    [coverPk, toast],
  );

  const moveImageBy = (index: number, offset: -1 | 1) => {
    const target = index + offset;
    if (target < 0 || target >= images.length) return;
    const next = images.slice();
    [next[index], next[target]] = [next[target], next[index]];
    void applyImageOrder(next);
  };

  const setImageAsDefault = (index: number) => {
    if (index <= 0 || index >= images.length) return;
    const next = images.slice();
    const [picked] = next.splice(index, 1);
    next.unshift(picked);
    setCurrent(0);
    void applyImageOrder(next);
  };

  const handleDeleteImage = useCallback(
    async (index: number) => {
      if (coverPk == null) return;
      const image = images[index];
      if (!image || image.imageId <= 0) return;
      const confirmed = await askFirst({
        title: `Delete picture ${index + 1} from this Cover?`,
        description: image.originalFilename
          ? `"${image.originalFilename}" is removed from this Cover. This cannot be undone.`
          : "The picture is removed from this Cover. This cannot be undone.",
        confirmLabel: "Delete picture",
        cancelLabel: "Keep picture",
      });
      if (!confirmed) return;
      setDeletingImageId(image.imageId);
      try {
        const res = await deleteImage(image.imageId);
        if (res.ok) {
          toast({ title: "Image deleted" });
          const refreshed = await getImagesForSubject({
            subjectType: "COVER",
            subjectId: coverPk,
          });
          setImages(refreshed);
          setCurrent((prev) => Math.max(0, Math.min(prev, refreshed.length - 1)));
        } else {
          toast({
            title: "Could not delete image",
            description: "message" in res ? res.message : "Could not delete image.",
            variant: "destructive",
          });
        }
      } finally {
        setDeletingImageId(null);
      }
    },
    [coverPk, images, toast, askFirst],
  );

  const requireAuth = (): boolean => {
    if (user) return true;
    navigate("/auth", { state: { from: location } });
    return false;
  };

  // Reassigns an image from this cover to one of its associated markings
  // (issue #48, reverse direction). Target list is restricted to markings
  // already linked to this cover.
  const handleMoveImageToMarking = async () => {
    if (coverPk == null || moveImageIndex == null) return;
    const image = images[moveImageIndex];
    if (!image || image.imageId <= 0) return;
    const targetId = moveImageTargetMarkingId;
    if (!Number.isFinite(targetId) || targetId <= 0) {
      setMoveImageError("Select a target marking.");
      return;
    }
    setMoveImageBusy(true);
    setMoveImageError(null);
    try {
      const links = associatedMarkings.map((row) => row.link);
      const result = await moveImageAndRefresh(
        () => moveImageSubject(image.imageId, "MARKING", targetId, moveImageView),
        () => getImagesForSubject({ subjectType: "COVER", subjectId: coverPk }),
        () => loadAssociatedMarkingsForCover(links),
      );
      if (result.moved === false) {
        setMoveImageError(result.message);
        return;
      }
      setMoveImageIndex(null);
      let refreshFailed = false;
      if (result.source.ok === true) {
        const refreshed = result.source.value;
        setImages(refreshed);
        setCurrent((previous) =>
          Math.max(0, Math.min(previous, refreshed.length - 1)),
        );
      } else {
        refreshFailed = true;
      }
      if (result.destination.ok === true) {
        setAssociatedMarkings(result.destination.value);
        setMarkingsLoadError(null);
      } else {
        refreshFailed = true;
        setMarkingsLoadError("The image moved, but the marking previews could not refresh.");
      }
      toast({
        title: "Image moved",
        description: refreshFailed
          ? "The image moved, but the page could not fully refresh. Reload to see the latest thumbnails."
          : "Image reassigned to the marking.",
        variant: refreshFailed ? "destructive" : "default",
      });
    } finally {
      setMoveImageBusy(false);
    }
  };

  // Creates a CoverMarking junction row between this cover and an
  // already-existing marking. The endpoint is editor/admin-gated
  // (IsEditorOrAdminWrite), so the button only renders for isStaff.
  const handleLinkExistingMarking = async () => {
    if (coverPk == null) return;
    const markingIdTarget = linkMarkingSelectedId;
    if (markingIdTarget == null || linksLoadError || linkMarkingLinksBusy ||
        !linkSearchReady || linkSearch.isFetching ||
        !linkSearch.data?.results.some((record) => record.id === markingIdTarget) ||
        coverMarkingLinks.some((link) => link.markingId === markingIdTarget)) {
      setLinkMarkingError("Select an available Marking.");
      return;
    }
    setLinkMarkingBusy(true);
    setLinkMarkingError(null);
    try {
      await createCoverMarking({
        cover: coverPk,
        marking: markingIdTarget,
        is_backstamp: linkMarkingIsBackstamp,
      });
      toast({
        title: "Link submitted for review",
      });
      setLinkMarkingOpen(false);
      setLinkMarkingQuery("");
      setLinkMarkingSelectedId(null);
      setLinkMarkingPage(1);
      setLinkMarkingIsBackstamp(false);
      const linksResult = await getCoverMarkingsByCover(coverPk);
      setCoverMarkingLinks(linksResult.links);
      setLinksLoadError(linksResult.error);
      setMarkingsLoadError(linksResult.error);
      if (linksResult.error) {
        toast({ title: "Link saved, but the list could not refresh", description: "Retry loading associated Markings.", variant: "destructive" });
        return;
      }
      const linkForMarking =
        markingId != null
          ? linksResult.links.find((l) => l.markingId === markingId) ?? null
          : linksResult.links[0] ?? null;
      setCoverMarkingLink(linkForMarking);
      try {
        const markings = await loadAssociatedMarkingsForCover(linksResult.links);
        setAssociatedMarkings(markings);
      } catch {
        setMarkingsLoadError("Could not load associated Marking previews.");
        toast({ title: "Link saved, but the previews could not refresh", description: "Retry loading associated Markings.", variant: "destructive" });
      }
    } catch (err: unknown) {
      const ax = err as { response?: { data?: { detail?: string; non_field_errors?: string[] } } };
      const detail = ax.response?.data?.detail ?? ax.response?.data?.non_field_errors?.[0];
      setLinkMarkingError(
        typeof detail === "string" ? detail : "Could not link marking. It may already be linked.",
      );
    } finally {
      setLinkMarkingBusy(false);
    }
  };

  const openEditCover = () => {
    if (coverPk == null) return;
    if (!requireAuth()) return;
    const target =
      markingId != null
        ? `/record/${markingId}/cover/${coverPk}/edit`
        : `/covers/${coverPk}/edit`;
    navigate(target, {
      state: { from: location.pathname + location.search },
    });
  };

  // Create Similar (Trello T44): a NEW cover under the same marking, prefilled
  // from this one (or standalone when this Cover has no parent Marking).
  const openCreateSimilarCover = () => {
    if (coverPk == null) return;
    if (!requireAuth()) return;
    const target =
      markingId != null
        ? `/record/${markingId}/cover/new?copy=${coverPk}`
        : `/contribute?copyCover=${coverPk}`;
    navigate(target, {
      state: { from: location.pathname + location.search },
    });
  };

  const goMarkingView = (markingIdTarget: number) => {
    navigate(`/record/${markingIdTarget}`, {
      state: { from: location.pathname + location.search },
    });
  };

  // issues.md 114 / Trello T38, applied to the cover screen on 2026-09-21.
  // This picker had the identical defect the marking screen's did -- a bare
  // `marking.code ?? \`Marking #${id}\`` -- and had simply not been reported.
  // On woco.dev every sampled row at one post office had NO code at all.
  const markingMoveTargets = useMemo(
    () =>
      associatedMarkings
        .map(({ marking, defaultImageUrl }) => describeMarkingTarget(marking, defaultImageUrl))
        .sort(compareMarkingTargets),
    [associatedMarkings],
  );
  const linkMarkingTargets = useMemo(
    () => linkSearchReady && !linkSearch.isFetching
      ? (linkSearch.data?.results ?? []).map((record) => describeMarkingTarget(record))
      : [],
    [linkSearchReady, linkSearch.isFetching, linkSearch.data],
  );
  const linkedMarkingStatuses = useMemo(
    () => new Map(coverMarkingLinks.map((link) => [
      link.markingId,
      coverLinkReviewBadgeLabel(link.reviewStatus),
    ])),
    [coverMarkingLinks],
  );

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col">
        <Navigation />
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="focus:outline-none flex-1 flex items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </main>
        <Footer />
      </div>
    );
  }

  if (error || !cover || coverPk == null) {
    return (
      <div className="min-h-screen flex flex-col">
        <Navigation />
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="focus:outline-none flex-1 flex flex-col items-center justify-center gap-4 px-4">
          {loadFailed ? (
            <LoadFailed
              message={`${error ?? "Could not load the Cover."} Check your connection, then try again.`}
              onRetry={() => setLoadAttempt((attempt) => attempt + 1)}
            />
          ) : (
            <p className="text-muted-foreground text-center">
              {error || "Cover not found"}
            </p>
          )}
          <Button variant="outline" onClick={handleBack}>
            Back
          </Button>
        </main>
        <Footer />
      </div>
    );
  }

  const galleryImages = buildCoverGalleryImages(images);
  const canManageImages = isStaff && !cover.isRemoved;
  // A removed (recycle-binned) cover is read-only: no edits until it is restored
  // (mirrors the marking record UI).
  const canSubmitEdit =
    user != null && coverPk != null && !cover.isRemoved;

  const datesText =
    cover.datesSeen.length > 0
      ? cover.datesSeen.map(formatCoverDate).filter(Boolean).join("\n")
      : EMPTY;

  const institutionalText =
    cover.isInstitutional === true
      ? "Yes"
      : cover.isInstitutional === false
        ? "No"
        : EMPTY;

  const backstampText = coverMarkingLink?.isBackstamp ? "Yes" : "No";

  // PoC: the page is titled with where the cover is from, taken from its town postmark when one
  // is linked (otherwise its first linked marking), with one line that sums it up.
  const originMarking =
    (
      associatedMarkings.find((row) => String(row.marking.type).toUpperCase() === "TOWNMARK") ??
      associatedMarkings[0]
    )?.marking ?? null;
  const originPlace = originMarking
    ? [originMarking.town, originMarking.state].filter((part) => part && part.trim()).join(", ")
    : "";
  const pageTitle = originPlace ? `Cover from ${originPlace}` : "Cover";
  const coverTypeText = coverTypeLabel(cover.type);
  const pageSummary = [
    coverTypeText && coverTypeText !== EMPTY ? `${coverTypeText}.` : "",
    datesText !== EMPTY ? `Dated ${datesText.split("\n").join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  // Count every associated marking, not just ratemarks: the header is labeled
  // "Associated Markings" and the list below renders all of them.
  const associatedMarkingCount = associatedMarkings.length;
  // While the links or their previews are being read again and there is
  // nothing to show yet, the card says it is loading: not "(0)" and not "No
  // markings linked to this cover yet." (Trello T136).
  const markingsUnsettled = linkMarkingLinksBusy && associatedMarkings.length === 0;
  // Workspace issues.md #180 / Trello T37: the move control stays on screen
  // whenever the editor may manage images; a missing destination disables it
  // with a visible reason instead of hiding it (issues.md 166 on the marking
  // screen). Permission (`canManageImages`) still decides whether it renders.
  const moveToMarkingReason = moveToMarkingDisabledReason({
    associatedMarkingCount,
    loadError: markingsLoadError,
  });
  const cropEligibleMarkings = imagelessAssociatedMarkings(associatedMarkings);
  const cropIntoMarkingReason = cropIntoMarkingDisabledReason({
    associatedMarkingCount,
    eligibleCount: cropEligibleMarkings.length,
    loadError: markingsLoadError,
  });
  const cropTargets = cropEligibleMarkings
    .map(({ marking, defaultImageUrl }) => describeMarkingTarget(marking, defaultImageUrl))
    .sort(compareMarkingTargets);
  const cropTarget = cropEligibleMarkings.find((row) => row.marking.id === cropTargetMarkingId) ?? null;
  const cropSourceImage = cropImageIndex != null ? images[cropImageIndex] ?? null : null;
  const beginCropIntoMarking = (index: number) => {
    if (cropIntoMarkingReason != null) return;
    setCropImageIndex(index);
    if (cropEligibleMarkings.length === 1) {
      setCropTargetMarkingId(cropEligibleMarkings[0].marking.id);
      setCropPickerOpen(false);
    } else {
      setCropTargetMarkingId(null);
      setCropPickerOpen(true);
    }
  };
  const finishCropIntoMarking = async () => {
    const links = associatedMarkings.map((row) => row.link);
    try {
      const refreshed = await loadAssociatedMarkingsForCover(links);
      setAssociatedMarkings(refreshed);
      setMarkingsLoadError(null);
      toast({
        title: "Crop added to the marking",
        description: cropTarget
          ? `${describeMarkingTarget(cropTarget.marking).title} now has its first image.`
          : undefined,
      });
    } catch {
      setMarkingsLoadError("The crop was saved, but the marking previews could not refresh.");
    }
  };

  // PoC: the cover's facts, built once here and placed in the left column below the picture.
  // The facts come first; the two secondary actions follow them and may wrap.
  const coverDetailsCard = (
            <Card className="shadow-archival-md">
              <CardHeader>
                <CardTitle className="font-heading text-lg">Cover Details</CardTitle>
              </CardHeader>
              <CardContent>
                {coverMarkingLink && coverMarkingLink.reviewStatus !== "approved" && (
                  <div className="mb-4 space-y-2">
                    <Badge
                      variant={
                        coverMarkingLink.reviewStatus === "pending"
                          ? "secondary"
                          : coverMarkingLink.reviewStatus === "needs_revision"
                            ? "outline"
                            : "destructive"
                      }
                      className="font-normal"
                    >
                      {coverLinkReviewBadgeLabel(coverMarkingLink.reviewStatus)}
                    </Badge>
                    {(coverMarkingLink.reviewStatus === "needs_revision" ||
                      coverMarkingLink.reviewStatus === "rejected") &&
                      (coverMarkingLink.reviewNotes ?? "").trim().length > 0 && (
                        <p className="text-sm text-muted-foreground whitespace-pre-wrap border-l-2 border-border pl-2">
                          <span className="font-medium text-foreground">Editor note: </span>
                          {coverMarkingLink.reviewNotes}
                        </p>
                      )}
                  </div>
                )}
                <CoverRecordDetailFields
                  type={coverTypeLabel(cover.type)}
                  date={datesText}
                  institutionallyOwned={institutionalText}
                  backstamp={backstampText}
                  catalogCode={cover.code}
                  showCatalogCode={isStaff}
                  submittedBy={cover.submitterName}
                  description={cover.description}
                />
                {cover.canRemove && (
                  <div className="mt-4 pt-4 border-t border-border flex justify-end">
                    {cover.isRemoved ? (
                      <Button variant="outline" size="sm" onClick={() => setRestoreOpen(true)}>
                        <Trash2 className="mr-2 h-4 w-4" />
                        Restore Cover
                      </Button>
                    ) : (
                      <Button variant="destructive" size="sm" onClick={() => setRemoveOpen(true)}>
                        <Trash2 className="mr-2 h-4 w-4" />
                        Remove Cover
                      </Button>
                    )}
                  </div>
                )}
                {canSubmitEdit && (
                  <div className="mt-5 flex flex-wrap gap-2 border-t border-border pt-5">
                    <Button
                      variant="outline"
                      className="h-auto min-h-11 whitespace-normal text-left"
                      onClick={openCreateSimilarCover}
                    >
                      <Copy className="mr-2 h-4 w-4 shrink-0" />
                      {SUBMISSION_LABELS.action.createSimilarCover}
                    </Button>
                    <Button
                      variant="outline"
                      className="h-auto min-h-11 whitespace-normal text-left"
                      onClick={openEditCover}
                    >
                      <Pencil className="mr-2 h-4 w-4 shrink-0" />
                      {SUBMISSION_LABELS.action.submitEditToCover}
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
  );

  return (
    <>
      <PageTitle title={pageTitle} />
      {confirmDialog}
      <EntryDetailLayout
        onBack={handleBack}
        eyebrow={originPlace ? `Cover - #${cover.id}` : `#${cover.id}`}
        title={pageTitle}
        summary={pageSummary || undefined}
        headerAction={
          !cover.isRemoved ? <AdminEditLink user={user} kind="cover" recordId={cover.id} /> : undefined
        }
        beforeColumns={canReviewCover && (
          <Card className="shadow-archival-lg border-primary/20">
            <CardHeader>
              <CardTitle className="font-heading text-lg">Review this cover</CardTitle>
              <p className="text-sm text-muted-foreground">
                Choose Approve, Reject, or Return.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="cover-detail-review-notes">Comment</Label>
                <Textarea
                  id="cover-detail-review-notes"
                  placeholder="Optional for approvals, required for rejection/revision."
                  rows={4}
                  value={coverReviewNotes}
                  onChange={(e) => {
                    setCoverReviewNotes(e.target.value);
                    if (coverReviewError && e.target.value.trim()) setCoverReviewError(null);
                  }}
                  disabled={coverReviewBusy}
                  className={`resize-none ${coverReviewError ? "border-destructive" : ""}`}
                />
                {coverReviewError ? (
                  <p className="text-sm text-destructive">{coverReviewError}</p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2 pt-2">
                <Button
                  type="button"
                  onClick={() => void submitCoverReview("approve")}
                  disabled={coverReviewBusy}
                  className="bg-green-700 hover:bg-green-800 active:bg-green-900"
                >
                  <CheckCircle className="mr-2 h-4 w-4" />
                  {coverReviewBusy ? "Submitting..." : "Approve"}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => void submitCoverReview("reject")}
                  disabled={coverReviewBusy}
                >
                  <XCircle className="mr-2 h-4 w-4" />
                  Reject
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void submitCoverReview("request-revision")}
                  disabled={coverReviewBusy}
                >
                  <MessageSquare className="mr-2 h-4 w-4" />
                  Return
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
        hero={
          <>
            <EntryImageGalleryCard
              images={galleryImages}
              pictureOf="Cover with a marking"
              picturePlace={originPlace}
              showSubjectBadge={false}
              carouselApi={api}
              setCarouselApi={setApi}
              currentIndex={current}
              canSetDefaultImage={canManageImages}
              settingDefaultImage={reorderingImages}
              onSetDefaultImage={setImageAsDefault}
            />
            {/* PoC: with no picture there is nothing to list, so this card is left out; the slim
                panel above already says there is no image yet. */}
            {galleryImages.length > 0 && (
            <EntryAssociatedThumbnailsCard
              images={galleryImages}
              carouselApi={api}
              currentIndex={current}
              // Issue #138: must not read the same as the marking screen's card.
              title={ENTRY_LABELS.associatedThumbnails.cover}
              emptyMessage="No images linked to this cover yet."
              canReorder={canManageImages && galleryImages.length > 1}
              reorderingImages={reorderingImages}
              deletingImageId={deletingImageId}
              onMoveBy={moveImageBy}
              onSetDefault={setImageAsDefault}
              onDeleteImage={canManageImages ? handleDeleteImage : undefined}
              onMoveImage={
                canManageImages
                  ? (index) => {
                      // The button is disabled while a reason stands; this
                      // guard only covers a stale click during a reload.
                      if (moveToMarkingReason != null) return;
                      setMoveImageIndex(index);
                      setMoveImageTargetMarkingId(
                        associatedMarkings[0]?.marking.id ?? null,
                      );
                      setMoveImageView("FULL");
                      setMoveImageError(null);
                    }
                  : undefined
              }
              moveImageLabel="Move to marking"
              moveImageDisabledReason={moveToMarkingReason}
              onCropImage={canManageImages ? beginCropIntoMarking : undefined}
              cropImageLabel="Crop into marking"
              cropImageDisabledReason={cropIntoMarkingReason}
              onRotateImage={
                canManageImages ? (index) => setRotateImageTarget(images[index] ?? null) : undefined
              }
              onEditCaption={
                canManageImages ? (index) => setCaptionImageTarget(images[index] ?? null) : undefined
              }
            />
            )}
          </>
        }
        leftColumn={
          <>
            {cover.isRemoved && (
              <div className="flex items-center gap-2 rounded-md border border-muted bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
                <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>This cover has been marked for removal.</span>
              </div>
            )}
            {coverDetailsCard}
            {canViewHistory && (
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
                unavailableMessage={
                  markingId == null
                    ? "Open this cover from a marking record to view audit history."
                    : undefined
                }
                onRestoreVersion={isStaff && !cover.isRemoved ? setRestoreVersionNo : undefined}
              />
            )}
          </>
        }
        rightColumn={
          <>
            <Card className="shadow-archival-md">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <CardTitle className="font-heading text-lg">
                    {/* No count after a failed load: "(0)" would say there are none (Trello T136). */}
                    Associated Markings{markingsLoadError || markingsUnsettled ? "" : ` (${associatedMarkingCount})`}
                  </CardTitle>
                  {isStaff && !cover.isRemoved && (
                    <Button
                      variant="outline"
                      // Wraps rather than widening the page at 320 px with text spacing (WCAG 1.4.12).
                      className="h-auto min-h-11 whitespace-normal"
                      onClick={() => {
                        setLinkMarkingQuery("");
                        setLinkMarkingPage(1);
                        setLinkMarkingSelectedId(null);
                        setLinkMarkingIsBackstamp(false);
                        setLinkMarkingError(null);
                        setLinkMarkingOpen(true);
                      }}
                    >
                      <Plus className="mr-2 h-4 w-4" />
                      Link Existing Marking
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="space-y-4 pt-0">
                {markingsLoadError && (
                  <p role="alert" className="text-sm text-destructive rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2">
                    {markingsLoadError}{" "}
                    <Button type="button" variant="link" disabled={linkMarkingLinksBusy} onClick={() => void retryAssociatedMarkings()}>
                      Retry
                    </Button>
                  </p>
                )}
                {markingsUnsettled ? (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Loading markings...
                  </p>
                ) : associatedMarkings.length === 0 && !markingsLoadError ? (
                  <p className="text-sm text-muted-foreground">No markings linked to this cover yet.</p>
                ) : (
                  <div className="space-y-4">
                    {associatedMarkings.map(({ marking, defaultImageUrl }) => (
                      <AssociatedMarkingPreviewCard
                        key={marking.id}
                        marking={marking}
                        defaultImageUrl={defaultImageUrl}
                        onOpenMarking={() => goMarkingView(marking.id)}
                      />
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <EntryCitationsCard
              citations={citations}
              emptyMessage="No citations linked to this cover yet."
            />
          </>
        }
      />


      <Dialog
        open={moveImageIndex != null}
        onOpenChange={(open) => {
          if (moveImageBusy) return;
          if (!open) setMoveImageIndex(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Move Image to Marking</DialogTitle>
            <DialogDescription>
              Reassign this image from the cover to one of its associated markings.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1">
              <EntryTargetPicker
                targets={markingMoveTargets}
                selectedId={moveImageTargetMarkingId}
                onSelect={(id) => {
                  setMoveImageTargetMarkingId(id);
                  setMoveImageError(null);
                }}
                disabled={moveImageBusy}
                filterLabel="Target marking"
                filterPlaceholder="Search by code, inscription, shape..."
                emptyMessage="No markings match that search."
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="move-img-marking-view">Image view</Label>
              <Select
                value={moveImageView}
                onValueChange={(v) => setMoveImageView(v)}
                disabled={moveImageBusy}
              >
                <SelectTrigger id="move-img-marking-view">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="FULL">Full</SelectItem>
                  <SelectItem value="DETAIL">Detail</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {moveImageError && <p className="text-sm text-destructive">{moveImageError}</p>}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setMoveImageIndex(null)}
              disabled={moveImageBusy}
            >
              Cancel
            </Button>
            <Button
              onClick={() => void handleMoveImageToMarking()}
              disabled={moveImageBusy || moveImageTargetMarkingId == null}
            >
              {moveImageBusy ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Moving...
                </>
              ) : (
                "Move Image"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={cropPickerOpen}
        onOpenChange={(open) => {
          setCropPickerOpen(open);
          if (!open) setCropImageIndex(null);
        }}
      >
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Crop into which Marking?</DialogTitle>
            <DialogDescription>
              Only associated Markings that have no image yet are offered. The cover keeps the original.
            </DialogDescription>
          </DialogHeader>
          <EntryTargetPicker
            targets={cropTargets}
            selectedId={cropTargetMarkingId}
            onSelect={(id) => setCropTargetMarkingId(id)}
            filterLabel="Marking to crop into"
            filterPlaceholder="Search by code, inscription, shape..."
            emptyMessage="No markings match that search."
          />
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setCropPickerOpen(false);
                setCropImageIndex(null);
              }}
            >
              Cancel
            </Button>
            <Button disabled={cropTargetMarkingId == null} onClick={() => setCropPickerOpen(false)}>
              Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CropImageDialog
        open={cropImageIndex != null && !cropPickerOpen && cropTarget != null}
        onOpenChange={(open) => {
          if (!open) {
            setCropImageIndex(null);
            setCropTargetMarkingId(null);
          }
        }}
        imageId={cropSourceImage?.imageId ?? null}
        imageUrl={cropSourceImage?.imageUrl ?? null}
        destination={
          cropTarget
            ? {
                subjectType: "MARKING",
                subjectId: cropTarget.marking.id,
                imageView: "FULL",
                label: describeMarkingTarget(cropTarget.marking).title,
              }
            : undefined
        }
        onCropped={finishCropIntoMarking}
      />

      <Dialog
        open={linkMarkingOpen}
        onOpenChange={(open) => {
          if (linkMarkingBusy) return;
          setLinkMarkingOpen(open);
          if (!open) {
            setLinkMarkingQuery("");
            setLinkMarkingPage(1);
            setLinkMarkingSelectedId(null);
            setLinkMarkingIsBackstamp(false);
            setLinkMarkingError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Link Existing Marking</DialogTitle>
            <DialogDescription>
              Search the catalog by town, Region, inscription, shape, color, or Marking code.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <EntryTargetPicker
              targets={linkMarkingTargets}
              selectedId={linkMarkingSelectedId}
              onSelect={(id) => {
                setLinkMarkingSelectedId(id);
                setLinkMarkingError(null);
              }}
              filterLabel="Search Markings"
              filterPlaceholder="Town, Region, inscription, or code"
              emptyMessage={
                !linkMarkingQuery.trim() ? "Enter a search to find a Marking." :
                !linkSearchReady || linkSearch.isFetching ? "Searching..." :
                linkSearch.isError ? "Search failed." : "No Markings found."
              }
              disabled={linkMarkingBusy}
              selectionDisabled={linkMarkingLinksBusy || !!linksLoadError || linkSearch.isFetching || !linkSearchReady}
              serverSearch={{
                query: linkMarkingQuery,
                onQueryChange: (query) => {
                  setLinkMarkingQuery(query);
                  setLinkMarkingPage(1);
                  setLinkMarkingSelectedId(null);
                  setLinkMarkingError(null);
                },
              }}
              linkedTargets={linkedMarkingStatuses}
              onOpenTarget={(id) => goMarkingView(id)}
            />
            {linkSearchReady && linkSearch.isError && (
              <p className="text-sm text-destructive">Search failed. <Button type="button" variant="link" onClick={() => void linkSearch.refetch()}>Retry</Button></p>
            )}
            {linksLoadError && (
              <p className="text-sm text-destructive">{linksLoadError} <Button type="button" variant="link" onClick={() => void retryAssociatedMarkings()}>Retry associated Markings</Button></p>
            )}
            {linkSearchReady && !linkSearch.isFetching && linkSearch.data && linkSearch.data.count > 10 && (
              <Pagination>
                <PaginationContent>
                  <PaginationItem>
                    <PaginationPrevious
                      disabled={linkMarkingPage === 1}
                      onClick={() => { setLinkMarkingPage((page) => Math.max(1, page - 1)); setLinkMarkingSelectedId(null); }}
                    />
                  </PaginationItem>
                  <PaginationItem className="text-sm">Page {linkMarkingPage} of {Math.ceil(linkSearch.data.count / 10)}</PaginationItem>
                  <PaginationItem>
                    <PaginationNext
                      disabled={!linkSearch.data.next}
                      onClick={() => { if (linkSearch.data?.next) { setLinkMarkingPage((page) => page + 1); setLinkMarkingSelectedId(null); } }}
                    />
                  </PaginationItem>
                </PaginationContent>
              </Pagination>
            )}
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={linkMarkingIsBackstamp}
                onCheckedChange={(value) => setLinkMarkingIsBackstamp(value === true)}
                disabled={linkMarkingBusy}
              />
              Backstamp
            </label>
            {linkMarkingError && <p className="text-sm text-destructive">{linkMarkingError}</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLinkMarkingOpen(false)} disabled={linkMarkingBusy}>
              Cancel
            </Button>
            <Button
              onClick={() => void handleLinkExistingMarking()}
              disabled={linkMarkingBusy || linkMarkingSelectedId == null || !!linksLoadError || linkMarkingLinksBusy || !linkSearchReady || linkSearch.isFetching || linkSearch.isError}
            >
              {linkMarkingBusy ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Linking...
                </>
              ) : (
                "Link Marking"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={removeOpen} onOpenChange={(open) => !removing && setRemoveOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove Cover</DialogTitle>
            <DialogDescription>
              This moves the cover to the recycle bin and hides it from the public catalog.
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
              {removing ? "Removing..." : "Remove Cover"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ImageCaptionDialog
        open={captionImageTarget != null}
        onOpenChange={(open) => {
          if (!open) setCaptionImageTarget(null);
        }}
        caption={captionImageTarget?.imageDescription ?? ""}
        onSave={async (caption) => {
          const imageId = captionImageTarget?.imageId;
          if (imageId == null || imageId <= 0 || coverPk == null) {
            return "This image has not been saved to the catalog yet.";
          }
          const result = await updateImageCaption(imageId, caption);
          if (result.ok === false) return result.message;
          toast({ title: "Caption saved" });
          setImages(await getImagesForSubject({ subjectType: "COVER", subjectId: coverPk }));
          setHistoryReloadKey((key) => key + 1);
          return null;
        }}
      />

      <RestoreVersionDialog
        open={restoreVersionNo != null}
        onOpenChange={(open) => {
          if (!open) setRestoreVersionNo(null);
        }}
        entryLabel="cover"
        versionNo={restoreVersionNo}
        loadPreview={() =>
          coverPk != null && restoreVersionNo != null
            ? getCoverRestorePreview(coverPk, restoreVersionNo)
            : Promise.resolve({ ok: false as const, message: "This record has no versions to restore." })
        }
        onConfirm={async () => {
          if (coverPk == null || restoreVersionNo == null) return "This record has no versions to restore.";
          const result = await restoreCoverVersion(coverPk, restoreVersionNo);
          if (result.ok === false) return result.message;
          toast({ title: `Restored from version ${restoreVersionNo}` });
          await reloadCover();
          setImages(await getImagesForSubject({ subjectType: "COVER", subjectId: coverPk }));
          await refreshCoverMarkingLink();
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
        description="Turn the image until the cover reads upright, then save. It replaces this image; the original file is kept."
        onSave={async (angle) => {
          const imageId = rotateImageTarget?.imageId;
          if (imageId == null || imageId <= 0 || coverPk == null) {
            return "This image has not been saved to the catalog yet.";
          }
          const result = await rotateImage(imageId, angle);
          if (result.ok === false) return result.message;
          toast({ title: "Rotation saved" });
          setImages(await getImagesForSubject({ subjectType: "COVER", subjectId: coverPk }));
          setHistoryReloadKey((key) => key + 1);
          return null;
        }}
      />

      <AlertDialog open={restoreOpen} onOpenChange={(open) => !restoring && setRestoreOpen(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restore Cover</AlertDialogTitle>
            <AlertDialogDescription>
              This returns the cover to the public catalog.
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
              {restoring ? "Restoring..." : "Restore Cover"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default CoverDetailPage;
