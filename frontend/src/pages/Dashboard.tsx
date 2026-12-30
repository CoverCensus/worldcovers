import type { Submission } from "@/services/submissions";
import { submissionImageMetasFromSubmittedData, submissionMetaImageUrl } from "@/lib/submissionImages";

import { Navigation } from "@/components/Navigation";
import { MAIN_CONTENT_ID } from "@/components/SkipLink";
import { EditorNavigation } from "@/components/EditorNavigation";
import { Footer } from "@/components/Footer";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import { Archive, ArchiveRestore, ArrowDown, ArrowLeft, ArrowUp, Calendar, Loader2, Pencil, Plus, Search as SearchIcon, SlidersHorizontal } from "lucide-react";
import { useState, useEffect, useMemo, useRef } from "react";
import { Link, useNavigate, useLocation, useSearchParams } from "react-router-dom";
import { useToast } from "@/hooks/use-toast";
import {
  submissionCardPresentation,
  isCoverSubmissionData,
  materializedCoverIdFromSubmission,
  parentMarkingIdFromSubmission,
  type SubmissionCardPresentation,
} from "@/lib/submissionDisplay";
import { useAuth } from "@/hooks/useAuth";
import { useSiteInfo } from "@/hooks/useSiteInfo";
import { pluralizeLabel, resolveSiteBrand } from "@/services/site";
import imageNotAvailable from "@/assets/image-not-available.svg";
import { cn } from "@/lib/utils";
import { coverTypeLabel } from "@/lib/coverTypes";
import {
  normalizeImageUrl,
  getRecycleBinMarkings,
  restoreMarking,
  type MarkingRecord,
} from "@/services/markings";
import { getRecycleBinCovers, type RecycleBinCover } from "@/services/covers";
import {
  archiveSubmission,
  listSubmissions,
  listMySubmissions,
  restoreSubmission,
} from "@/services/submissions";
import {
  deleteSubmissionBatch,
  listSubmissionBatches,
  type SubmissionBatchSummary,
} from "@/services/submissionBatches";
import { BulkReviewBar } from "@/components/BulkReviewBar";
import { PendingLoginRequestsCard } from "@/components/PendingLoginRequestsCard";
import { SubmissionCountsBar, type SubmissionCountTarget } from "@/components/SubmissionCountsBar";
import { LoadFailed } from "@/components/LoadFailed";
import { getStatusBadge, statusColorClass } from "@/lib/statusBadge";
import { dashboardItemTarget, type DashboardOpenable } from "@/lib/dashboardItemTarget";
import { catalogHref } from "@/lib/catalogParams";
import { Checkbox } from "@/components/ui/checkbox";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { useFilterOptions } from "@/hooks/useFilterOptions";
import {
  buildDashboardParams,
  dashboardHref,
  DEFAULT_SOURCE,
  editorOrderingParam,
  parseDashboardParams,
  rememberDashboardLocation,
  type DashboardParams,
  type DashboardSource,
} from "@/lib/dashboardParams";
import { useDebounce } from "@/hooks/useDebounce";

const noImageClassName = "w-full h-full min-w-0 min-h-0 object-cover bg-muted";

/** Matches Catalog Search's DEBOUNCE_MS -- one round trip per pause, not per key. */
const EDITOR_DEBOUNCE_MS = 800;
/** Only a well-formed date goes to the API; see the editorFrom/editorTo note. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function resolveSubmissionImageUrl(c: Submission): string | null {
  const direct = normalizeImageUrl(c.imageUrl);
  if (direct) return direct;
  for (const url of c.submittedData.marking_images ?? []) {
    const normalized = normalizeImageUrl(url);
    if (normalized) return normalized;
  }
  for (const meta of submissionImageMetasFromSubmittedData(c.submittedData)) {
    const url = submissionMetaImageUrl(meta);
    if (url) return normalizeImageUrl(url);
  }
  return null;
}

type DashboardTab = "submissions" | "editor";

interface DashboardItem {
  id: number;
  name: string;
  presentation: SubmissionCardPresentation;
  town: string;
  state: string;
  shape?: string;
  color?: string;
  status: string;
  created_at: string;
  updated_at: string;
  description?: string;
  image_url: string | null;
  marking_id?: number | null;
  cover_id?: number | null;
  /** True when this is an edit to an existing catalog entry. */
  isCatalogEdit?: boolean;
  /** True when this submission is a cover (vs a marking); routes editing to CoverEdit. */
  isCover?: boolean;
  /** Parent marking id for a cover submission; needed to build the CoverEdit route. */
  cover_parent_marking_id?: number | null;
  /** SubmissionBatch id when this submission belongs to a batch. */
  batch_id?: number | null;
  /** Total submissions in the batch, if known. */
  batch_item_count?: number | null;
}

/** Submission row shown in the editor dashboard history list. */
interface EditorHistoryItem {
  id: number;
  contributor_username: string;
  presentation: SubmissionCardPresentation;
  state_display: string;
  town_display: string;
  shape_display: string;
  color_display: string;
  marking_id: number | null;
  cover_id: number | null;
  status: string;
  created_at: string;
  updated_at: string;
  review_notes: string | null;
  image_url: string | null;
  isCover?: boolean;
  /** SubmissionBatch id when this submission belongs to a batch. */
  batch_id?: number | null;
  /** Total submissions in the batch, if known. */
  batch_item_count?: number | null;
  /** Issue #89 archive state; only populated on the archived (recycle bin) list. */
  is_archived?: boolean;
  archived_at?: string | null;
  archived_by_username?: string | null;
  archive_reason?: string;
}

function dashboardDate(value: string): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString();
}

function formatDraftBatchCounts(batch: SubmissionBatchSummary): string {
  const covers = batch.coverCount;
  const markings = batch.markingCount;
  const links = batch.linkCount;
  return [
    `${covers} ${covers === 1 ? "Cover" : "Covers"}`,
    `${markings} ${markings === 1 ? "Marking" : "Markings"}`,
    `${links} ${links === 1 ? "link" : "links"}`,
  ].join(", ");
}

function SubmissionSummaryFields({
  presentation,
  updatedAt,
  compact = false,
}: {
  presentation: SubmissionCardPresentation;
  updatedAt: string;
  compact?: boolean;
}) {
  const updated = dashboardDate(updatedAt);
  const fields = updated
    ? [...presentation.fields, { label: "Last updated", value: updated }]
    : presentation.fields;
  if (fields.length === 0) return null;

  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-x-6 gap-y-1",
        compact ? "mt-1 text-xs sm:grid-cols-2" : "text-sm sm:grid-cols-2",
      )}
    >
      {fields.map((field) => (
        <div key={`${field.label}-${field.value}`}>
          <span className="text-muted-foreground">{field.label}:</span>{" "}
          <span className="text-foreground">{field.value}</span>
        </div>
      ))}
    </div>
  );
}

type SortDir = "asc" | "desc";

type MySubmissionsSortField = "status" | "state" | "town" | "shape" | "color" | "submitted";
type EditorHistorySortField = "status" | "state" | "town" | "shape" | "color" | "submitted";

type SortEntry<F extends string> = { field: F; dir: SortDir };

function SortableLabel<F extends string>({
  htmlFor,
  label,
  field,
  currentSort,
  onToggle,
}: {
  htmlFor?: string;
  label: string;
  field: F;
  currentSort: SortEntry<F>[];
  onToggle: (field: F, dir: SortDir) => void;
}) {
  const entry = currentSort.find((e) => e.field === field) ?? null;
  const isAsc = entry?.dir === "asc";
  const isDesc = entry?.dir === "desc";
  return (
    <div className="group flex items-center gap-1">
      <Label htmlFor={htmlFor}>{label}</Label>
      <button
        type="button"
        aria-label={`Sort by ${label} ascending`}
        aria-pressed={isAsc}
        onClick={() => onToggle(field, "asc")}
        className={cn(
          "p-0.5 rounded hover:bg-muted transition-opacity",
          isAsc
            ? "text-foreground opacity-100"
            : "text-muted-foreground opacity-0 group-hover:opacity-100 focus:opacity-100",
        )}
      >
        <ArrowUp className="h-3 w-3" />
      </button>
      <button
        type="button"
        aria-label={`Sort by ${label} descending`}
        aria-pressed={isDesc}
        onClick={() => onToggle(field, "desc")}
        className={cn(
          "p-0.5 rounded hover:bg-muted transition-opacity",
          isDesc
            ? "text-foreground opacity-100"
            : "text-muted-foreground opacity-0 group-hover:opacity-100 focus:opacity-100",
        )}
      >
        <ArrowDown className="h-3 w-3" />
      </button>
    </div>
  );
}

/** Build compact page numbers for pagination (shared with Catalog Search) */
function getPaginationPages(currentPage: number, totalPages: number): (number | "ellipsis")[] {
  const delta = 2;
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: (number | "ellipsis")[] = [1];
  if (currentPage > delta + 2) pages.push("ellipsis");
  const start = Math.max(2, currentPage - delta);
  const end = Math.min(totalPages - 1, currentPage + delta);
  for (let i = start; i <= end; i++) pages.push(i);
  if (currentPage < totalPages - delta - 1) pages.push("ellipsis");
  pages.push(totalPages);
  return pages;
}

/** Placeholder when image is missing or fails to load. Matches Catalog Search. */
function ImageOrPlaceholder({
  src,
  alt,
  className,
}: {
  src: string | null;
  alt: string;
  className?: string;
}) {
  const [error, setError] = useState(false);
  if (error) {
    return (
      <img
        src={imageNotAvailable}
        alt="No image available"
        className={cn(noImageClassName, className)}
      />
    );
  }
  if (!src) {
    return (
      <img
        src={imageNotAvailable}
        alt="No image available"
        className={cn(noImageClassName, className)}
      />
    );
  }
  return <img src={src} alt={alt} className={className} onError={() => setError(true)} />;
}

interface DashboardProps {
  initialTab?: DashboardTab;
}

const Dashboard = ({ initialTab = "submissions" }: DashboardProps) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { toast } = useToast();
  const user = useAuth();
  const brand = resolveSiteBrand(useSiteInfo());
  const regionLabel = brand.regionLabel;
  const regionLower = regionLabel.toLowerCase();
  const regionPlural = pluralizeLabel(regionLabel);
  const regionPluralLower = regionPlural.toLowerCase();
  const [searchParams, setSearchParams] = useSearchParams();

  // Issue #87: the dashboard's view (tab, page, page size, sort, filters) is
  // backed by the URL so it survives the round trip to a detail screen, a
  // reload and the back button. Read once on mount -- after that this component
  // owns the state and writes it back out; re-reading would fight the user.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const initialParams = useMemo(() => parseDashboardParams(searchParams), []);

  const dashboardReturnState = () => ({
    fromDashboard: true,
    dashboardTab: activeTab,
  });

  // Concrete href back to the view currently on screen. Screens that take a
  // plain `from` string (CoverEdit, Contribute) navigate straight to it, so
  // handing them the query string is what preserves page size and filters (#87).
  const dashboardFrom = () => dashboardHref(searchParams.toString());

  // Resume a draft submission. Cover drafts edit through CoverEdit; marking drafts
  // through the Contribute form. A cover draft with no resolvable parent marking
  // falls back to the marking form rather than building a broken /record route.
  // `from` rides along so the form returns here (the dashboard view on screen)
  // on save/back instead of dumping the user on the parent marking record.
  const goEditDraft = (s: DashboardItem) => {
    const target = dashboardItemTarget(
      { ...s, status: "draft", batchId: s.batch_id ?? null },
      dashboardFrom(),
      dashboardReturnState(),
    );
    navigate(target.to, { state: target.state });
  };

  const goEditSubmission = (s: DashboardItem) => {
    const statusNorm = String(s.status || "").toLowerCase();
    const coverParentMarkingId = s.cover_parent_marking_id ?? s.marking_id ?? null;
    if (statusNorm === "pending" || statusNorm === "needs_revision" || statusNorm === "rejected") {
      if (s.isCover && coverParentMarkingId != null) {
        navigate(`/record/${coverParentMarkingId}/cover/new?edit=${s.id}`, {
          state: { from: dashboardFrom() },
        });
        return;
      }
      navigate(`/contribute?edit=${s.id}`, { state: { from: dashboardFrom() } });
      return;
    }

    if (s.isCover && s.cover_id != null) {
      // Approved cover submissions already have a materialized Cover row.
      // Edit that cover directly instead of sending an approved submission id
      // through the draft/resubmission endpoint.
      if (coverParentMarkingId != null) {
        navigate(`/record/${coverParentMarkingId}/cover/${s.cover_id}/edit`, {
          state: { from: dashboardFrom() },
        });
      } else {
        navigate(`/covers/${s.cover_id}/edit`, {
          state: { from: dashboardFrom() },
        });
      }
      return;
    }

    if (s.isCover && coverParentMarkingId != null) {
      // Returned cover submissions resume through CoverEdit with the
      // submission id. Routing to /edit/:markingId would open the parent
      // marking editor instead.
      navigate(`/record/${coverParentMarkingId}/cover/new?edit=${s.id}`, {
        state: { from: dashboardFrom() },
      });
      return;
    }

    if (s.marking_id != null) {
      navigate(`/edit/${s.marking_id}`, {
        state: { from: dashboardFrom(), fromDashboard: true, fromDashboardDirect: true },
      });
    }
  };

  const canEditSubmission = (s: DashboardItem): boolean => {
    const statusNorm = String(s.status || "").toLowerCase();
    if (statusNorm === "draft") return true;
    if (statusNorm === "pending" || statusNorm === "needs_revision" || statusNorm === "rejected") {
      return true;
    }

    if (s.isCover) {
      return s.cover_id != null;
    }

    if (statusNorm === "approved" && s.marking_id != null) return true;
    return (isSuperuser || isEditor) && s.marking_id != null;
  };

  // Issue #89: clear a reviewed entry off the review queue without deleting it.
  // Only approved / rejected / needs-revision qualify -- a pending entry has to
  // be decided first, and the backend enforces that too.
  const canArchive = (item: EditorHistoryItem): boolean =>
    ["approved", "rejected", "needs_revision"].includes(
      String(item.status || "").toLowerCase(),
    );

  const handleArchiveConfirm = async () => {
    if (!archiveTarget || archiving) return;
    setArchiving(true);
    setArchiveError(null);
    try {
      const res = await archiveSubmission(archiveTarget.id, archiveReason.trim() || undefined);
      if (res.ok) {
        toast({
          title: "Entry archived",
          description: "It is in the Archived list and can be restored at any time.",
        });
        setArchiveTarget(null);
        setArchiveReason("");
        setSubmissionsRefetchKey((k) => k + 1);
      } else {
        setArchiveError(`Could not archive. ${"message" in res ? res.message : "Try again."}`);
      }
    } finally {
      setArchiving(false);
    }
  };

  // Restore a soft-removed catalog marking straight from the recycle-bin list.
  // Previously this needed a trip to each record's detail page (#89).
  const handleRestoreMarking = async (marking: MarkingRecord) => {
    if (restoringMarkingId != null) return;
    setRestoringMarkingId(marking.id);
    try {
      const res = await restoreMarking(marking.id);
      if (res.ok) {
        toast({ title: "Marking restored", description: "It is back in the catalog." });
        setSubmissionsRefetchKey((k) => k + 1);
      } else {
        toast({
          title: "Could not restore",
          description: "message" in res ? res.message : "Could not restore marking.",
          variant: "destructive",
        });
      }
    } finally {
      setRestoringMarkingId(null);
    }
  };

  const handleRestoreArchived = async (item: EditorHistoryItem) => {
    if (restoringId != null) return;
    setRestoringId(item.id);
    try {
      const res = await restoreSubmission(item.id);
      if (res.ok) {
        toast({ title: "Entry restored", description: "It is back in the review queue." });
        setSubmissionsRefetchKey((k) => k + 1);
      } else {
        toast({
          title: "Could not restore",
          description: "message" in res ? res.message : "Could not restore this entry.",
          variant: "destructive",
        });
      }
    } finally {
      setRestoringId(null);
    }
  };

  const handleRemoveDraftBatchConfirm = async () => {
    if (!removeBatchTarget || removingBatch) return;
    const target = removeBatchTarget;
    setRemovingBatch(true);
    try {
      await deleteSubmissionBatch(target.id);
      setDraftBatches((prev) => prev.filter((b) => b.id !== target.id));
      setRemoveBatchTarget(null);
      toast({
        title: "Draft batch removed",
        description: `Draft Batch #${target.id} was removed.`,
      });
    } catch (error: unknown) {
      toast({
        title: "Could not remove draft batch",
        description:
          error instanceof Error ? error.message : "Could not remove this draft batch.",
        variant: "destructive",
      });
    } finally {
      setRemovingBatch(false);
    }
  };

  // Where a row opens: the image button, the title link and the status badge
  // all ask dashboardItemTarget (T97), so they cannot disagree. Issue #147:
  // state alone was not enough. It is dropped by a reload and never present
  // when someone opens the row in a new tab or follows a mailed link, and the
  // editor was then returned to a defaulted queue -- "repeat the entire search
  // process again including changing the number of records shown" (Todd Hause,
  // AL editor, 2026-08-31). dashboardFrom() is the view currently on screen,
  // query string and all, and rides in the return-to query.
  const openTarget = (item: DashboardOpenable & { batch_id?: number | null }) =>
    dashboardItemTarget(
      { ...item, batchId: item.batchId ?? item.batch_id ?? null },
      dashboardFrom(),
      dashboardReturnState(),
    );

  const goOpenDashboardItem = (item: DashboardOpenable & { batch_id?: number | null }) => {
    const target = openTarget(item);
    navigate(target.to, { state: target.state });
  };
  // `?tab=` wins when present; otherwise fall back to the route's initialTab so
  // the Navigation menu's location-state links keep working unchanged.
  const [activeTab, setActiveTab] = useState<DashboardTab>(
    searchParams.has("tab") ? initialParams.tab : initialTab,
  );

  // When returning from submission detail, switch to editor tab if requested
  useEffect(() => {
    const tab = (location.state as { tab?: DashboardTab } | null)?.tab;
    if (tab === "editor" || tab === "submissions") {
      setActiveTab(tab);
    }
  }, [location.state]);

  const [submissions, setSubmissions] = useState<DashboardItem[]>([]);
  const [draftBatches, setDraftBatches] = useState<SubmissionBatchSummary[]>([]);
  const [removeBatchTarget, setRemoveBatchTarget] = useState<SubmissionBatchSummary | null>(null);
  const [removingBatch, setRemovingBatch] = useState(false);
  const [loading, setLoading] = useState(true);
  // A load that failed is not an empty list (Trello T136): the page says the
  // submissions could not be loaded and offers to try again.
  const [submissionsLoadFailed, setSubmissionsLoadFailed] = useState(false);
  // The server gave some pages and then failed: what is listed is real but
  // not everything, and the page says so next to the list.
  const [submissionsIncomplete, setSubmissionsIncomplete] = useState(false);
  const [submissionsRefetchKey, setSubmissionsRefetchKey] = useState(0);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState(initialParams.submissions.page);
  const [goToPageInput, setGoToPageInput] = useState("");
  const [itemsPerPage, setItemsPerPage] = useState(initialParams.submissions.pageSize);

  // Editor tab: history of user submissions in assigned states, not full catalog.
  const [editorHistoryItems, setEditorHistoryItems] = useState<EditorHistoryItem[]>([]);
  // Recycle-bin markings shown when editorHistoryStatusFilter === "removed".
  // Kept separate from editorHistoryItems (submissions) because the rows are
  // markings and navigate to /record/:id instead of /submission/:id.
  const [removedMarkings, setRemovedMarkings] = useState<MarkingRecord[]>([]);
  // Recycle-bin covers shown alongside removedMarkings when the filter is
  // "removed". Loaded once (first page) and navigate to /covers/:id to restore.
  const [removedCovers, setRemovedCovers] = useState<RecycleBinCover[]>([]);
  const [editorHistoryFetching, setEditorHistoryFetching] = useState(false);
  const [editorHistoryError, setEditorHistoryError] = useState<string | null>(null);
  // Issue #89: archiving a reviewed entry off the queue. `archiveTarget` doubles
  // as the dialog's open flag; `archivingId` disables the row being acted on.
  const [archiveTarget, setArchiveTarget] = useState<EditorHistoryItem | null>(null);
  const [archiveReason, setArchiveReason] = useState("");
  // A failed archive is said in the dialog that asked, which stays open (Trello T136).
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [restoringId, setRestoringId] = useState<number | null>(null);
  const [restoringMarkingId, setRestoringMarkingId] = useState<number | null>(null);
  const [editorHistoryStatusFilter, setEditorHistoryStatusFilter] = useState(
    initialParams.editor.status,
  );
  const [editorStateFilter, setEditorStateFilter] = useState(initialParams.editor.state);
  // Issue #136: the queue defaults to every source. It used to default to the
  // VPHC ingest rows (issue #101, when that ingest was live and a "delete all
  // pending" would have swept up real human submissions), but the ingest is
  // drained and the default now hides the only rows anyone is waiting on --
  // a default that hides rows reads as missing data.
  //
  // ⚠ #101's protection has not gone away, it has moved: BulkReviewBar's
  // "Select all N matching" now spans human submissions by default, so the
  // count it shows is the control. Narrow the source before bulk-reviewing.
  const [editorSourceFilter, setEditorSourceFilter] = useState<DashboardSource>(
    initialParams.editor.source,
  );
  const [editorBatchFilter, setEditorBatchFilter] = useState<number | null>(
    initialParams.editor.batch,
  );
  const [selectedSubmissionIds, setSelectedSubmissionIds] = useState<number[]>([]);
  const [editorSearchQuery, setEditorSearchQuery] = useState(initialParams.editor.q);
  const [editorTownFilter, setEditorTownFilter] = useState(initialParams.editor.town);
  const [editorShapeFilter, setEditorShapeFilter] = useState(initialParams.editor.shape);
  const [editorColorFilter, setEditorColorFilter] = useState(initialParams.editor.color);
  const [editorDateFrom, setEditorDateFrom] = useState(initialParams.editor.from);
  const [editorDateTo, setEditorDateTo] = useState(initialParams.editor.to);
  const [submissionQueueSort, setSubmissionQueueSort] = useState<SortEntry<EditorHistorySortField>[]>(
    initialParams.editor.sort,
  );
  const toggleEditorHistorySort = (field: EditorHistorySortField, dir: SortDir) => {
    // Single-column sort: clicking an arrow replaces the sort. Clicking the
    // already-active direction clears the sort (returns to API order). The
    // previous "stack" behavior left "submitted desc" pinned as the primary
    // key, so secondary fields never affected order because created_at is
    // unique per row.
    setSubmissionQueueSort((prev) => {
      const current = prev[0];
      if (current && current.field === field && current.dir === dir) return [];
      return [{ field, dir }];
    });
  };
  const [editorHistoryPage, setEditorHistoryPage] = useState(initialParams.editor.page);
  const [editorHistoryTotal, setEditorHistoryTotal] = useState<number | null>(null);
  const [editorHistoryGoToInput, setEditorHistoryGoToInput] = useState("");
  const [editorHistoryPageSize, setEditorHistoryPageSize] = useState(
    initialParams.editor.pageSize,
  );

  // Issue #109: the two free-text boxes are debounced, the selects are not --
  // a select is a single deliberate commit, so delaying it only adds latency.
  const debouncedEditorSearch = useDebounce(editorSearchQuery, EDITOR_DEBOUNCE_MS);
  const debouncedEditorTown = useDebounce(editorTownFilter, EDITOR_DEBOUNCE_MS);
  // The date boxes render as type="text" until focused, so free text reaches
  // this point. It used to be harmless -- `new Date("abc")` is Invalid Date and
  // every comparison against it is false, so a junk date silently filtered
  // nothing. Sent to the API's DateFilter it is an HTTP 400 and an error
  // banner over the whole queue, so only well-formed dates go on the wire.
  const editorFrom = ISO_DATE.test(editorDateFrom) ? editorDateFrom : "";
  const editorTo = ISO_DATE.test(editorDateTo) ? editorDateTo : "";
  // Guards against an older response landing after a newer one. Without it a
  // slow "farm" can overwrite the rows a later "farmville" already painted.
  const editorFetchSeq = useRef(0);
  // Loading vs refreshing, as Catalog Search does it. Every filter control is
  // disabled while loading; if that flag flipped on each debounced keystroke,
  // the search box would disable mid-word and drop focus.
  const editorHistoryLoading = editorHistoryFetching && editorHistoryItems.length === 0;
  const editorHistoryRefreshing = editorHistoryFetching && !editorHistoryLoading;

  // Assigned-collections header: clip to one line by default, expandable on
  // click. Overflow is measured against the truncated span so the "Show more"
  // toggle only appears when the text actually doesn't fit.
  const [assignedCollectionsExpanded, setAssignedCollectionsExpanded] = useState(false);
  const assignedCollectionsRef = useRef<HTMLSpanElement>(null);
  const [assignedCollectionsOverflowing, setAssignedCollectionsOverflowing] = useState(false);

  // Filter states (mirror Catalog Search)
  const [searchQuery, setSearchQuery] = useState(initialParams.submissions.q);
  const [statusFilter, setStatusFilter] = useState(initialParams.submissions.status);
  const [stateFilter, setStateFilter] = useState(initialParams.submissions.state);
  const [townFilter, setTownFilter] = useState(initialParams.submissions.town);
  const [shapeFilter, setShapeFilter] = useState(initialParams.submissions.shape);
  const [colorFilter, setColorFilter] = useState(initialParams.submissions.color);
  const [mySubmissionsSort, setMySubmissionsSort] = useState<SortEntry<MySubmissionsSortField>[]>(
    initialParams.submissions.sort,
  );
  const toggleMySubmissionsSort = (field: MySubmissionsSortField, dir: SortDir) => {
    // See toggleEditorHistorySort for the single-column rationale.
    setMySubmissionsSort((prev) => {
      const current = prev[0];
      if (current && current.field === field && current.dir === dir) return [];
      return [{ field, dir }];
    });
  };
  const [dateFrom, setDateFrom] = useState(initialParams.submissions.from);
  const [dateTo, setDateTo] = useState(initialParams.submissions.to);
  const dateFromInputRef = useRef<HTMLInputElement>(null);
  const dateToInputRef = useRef<HTMLInputElement>(null);
  const editorDateFromInputRef = useRef<HTMLInputElement>(null);
  const editorDateToInputRef = useRef<HTMLInputElement>(null);

  // Shared filter options (states, types, colors) - only states assigned to user
  const { colorOptions, shapeOptions, stateOptions, isLoading: isLoadingFilters, error: filterError } =
    useFilterOptions({ assignedStatesOnly: true, shapeValues: "name" });

  // Disable filters while submissions or filter options are loading
  const filtersDisabled = loading || isLoadingFilters;
  const isEditor =
    user?.role === "editor" || user?.role === "administrator" || !!user?.is_superuser;
  const isSuperuser = !!user?.is_superuser;

  // Contributors should always see submissions directly (no tab switching).
  useEffect(() => {
    if (!isEditor && activeTab !== "submissions") {
      setActiveTab("submissions");
    }
  }, [isEditor, activeTab]);

  // Prevent duplicate fetches during rapid re-renders / user rehydration.
  const submissionsInFlightKey = useRef<string | null>(null);
  // Where focus goes when "Try again" works and its message leaves the page.
  const submissionsCountRef = useRef<HTMLParagraphElement>(null);
  const retrySubmissions = () => setSubmissionsRefetchKey((k) => k + 1);
  // A count tile shows a number only when the whole list is in (Trello T136):
  // a partly loaded list would count low, down to a false 0, and after a
  // failed refresh the old numbers may no longer be true.
  const ownCountsState: "ready" | "loading" | "unavailable" = loading
    ? "loading"
    : submissionsLoadFailed || submissionsIncomplete
      ? "unavailable"
      : "ready";
  const editorHistoryCountRef = useRef<HTMLParagraphElement>(null);
  // Fetch current user's submissions for "My Submissions".
  useEffect(() => {
    if (!user) {
      setSubmissions([]);
      setDraftBatches([]);
      setSubmissionsLoadFailed(false);
      setSubmissionsIncomplete(false);
      setLoading(false);
      return;
    }

    const fetchKey = `${user.id}:${submissionsRefetchKey}`;
    if (submissionsInFlightKey.current === fetchKey) return;
    submissionsInFlightKey.current = fetchKey;

    const fetchSubmissions = async () => {
      setLoading(true);
      try {
        // Fetch contributor-owned submissions (excluding children of draft
        // batches) alongside draft batches so each draft batch renders once.
        const [result, batches] = await Promise.all([
          listMySubmissions({ excludeBatchDrafts: true }),
          listSubmissionBatches({ status: "draft" }).catch(
            () => [] as SubmissionBatchSummary[],
          ),
        ]);
        setDraftBatches(Array.isArray(batches) ? batches : []);
        const list = result.items;
        setSubmissionsLoadFailed(false);
        setSubmissionsIncomplete(result.incomplete === true);
        if (!list.length) {
          setSubmissions([]);
          return;
        }
        const mapped: DashboardItem[] = list.map((c) => {
          const submittedData = c.submittedData;
          const state = (c.stateDisplay || submittedData.state || "").trim();
          const town = (c.townDisplay || submittedData.town || "").trim();

          const imageUrl = resolveSubmissionImageUrl(c);

          // Cover submissions edit through CoverEdit (/record/:markingId/cover/new),
          // not the marking Contribute form. Detect by submitted_data and capture
          // the parent marking id needed to build that route.
          const sd = submittedData;
          const isCover = isCoverSubmissionData(sd);
          const coverParentMarkingId = isCover ? parentMarkingIdFromSubmission(sd) : null;
          const coverId = c.coverId ?? materializedCoverIdFromSubmission(sd);
          const typeValue =
            c.typeDisplay || submittedData.type || "";
          const shapeValue =
            c.shapeDisplay || submittedData.shape || "";
          const colorValue = c.colorDisplay || submittedData.color || "";
          const sizeValue = c.sizeDisplay || submittedData.dimensions || "";
          const presentation = submissionCardPresentation({
            id: c.id,
            submittedData: sd,
            town,
            state,
            type: typeValue,
            shape: shapeValue,
            color: colorValue,
            size: sizeValue,
          });

          const markingId = c.markingId;
          const isCatalogEdit = !!(markingId || submittedData.original_marking_id);

          return {
            id: c.id,
            name: presentation.title,
            presentation,
            town,
            state,
            shape: String(shapeValue),
            color: String(colorValue),
            status: String(c.status || "pending"),
            created_at: String(c.createdAt || ""),
            updated_at: String(c.updatedAt || c.createdAt || ""),
            description: c.description || submittedData.description || "",
            image_url: imageUrl,
            marking_id: markingId ?? null,
            cover_id: coverId,
            isCatalogEdit,
            isCover,
            cover_parent_marking_id: coverParentMarkingId,
            batch_id: c.batchId ?? null,
            batch_item_count: c.batchItemCount ?? null,
          } as DashboardItem;
        });
        setSubmissions(mapped);
      } catch {
        // Shown in the page, where the list would be, with Try again. What was
        // listed before (if anything) stays: a failed refresh is not a wipe.
        setSubmissionsLoadFailed(true);
      } finally {
        setLoading(false);
        if (submissionsInFlightKey.current === fetchKey) {
          submissionsInFlightKey.current = null;
        }
      }
    };

    fetchSubmissions();
  }, [user, submissionsRefetchKey]);

  // Refetch My Submissions when user returns to the tab so status updates are visible
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible" && user && location.pathname === "/dashboard") {
        setSubmissionsRefetchKey((k) => k + 1);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [user, location.pathname]);

  // T96: totals for the signed-in user, from the rows already loaded above.
  const ownCounts = useMemo(() => {
    const counts = { needsRevision: 0, drafts: draftBatches.length, pending: 0 };
    for (const item of submissions) {
      switch (String(item.status || "").toLowerCase()) {
        case "needs_revision":
        case "revision":
          counts.needsRevision += 1;
          break;
        case "draft":
          counts.drafts += 1;
          break;
        case "pending":
          counts.pending += 1;
          break;
        default:
          break;
      }
    }
    return counts;
  }, [submissions, draftBatches.length]);

  // T96: the Editor's review-queue total. One page_size=1 request; the server
  // scopes it to the Editor's Collections the same way the queue tab is. Refetched
  // with My Submissions when the browser tab becomes visible again or after a
  // bulk review / archive / restore bumps submissionsRefetchKey; a single
  // approval happens on the detail page and this page remounts on return.
  const [editorPendingCount, setEditorPendingCount] = useState<number | null>(null);
  const [editorPendingLoading, setEditorPendingLoading] = useState(false);
  useEffect(() => {
    if (!user || !isEditor) {
      setEditorPendingCount(null);
      setEditorPendingLoading(false);
      return;
    }
    let cancelled = false;
    setEditorPendingLoading(true);
    listSubmissions({ mode: "editor", status: "pending", pageSize: 1 })
      .then(({ count }) => {
        if (!cancelled) setEditorPendingCount(count);
      })
      .catch(() => {
        // The queue tab reports its own errors; the tile just shows nothing.
        if (!cancelled) setEditorPendingCount(null);
      })
      .finally(() => {
        if (!cancelled) setEditorPendingLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, isEditor, submissionsRefetchKey]);

  // Shared by the Clear Filters buttons and the count tiles, so a reset always
  // lands on the same view a first load gives.
  const clearMySubmissionFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setStateFilter("all");
    setTownFilter("");
    setShapeFilter("all");
    setColorFilter("all");
    setMySubmissionsSort([{ field: "submitted", dir: "desc" }]);
    setDateFrom("");
    setDateTo("");
  };
  const clearEditorFilters = () => {
    setSubmissionQueueSort([{ field: "submitted", dir: "desc" }]);
    setEditorSearchQuery("");
    setEditorHistoryStatusFilter("all");
    setEditorStateFilter("all");
    setEditorTownFilter("");
    setEditorShapeFilter("all");
    setEditorColorFilter("all");
    // Issue #136: a reset returns every source, not the ingest rows. Reset has
    // to land on the same view a first load gives you, or "clear filters" is a lie.
    setEditorSourceFilter(DEFAULT_SOURCE);
    setEditorBatchFilter(null);
    setEditorDateFrom("");
    setEditorDateTo("");
  };

  // The tiles are links, so the URL changes; this applies the same view in
  // place, because the page reads its URL only once on mount (#87). Every
  // other filter is cleared first so the list matches the tile's count, which
  // is a total, and matches what the tile's URL gives on a fresh load.
  const selectCountTarget = (target: SubmissionCountTarget) => {
    if (target === "editor_pending") {
      clearEditorFilters();
      setEditorHistoryStatusFilter("pending");
      setEditorHistoryPage(1);
      setActiveTab("editor");
      return;
    }
    clearMySubmissionFilters();
    setStatusFilter(target);
    setCurrentPage(1);
    setActiveTab("submissions");
  };

  // Load editor history for assigned states.
  useEffect(() => {
    if (!isEditor || activeTab !== "editor") return;
    setEditorHistoryError(null);
    setEditorHistoryFetching(true);
    // "Removed" swaps the data source to the recycle bin (markings), not the
    // submission list. The endpoint is region-scoped server side, so the
    // state filter is not sent here.
    if (editorHistoryStatusFilter === "removed") {
      // Removed covers are loaded alongside (first 50, no pagination); they
      // navigate to /covers/:id where the Restore button lives. The two lists
      // are shown together, once both are in: until then the view says it is
      // loading, never "No removed markings found." (Trello T136). The rows of
      // the view that was left are dropped so the loading state shows, and the
      // sequence number keeps a late answer for an earlier view from landing here.
      const seq = ++editorFetchSeq.current;
      setEditorHistoryItems([]);
      setEditorHistoryTotal(null);
      Promise.all([
        getRecycleBinCovers(1, 50),
        getRecycleBinMarkings(editorHistoryPage, editorHistoryPageSize),
      ])
        .then(([covers, markings]) => {
          if (seq !== editorFetchSeq.current) return;
          setRemovedCovers(covers.results);
          setRemovedMarkings(markings.results);
          setEditorHistoryTotal(markings.count);
        })
        .catch((err) => {
          if (seq !== editorFetchSeq.current) return;
          setEditorHistoryError(err instanceof Error ? err.message : "Could not load recycle bin.");
          setRemovedCovers([]);
          setRemovedMarkings([]);
          setEditorHistoryTotal(null);
        })
        .finally(() => {
          if (seq === editorFetchSeq.current) setEditorHistoryFetching(false);
        });
      return;
    }
    setRemovedCovers([]);
    const historyStatus =
      editorHistoryStatusFilter !== "all" &&
      ["pending", "approved", "rejected", "needs_revision"].includes(editorHistoryStatusFilter)
        ? editorHistoryStatusFilter
        : undefined;
    // "Archived" (Issue #89) is the same submission list under a different
    // lens, so it reuses this whole mapping path rather than a parallel branch
    // the way "removed" (markings) has to.
    const isArchivedView = editorHistoryStatusFilter === "archived";
    const seq = ++editorFetchSeq.current;
    listSubmissions({
      mode: isArchivedView ? "archived" : "editor",
      status: historyStatus,
      state: editorStateFilter !== "all" ? editorStateFilter : undefined,
      // Issue #109: every one of these used to be applied to the fetched page
      // instead of being sent, so a search across 2,440 rows only ever looked
      // at the ~100 in front of it.
      q: debouncedEditorSearch.trim() || undefined,
      town: debouncedEditorTown.trim() || undefined,
      shape: editorShapeFilter !== "all" ? editorShapeFilter : undefined,
      color: editorColorFilter !== "all" ? editorColorFilter : undefined,
      submittedFrom: editorFrom || undefined,
      submittedTo: editorTo || undefined,
      source: editorSourceFilter,
      batch: editorBatchFilter ?? undefined,
      ordering: editorOrderingParam(submissionQueueSort),
      page: editorHistoryPage,
      pageSize: editorHistoryPageSize,
    })
      .then(({ items, count }) => {
        if (seq !== editorFetchSeq.current) return;
        const list = items;
        setEditorHistoryTotal(count);
        const mapped = list.map((c) => {
          const submittedData = c.submittedData;
          const sd = submittedData;
          const isCover = isCoverSubmissionData(sd);
          const townDisplay = c.townDisplay ?? "";
          const stateDisplay = c.stateDisplay ?? "";
          const typeDisplay =
            c.typeDisplay ??
            sd.type ??
            "";
          const shapeDisplay =
            c.shapeDisplay ??
            sd.shape ??
            "";
          const colorDisplay = String(
            c.colorDisplay ??
              sd.color ??
              "",
          );
          const presentation = submissionCardPresentation({
            id: c.id,
            submittedData: sd,
            town: townDisplay,
            state: stateDisplay,
            type: typeDisplay,
            shape: shapeDisplay,
            color: colorDisplay,
          });
          return {
            id: c.id,
            contributor_username: c.contributorUsername ?? "",
            presentation,
            state_display: stateDisplay,
            town_display: townDisplay,
            shape_display: String(shapeDisplay),
            color_display: colorDisplay,
            marking_id: c.markingId ?? null,
            cover_id:
              c.coverId ??
              materializedCoverIdFromSubmission(sd),
            isCover,
            batch_id: c.batchId ?? null,
            batch_item_count: c.batchItemCount ?? null,
            status: String(c.status ?? "pending"),
            created_at: String(c.createdAt ?? ""),
            updated_at: String(
              c.updatedAt ??
                c.createdAt ??
                "",
            ),
            review_notes: c.reviewNotes ?? null,
            image_url: resolveSubmissionImageUrl(c),
            is_archived: Boolean(c.isArchived),
            archived_at:
              c.archivedAt ?? null,
            archived_by_username:
              c.archivedByUsername ??
              null,
            archive_reason: String(
              c.archiveReason ?? "",
            ),
          };
        });
        // Render exactly what the server returned. Three post-fetch mutations
        // used to live here and all three broke the page contract (#109):
        //   - a draft filter, now `exclude(status=draft)` in get_queryset, so
        //     `count` and the rows finally describe the same set;
        //   - a defensive re-filter for needs_revision, guarding against "an
        //     older backend" that is this one, and silently hiding rows if it
        //     ever fired;
        //   - a per-page dedupe by marking_id:cover_id ending in a re-sort by
        //     created_at. The dedupe never engaged (a Submission only gets a
        //     marking on approval, so a queued row has none) and the re-sort
        //     silently overrode whatever ?ordering= asked for -- the same
        //     regression Catalog Search records having already fixed once.
        setEditorHistoryItems(mapped);
      })
      .catch((err) => {
        if (seq !== editorFetchSeq.current) return;
        setEditorHistoryError(err instanceof Error ? err.message : "Could not load history.");
        setEditorHistoryItems([]);
        setEditorHistoryTotal(null);
      })
      .finally(() => {
        if (seq === editorFetchSeq.current) setEditorHistoryFetching(false);
      });
  }, [
    isEditor,
    activeTab,
    editorHistoryStatusFilter,
    editorStateFilter,
    // Issue #109: the omission of everything below this line WAS the defect --
    // these filters lived only in a useMemo over the page already fetched.
    debouncedEditorSearch,
    debouncedEditorTown,
    editorShapeFilter,
    editorColorFilter,
    editorFrom,
    editorTo,
    editorSourceFilter,
    editorBatchFilter,
    submissionQueueSort,
    editorHistoryPage,
    editorHistoryPageSize,
    submissionsRefetchKey,
  ]);

  // Reset editor pagination when changing history status filter or tab. Skipped
  // on the first run so a page restored from the URL survives mount (#87).
  const editorFiltersMounted = useRef(false);
  useEffect(() => {
    if (!isEditor || activeTab !== "editor") return;
    if (!editorFiltersMounted.current) {
      editorFiltersMounted.current = true;
      return;
    }
    setEditorHistoryPage(1);
  }, [
    isEditor,
    activeTab,
    editorHistoryStatusFilter,
    editorStateFilter,
    // The debounced/validated values, not the raw ones: otherwise the reset
    // fires on the keystroke and the fetch 800 ms later, so page 1 is
    // requested twice per search instead of once.
    debouncedEditorSearch,
    debouncedEditorTown,
    editorShapeFilter,
    // editorColorFilter was missing here. Harmless while filtering was
    // page-local; once it narrows the whole queue, changing color on page 12
    // of a 1-page result set shows an empty list (#109).
    editorColorFilter,
    editorFrom,
    editorTo,
    // Same reason as editorColorFilter above: narrowing to the ingest rows on
    // page 12 of an all-rows result would otherwise show an empty list (#101).
    editorSourceFilter,
    editorBatchFilter,
    submissionQueueSort,
    editorHistoryPageSize,
  ]);

  // Apply filters (mirror Catalog Search semantics on client side)
  const filteredSubmissions = useMemo(() => {
    return submissions.filter((submission) => {
      // Text search (title + displayed fields + description)
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const nameMatch = submission.name != null && String(submission.name).toLowerCase().includes(q);
        const fieldMatch = submission.presentation.fields.some(
          (field) =>
            field.label.toLowerCase().includes(q) || field.value.toLowerCase().includes(q),
        );
        const descriptionMatch =
          submission.description != null &&
          String(submission.description).toLowerCase().includes(q);
        if (!nameMatch && !fieldMatch && !descriptionMatch) return false;
      }

      // Status filter (API uses "needs_revision"; filter value matches)
      if (statusFilter !== "all") {
        const statusNorm = String(submission.status || "").toLowerCase();
        const filterNorm = statusFilter.toLowerCase();
        if (statusNorm !== filterNorm) return false;
      }

      // State filter
      if (stateFilter !== "all" && submission.state !== stateFilter) return false;

      // Town filter
      if (townFilter.trim()) {
        const tq = townFilter.trim().toLowerCase();
        if (!submission.town || !submission.town.toLowerCase().includes(tq)) return false;
      }

      // Shape filter
      if (shapeFilter !== "all" && submission.shape !== shapeFilter) return false;

      // Color filter
      if (colorFilter !== "all" && submission.color !== colorFilter) return false;

      // Submission created date range filter
      if (dateFrom && new Date(submission.created_at) < new Date(dateFrom)) return false;
      if (dateTo && new Date(submission.created_at) > new Date(dateTo)) return false;

      return true;
    });
  }, [
    submissions,
    searchQuery,
    statusFilter,
    stateFilter,
    townFilter,
    shapeFilter,
    colorFilter,
    dateFrom,
    dateTo,
  ]);

  const filteredAndSortedSubmissions = useMemo(() => {
    const sorted = [...filteredSubmissions];
    const valueFor = (item: DashboardItem, field: MySubmissionsSortField): string | number => {
      switch (field) {
        case "status":
          return String(item.status || "").toLowerCase();
        case "state":
          return String(item.state || "").toLowerCase();
        case "town":
          return String(item.town || "").toLowerCase();
        case "shape":
          return String(item.shape || "").toLowerCase();
        case "color":
          return String(item.color || "").toLowerCase();
        case "submitted":
          return new Date(item.created_at).getTime();
      }
    };
    sorted.sort((a, b) => {
      for (const entry of mySubmissionsSort) {
        const av = valueFor(a, entry.field);
        const bv = valueFor(b, entry.field);
        if (av < bv) return entry.dir === "asc" ? -1 : 1;
        if (av > bv) return entry.dir === "asc" ? 1 : -1;
      }
      return 0;
    });
    return sorted;
  }, [filteredSubmissions, mySubmissionsSort]);

  const effectiveTotalCount = filteredAndSortedSubmissions.length;

  const computeDateBounds = (items: { created_at: string }[]) => {
    if (items.length === 0) return { earliest: "", latest: "" };
    let minTs = Infinity;
    let maxTs = -Infinity;
    for (const s of items) {
      const t = new Date(s.created_at).getTime();
      if (!Number.isFinite(t)) continue;
      if (t < minTs) minTs = t;
      if (t > maxTs) maxTs = t;
    }
    const fmt = (ts: number) => {
      if (!Number.isFinite(ts)) return "";
      const d = new Date(ts);
      const mm = String(d.getMonth() + 1).padStart(2, "0");
      const dd = String(d.getDate()).padStart(2, "0");
      const yyyy = d.getFullYear();
      return mm + "/" + dd + "/" + yyyy;
    };
    return { earliest: fmt(minTs), latest: fmt(maxTs) };
  };

  const submissionDateBounds = useMemo(() => computeDateBounds(submissions), [submissions]);
  const editorSubmissionDateBounds = useMemo(
    () => computeDateBounds(editorHistoryItems),
    [editorHistoryItems],
  );

  const totalPages = Math.max(1, Math.ceil(effectiveTotalCount / itemsPerPage));

  let paginatedSubmissions: DashboardItem[] = [];
  let pageStart = 0;
  let pageEnd = 0;

  if (effectiveTotalCount === 0) {
    paginatedSubmissions = [];
    pageStart = 0;
    pageEnd = 0;
  } else {
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = Math.min(startIndex + itemsPerPage, filteredAndSortedSubmissions.length);
    paginatedSubmissions = filteredAndSortedSubmissions.slice(startIndex, endIndex);
    pageStart = startIndex + 1;
    pageEnd = endIndex;
  }

  // Reset submissions pagination when filters or page size change. Skipped on
  // the first run so a page restored from the URL is not immediately clobbered
  // back to 1 (Issue #87).
  const submissionsFiltersMounted = useRef(false);
  useEffect(() => {
    if (!submissionsFiltersMounted.current) {
      submissionsFiltersMounted.current = true;
      return;
    }
    setCurrentPage(1);
  }, [searchQuery, statusFilter, stateFilter, townFilter, shapeFilter, colorFilter, mySubmissionsSort, dateFrom, dateTo, itemsPerPage]);

  // Issue #87: mirror the whole dashboard view into the URL, and remember it so
  // detail screens several navigations away can send the editor back here.
  useEffect(() => {
    const next: DashboardParams = {
      tab: activeTab,
      submissions: {
        q: searchQuery,
        status: statusFilter,
        state: stateFilter,
        town: townFilter,
        shape: shapeFilter,
        color: colorFilter,
        // My Submissions has no source control; it stays at the default so the
        // key never reaches the URL for this tab.
        source: DEFAULT_SOURCE,
        batch: null,
        from: dateFrom,
        to: dateTo,
        sort: mySubmissionsSort,
        page: currentPage,
        pageSize: itemsPerPage,
      },
      editor: {
        q: editorSearchQuery,
        status: editorHistoryStatusFilter,
        state: editorStateFilter,
        town: editorTownFilter,
        shape: editorShapeFilter,
        color: editorColorFilter,
        source: editorSourceFilter,
        batch: editorBatchFilter,
        from: editorDateFrom,
        to: editorDateTo,
        sort: submissionQueueSort,
        page: editorHistoryPage,
        pageSize: editorHistoryPageSize,
      },
    };
    const params = buildDashboardParams(next);
    const serialized = params.toString();
    rememberDashboardLocation(serialized);
    if (serialized !== searchParams.toString()) {
      setSearchParams(serialized ? params : {}, { replace: true });
    }
  }, [
    activeTab,
    searchQuery, statusFilter, stateFilter, townFilter, shapeFilter, colorFilter,
    dateFrom, dateTo, mySubmissionsSort, currentPage, itemsPerPage,
    editorSearchQuery, editorHistoryStatusFilter, editorStateFilter, editorTownFilter,
    editorShapeFilter, editorColorFilter, editorSourceFilter, editorBatchFilter, editorDateFrom, editorDateTo,
    submissionQueueSort, editorHistoryPage, editorHistoryPageSize,
    searchParams, setSearchParams,
  ]);

  // Measure whether the assigned-collections line is truncated. When expanded
  // we always treat it as "overflowing" so the user can still collapse it.
  useEffect(() => {
    const el = assignedCollectionsRef.current;
    if (!el) {
      setAssignedCollectionsOverflowing(false);
      return;
    }
    if (assignedCollectionsExpanded) {
      setAssignedCollectionsOverflowing(true);
      return;
    }
    const check = () => {
      if (!assignedCollectionsRef.current) return;
      const e = assignedCollectionsRef.current;
      setAssignedCollectionsOverflowing(e.scrollWidth > e.clientWidth + 1);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [assignedCollectionsExpanded, user?.assigned_collections]);

  const showDraftBatches =
    !loading &&
    (statusFilter === "all" || statusFilter === "draft") &&
    draftBatches.length > 0;

  // The editor recycle bin for entries (Issue #89). Unlike "removed" (which
  // swaps to markings/covers), this is the same submission list, so it renders
  // through the normal row path with archive metadata and a Restore action.
  const isArchivedView = editorHistoryStatusFilter === "archived";

  // In "removed" mode the rows on the page come from removedMarkings, not the
  // submission list, so the page-end count must read that length instead.
  const editorHistoryRowsOnPage =
    editorHistoryStatusFilter === "removed" ? removedMarkings.length : editorHistoryItems.length;
  const editorHistoryTotalCount = editorHistoryTotal ?? editorHistoryRowsOnPage;
  const editorHistoryTotalPages = Math.max(1, Math.ceil(editorHistoryTotalCount / editorHistoryPageSize));
  const editorHistoryPageStart =
    editorHistoryTotalCount === 0 ? 0 : (editorHistoryPage - 1) * editorHistoryPageSize + 1;
  const editorHistoryPageEnd =
    editorHistoryTotalCount === 0
      ? 0
      : Math.min((editorHistoryPage - 1) * editorHistoryPageSize + editorHistoryRowsOnPage, editorHistoryTotalCount);

  // The client-side filter/sort memo that used to sit here is gone (#109).
  // It filtered `editorHistoryItems`, which holds ONE server page, so at 2,440
  // queued rows an editor searching "farm" got nothing on page 1 of 25 while
  // Farmville sat on page 16 -- and the count banner went on reporting the
  // server's unfiltered total, so the numbers disagreed with the rows. Every
  // one of those filters, and the sort, is now a query param. Render what the
  // server sent.

  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />

      <div className="flex-1 bg-background">
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 focus:outline-none">
          {/* Todd Hause, 2026-09-23: "a 'Back' button near the top to take the
              editor back to the ... listing where they were before editing".
              catalogHref() rebuilds the last search view (filters, page size). */}
          <Link
            to={catalogHref()}
            className="mb-4 inline-flex items-center text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to catalog
          </Link>
          <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="min-w-0 md:flex-1">
              <h1 className="font-heading text-3xl md:text-4xl font-bold text-foreground mb-2">
                {isEditor ? "Editor Dashboard" : "Contributor Dashboard"}
              </h1>
              <p className="text-muted-foreground">
                {isEditor && activeTab === "editor"
                  ? "Review pending submissions and see submission history in your assigned states."
                  : "View and track your submissions."}
              </p>
              {isEditor && user?.assigned_collections && user.assigned_collections.length > 0 && (
                <div className="text-muted-foreground text-sm mt-1 flex items-baseline gap-2 min-w-0 max-w-full">
                  <span
                    ref={assignedCollectionsRef}
                    className={cn(
                      "min-w-0 flex-1",
                      !assignedCollectionsExpanded && "overflow-hidden text-ellipsis whitespace-nowrap",
                    )}
                  >
                    Role: {user.is_superuser ? "Administrator" : "Editor"} - Assigned Collections: {user.assigned_collections.map((c) => c.name).join(", ")}
                  </span>
                  {assignedCollectionsOverflowing && (
                    <button
                      type="button"
                      onClick={() => setAssignedCollectionsExpanded((v) => !v)}
                      className="shrink-0 text-primary underline hover:no-underline"
                      aria-expanded={assignedCollectionsExpanded}
                    >
                      {assignedCollectionsExpanded ? "Show less" : "Show more"}
                    </button>
                  )}
                </div>
              )}
            </div>

          </div>

          {isEditor && (
            <div className="mb-6">
              <EditorNavigation active={activeTab} onTabChange={setActiveTab} />
            </div>
          )}

          {/* T96: totals first, each one a link into the matching filtered list. */}
          {user && (
            <SubmissionCountsBar
              counts={ownCounts}
              ownState={ownCountsState}
              isEditor={isEditor}
              editorPending={editorPendingCount}
              editorLoading={editorPendingLoading}
              onSelect={selectCountTarget}
            />
          )}

          {/* The tiles show on every tab, so the reason they have no numbers does too. On the My
              Submissions tab the list below says it itself. */}
          {user && ownCountsState === "unavailable" && activeTab !== "submissions" && (
            <LoadFailed
              compact
              className="mb-6"
              message={
                submissionsLoadFailed
                  ? "Your own submissions could not be loaded, so their counts are not shown."
                  : "Only some of your own submissions could be loaded, so their counts are not shown."
              }
              onRetry={retrySubmissions}
              retrying={loading}
            />
          )}

          {/* T84: Administrators see who is waiting for an account; approval stays in the admin. */}
          {isSuperuser && <PendingLoginRequestsCard />}

          {activeTab === "submissions" && (
            <div className="flex flex-col lg:flex-row gap-6">
              <aside className={`lg:w-80 space-y-6 ${filtersOpen ? "block" : "hidden lg:block"}`}>
              <Card className="shadow-archival-md">
                <CardContent className="pt-6 space-y-4">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="font-heading text-lg font-semibold">Filters</h2>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="lg:hidden"
                      onClick={() => setFiltersOpen(false)}
                    >
                      Close
                    </Button>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="submissions-search">Search</Label>
                    <div className="relative">
                      <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input
                        id="submissions-search"
                        type="search"
                        placeholder="Search across fields..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="pl-9 bg-background"
                        aria-label="Search submissions by name or description"
                        disabled={filtersDisabled}
                      />
                    </div>
                  </div>

                  <div className="space-y-2">
                    <SortableLabel
                      htmlFor="submissions-status"
                      label="Status"
                      field="status"
                      currentSort={mySubmissionsSort}
                      onToggle={toggleMySubmissionsSort}
                    />
                    <Select value={statusFilter} onValueChange={setStatusFilter} disabled={filtersDisabled}>
                      <SelectTrigger id="submissions-status" className="bg-background">
                        <SelectValue placeholder="All Statuses" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Statuses</SelectItem>
                        <SelectItem value="draft">Draft</SelectItem>
                        <SelectItem value="pending">Pending</SelectItem>
                        <SelectItem value="approved">Approved</SelectItem>
                        <SelectItem value="rejected">Rejected</SelectItem>
                        <SelectItem value="needs_revision">Needs Revision</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-2">
                    <SortableLabel
                      htmlFor="state"
                      label={regionLabel}
                      field="state"
                      currentSort={mySubmissionsSort}
                      onToggle={toggleMySubmissionsSort}
                    />
                    <SearchableSelect
                      id="state"
                      value={stateFilter}
                      onValueChange={setStateFilter}
                      placeholder={`All ${regionPlural}`}
                      allOption={{ value: "all", label: `All ${regionPlural}` }}
                      options={Array.isArray(stateOptions) ? stateOptions : []}
                      loading={isLoadingFilters}
                      error={!!filterError}
                      errorMessage={`Failed to load ${regionPluralLower}`}
                      searchPlaceholder={`Search ${regionPluralLower}...`}
                      emptyMessage={`No ${regionLower} found.`}
                      aria-label={`Filter by ${regionLower}`}
                      disabled={filtersDisabled}
                    />
                  </div>

                  <div className="space-y-2">
                    <SortableLabel
                      htmlFor="town"
                      label="Town"
                      field="town"
                      currentSort={mySubmissionsSort}
                      onToggle={toggleMySubmissionsSort}
                    />
                    <Input
                      id="town"
                      placeholder="Enter town name..."
                      value={townFilter}
                      onChange={(e) => setTownFilter(e.target.value)}
                      className="bg-background"
                      disabled={filtersDisabled}
                    />
                  </div>

                  <div className="space-y-2">
                    <SortableLabel
                      htmlFor="shape"
                      label="Shape"
                      field="shape"
                      currentSort={mySubmissionsSort}
                      onToggle={toggleMySubmissionsSort}
                    />
                    <SearchableSelect
                      id="shape"
                      value={shapeFilter}
                      onValueChange={setShapeFilter}
                      placeholder="All Shapes"
                      allOption={{ value: "all", label: "All Shapes" }}
                      options={Array.isArray(shapeOptions) ? shapeOptions : []}
                      loading={isLoadingFilters}
                      error={!!filterError}
                      errorMessage="Failed to load types"
                      searchPlaceholder="Search types..."
                      emptyMessage="No type found."
                      aria-label="Filter by marking type"
                      disabled={filtersDisabled}
                    />
                  </div>

                  <div className="space-y-2">
                    <SortableLabel
                      htmlFor="color"
                      label="Color"
                      field="color"
                      currentSort={mySubmissionsSort}
                      onToggle={toggleMySubmissionsSort}
                    />
                    <SearchableSelect
                      id="color"
                      value={colorFilter}
                      onValueChange={setColorFilter}
                      placeholder="All Colors"
                      allOption={{ value: "all", label: "All Colors" }}
                      options={Array.isArray(colorOptions) ? colorOptions : []}
                      loading={isLoadingFilters}
                      error={!!filterError}
                      errorMessage="Failed to load colors"
                      searchPlaceholder="Search colors..."
                      emptyMessage="No color found."
                      aria-label="Filter by color"
                      disabled={filtersDisabled}
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-4">
                    <div className="space-y-2">
                      <SortableLabel
                        htmlFor="submissions-date-from"
                        label="Submission Date From"
                        field="submitted"
                        currentSort={mySubmissionsSort}
                        onToggle={toggleMySubmissionsSort}
                      />
                      <div className="relative">
                        <Input
                          id="submissions-date-from"
                          ref={dateFromInputRef}
                          type={dateFrom ? "date" : "text"}
                          value={dateFrom}
                          placeholder={submissionDateBounds.earliest}
                          onFocus={(e) => {
                            e.currentTarget.type = "date";
                            e.currentTarget.showPicker?.();
                          }}
                          onBlur={(e) => {
                            if (!e.currentTarget.value) e.currentTarget.type = "text";
                          }}
                          onChange={(e) => setDateFrom(e.target.value)}
                          className="bg-background pr-10 date-input-hide-native-icon"
                          disabled={filtersDisabled}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="absolute right-0 top-0 h-full px-3 text-muted-foreground hover:bg-transparent hover:text-foreground"
                          onClick={() => {
                            const el = dateFromInputRef.current;
                            if (!el) return;
                            el.type = "date";
                            el.focus();
                            el.showPicker?.();
                          }}
                          disabled={filtersDisabled}
                          aria-label="Pick Submission Date From"
                        >
                          <Calendar className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <SortableLabel
                        htmlFor="submissions-date-to"
                        label="Submission Date To"
                        field="submitted"
                        currentSort={mySubmissionsSort}
                        onToggle={toggleMySubmissionsSort}
                      />
                      <div className="relative">
                        <Input
                          id="submissions-date-to"
                          ref={dateToInputRef}
                          type={dateTo ? "date" : "text"}
                          value={dateTo}
                          placeholder={submissionDateBounds.latest}
                          onFocus={(e) => {
                            e.currentTarget.type = "date";
                            e.currentTarget.showPicker?.();
                          }}
                          onBlur={(e) => {
                            if (!e.currentTarget.value) e.currentTarget.type = "text";
                          }}
                          onChange={(e) => setDateTo(e.target.value)}
                          className="bg-background pr-10 date-input-hide-native-icon"
                          disabled={filtersDisabled}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="absolute right-0 top-0 h-full px-3 text-muted-foreground hover:bg-transparent hover:text-foreground"
                          onClick={() => {
                            const el = dateToInputRef.current;
                            if (!el) return;
                            el.type = "date";
                            el.focus();
                            el.showPicker?.();
                          }}
                          disabled={filtersDisabled}
                          aria-label="Pick Submission Date To"
                        >
                          <Calendar className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  </div>

                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={clearMySubmissionFilters}
                    disabled={filtersDisabled}
                  >
                    Clear Filters
                  </Button>
                </CardContent>
              </Card>
              </aside>

              <section aria-label="My submissions" className="flex-1 space-y-4">
              {/* Results Header */}
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-card p-4 rounded-lg border border-border shadow-archival-sm">
                <div className="flex items-center gap-3">
                  <Button
                    variant="outline"
                    size="sm"
                    className="lg:hidden"
                    onClick={() => setFiltersOpen((open) => !open)}
                  >
                    <SlidersHorizontal className="h-4 w-4 mr-2" />
                    Filters
                  </Button>
                  <p
                    ref={submissionsCountRef}
                    tabIndex={-1}
                    className="text-sm text-muted-foreground rounded-sm"
                  >
                    {loading && submissions.length === 0 ? (
                      "Loading submissions..."
                    ) : submissionsLoadFailed && submissions.length === 0 ? (
                      "Submissions could not be loaded"
                    ) : effectiveTotalCount === 0 ? (
                      showDraftBatches ? (
                        `${draftBatches.length} draft ${draftBatches.length === 1 ? "batch" : "batches"}`
                      ) : (
                        "0 results"
                      )
                    ) : (
                      <>
                        Showing{" "}
                        <span className="font-semibold text-foreground">
                          {pageStart.toLocaleString()}-{pageEnd.toLocaleString()}
                        </span>{" "}
                        of{" "}
                        <span className="font-semibold text-foreground">
                          {effectiveTotalCount.toLocaleString()}
                        </span>{" "}
                        results
                      </>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    onClick={() => navigate("/contribute", { state: { from: dashboardFrom() } })}
                    className="shrink-0"
                  >
                    <Plus className="mr-2 h-4 w-4" />
                    Submit New Marking
                  </Button>
                </div>
              </div>

              {/* Draft Batches (T155) */}
              {showDraftBatches && (
                <section aria-label="Draft Batches" className="space-y-3">
                  <h2 className="font-heading text-lg font-semibold text-foreground">
                    Draft Batches
                  </h2>
                  <div className="space-y-3">
                    {draftBatches.map((batch) => {
                      const updated = dashboardDate(batch.updatedAt || batch.createdAt);
                      return (
                        <Card
                          key={batch.id}
                          className="shadow-archival-md hover:shadow-archival-lg transition-shadow"
                        >
                          <CardContent className="p-5">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <h3 className="font-heading text-lg font-semibold text-foreground">
                                  Draft Batch #{batch.id}
                                </h3>
                                {getStatusBadge("draft")}
                              </div>
                              {updated && (
                                <span className="text-xs text-muted-foreground">
                                  Last updated: {updated}
                                </span>
                              )}
                            </div>

                            <p className="text-sm text-muted-foreground mt-1">
                              {formatDraftBatchCounts(batch)}
                            </p>

                            {batch.notes.trim() !== "" && (
                              <p className="text-sm text-foreground/80 line-clamp-2 mt-1.5">
                                {batch.notes.trim()}
                              </p>
                            )}

                            <div className="mt-3 flex flex-wrap gap-2 justify-end">
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                className="font-medium"
                                onClick={() =>
                                  navigate(`/contribute?batch=${batch.id}`, {
                                    state: { from: dashboardFrom() },
                                  })
                                }
                              >
                                Continue
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setRemoveBatchTarget(batch)}
                              >
                                Remove
                              </Button>
                            </div>
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Submissions List (backed by submissions; can manage linked catalog entry when present) */}
              {!loading && submissionsLoadFailed && (
                <LoadFailed
                  what={submissions.length === 0 ? "your submissions" : "the latest version of your submissions"}
                  onRetry={retrySubmissions}
                  restoreFocusTo={submissionsCountRef}
                />
              )}
              {!loading && !submissionsLoadFailed && submissionsIncomplete && (
                <LoadFailed
                  compact
                  className="rounded-md border border-destructive/40 bg-destructive/5 px-4 py-3"
                  message="Some of your submissions could not be loaded, so this list is not complete."
                  onRetry={retrySubmissions}
                  restoreFocusTo={submissionsCountRef}
                />
              )}
              {loading ? (
                 <div className="flex flex-col justify-center items-center gap-3 py-12 text-muted-foreground">
                 <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
                 <p className="text-muted-foreground">Loading submissions...</p>
               </div>
              ) : submissionsLoadFailed && submissions.length === 0 ? null : filteredAndSortedSubmissions.length === 0 ? (
                showDraftBatches ? null : (
                  <Card className="flex-1 flex items-center justify-center min-h-[200px]">
                    <CardContent className="text-center">
                      <p className="text-muted-foreground">
                        {submissions.length === 0
                          ? "You haven't submitted anything yet."
                          : "No submissions found matching your filters."}
                      </p>
                    </CardContent>
                  </Card>
                )
              ) : (
                <div className="space-y-4">
                  {paginatedSubmissions.map((submission) => {
                    const target = openTarget(submission);
                    return (
                    <Card
                      key={submission.id}
                      className="shadow-archival-md hover:shadow-archival-lg transition-shadow"
                    >
                      <CardContent className="p-6">
                        <div className="flex gap-6 md:flex-row flex-col">
                          <button
                            type="button"
                            onClick={() => goOpenDashboardItem(submission)}
                            className="md:w-32 md:h-32 w-full h-48 shrink-0 p-0 border-0 bg-transparent cursor-pointer rounded overflow-hidden focus:outline-none focus:ring-2 focus:ring-ring"
                            aria-label={`Open ${submission.name}`}
                          >
                            <ImageOrPlaceholder
                              src={submission.image_url}
                              alt={submission.name}
                              className="w-full h-full object-contain bg-muted rounded border border-border hover:opacity-90 transition-opacity"
                            />
                          </button>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2 mb-2">
                              <div className="flex items-center gap-2 flex-wrap min-w-0">
                                <h3 className="font-heading text-xl font-semibold text-foreground">
                                  <Link
                                    to={target.to}
                                    state={target.state}
                                    className="rounded hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  >
                                    {submission.presentation.title}
                                  </Link>
                                </h3>
                                <Badge variant="outline" className="rounded-full px-2.5 py-0.5 text-xs">
                                  {submission.presentation.entryKind}
                                </Badge>
                                {submission.batch_id != null && (
                                  <Badge variant="secondary" className="rounded-full px-2.5 py-0.5 text-xs">
                                    Batch #{submission.batch_id}
                                    {submission.batch_item_count != null && submission.batch_item_count >= 2
                                      ? ` (${submission.batch_item_count})`
                                      : ""}
                                  </Badge>
                                )}
                              </div>
                              {getStatusBadge(submission.status, {
                                onClick: () => goOpenDashboardItem(submission),
                                className: "cursor-pointer",
                              })}
                            </div>

                            <SubmissionSummaryFields
                              presentation={submission.presentation}
                              updatedAt={submission.updated_at}
                            />

                            {submission.description && (
                              <p className="text-sm text-muted-foreground line-clamp-2 mt-2">
                                {submission.description}
                              </p>
                            )}

                            <div className="mt-3 flex flex-wrap gap-2 justify-end">
                              {String(submission.status || "").toLowerCase() === "draft" && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  className="font-medium"
                                  onClick={() => goEditDraft(submission)}
                                >
                                  <Pencil className="mr-1.5 h-4 w-4" />
                                  Edit Draft
                                </Button>
                              )}
                              {String(submission.status || "").toLowerCase() !== "draft" &&
                                canEditSubmission(submission) && (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => goEditSubmission(submission)}
                                  >
                                    Edit
                                  </Button>
                                )}
                            </div>
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                    );
                  })}
                </div>
              )}

              {!loading && user && filteredAndSortedSubmissions.length > 0 && (
                <div className="mt-8 flex flex-col items-center gap-4">
                  {totalPages > 1 && (
                    <Pagination>
                      <PaginationContent>
                        <PaginationItem>
                          <PaginationPrevious
                            onClick={() => {
                              setCurrentPage((p) => Math.max(1, p - 1));
                              window.scrollTo({ top: 0, left: 0, behavior: "auto" });
                            }}
                            disabled={currentPage === 1}
                          />
                        </PaginationItem>

                        {getPaginationPages(currentPage, totalPages).map((p, i) =>
                          p === "ellipsis" ? (
                            <PaginationItem key={`ellipsis-${i}`}>
                              <PaginationEllipsis />
                            </PaginationItem>
                          ) : (
                            <PaginationItem key={p}>
                              <PaginationLink
                                onClick={() => {
                                  setCurrentPage(p);
                                  window.scrollTo({ top: 0, left: 0, behavior: "auto" });
                                }}
                                isActive={currentPage === p}
                                className="cursor-pointer"
                              >
                                {p}
                              </PaginationLink>
                            </PaginationItem>
                          ),
                        )}

                        <PaginationItem>
                          <PaginationNext
                            onClick={() => {
                              setCurrentPage((p) => Math.min(totalPages, p + 1));
                              window.scrollTo({ top: 0, left: 0, behavior: "auto" });
                            }}
                            disabled={currentPage === totalPages}
                          />
                        </PaginationItem>
                      </PaginationContent>
                    </Pagination>
                  )}

                  <div className="flex items-center gap-2">
                    <span className="text-sm text-muted-foreground">Records shown</span>
                    <Select
                      value={String(itemsPerPage)}
                      onValueChange={(v) => {
                        const n = parseInt(v, 10);
                        if (n === 10 || n === 25 || n === 50 || n === 100) {
                          setItemsPerPage(n);
                        }
                      }}
                    >
                      <SelectTrigger className="h-9 w-[80px]" aria-label="Records per page">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="10">10</SelectItem>
                        <SelectItem value="25">25</SelectItem>
                        <SelectItem value="50">50</SelectItem>
                        <SelectItem value="100">100</SelectItem>
                      </SelectContent>
                    </Select>
                    {totalPages > 1 && (
                      <>
                        <span className="text-sm text-muted-foreground">Go to page</span>
                        <Input
                          type="number"
                          min={1}
                          max={totalPages}
                          placeholder="Page"
                          value={goToPageInput}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw === "") {
                              setGoToPageInput("");
                              return;
                            }
                            const n = parseInt(raw, 10);
                            if (Number.isNaN(n)) return;
                            const clamped = Math.max(1, Math.min(totalPages, n));
                            setGoToPageInput(String(clamped));
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              const n = parseInt(goToPageInput, 10);
                              if (!Number.isNaN(n)) {
                                setCurrentPage(Math.max(1, Math.min(totalPages, n)));
                                window.scrollTo({ top: 0, left: 0, behavior: "auto" });
                                setGoToPageInput("");
                              }
                            }
                          }}
                          className="h-9 w-16 text-center [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          aria-label="Go to page number"
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-9"
                          onClick={() => {
                            const n = parseInt(goToPageInput, 10);
                            if (!Number.isNaN(n)) {
                              setCurrentPage(Math.max(1, Math.min(totalPages, n)));
                              window.scrollTo({ top: 0, left: 0, behavior: "auto" });
                              setGoToPageInput("");
                            }
                          }}
                        >
                          Go
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )}
              </section>
            </div>
          )}

          {activeTab === "editor" && isEditor && (
            <div className="flex flex-col lg:flex-row gap-6">
              {/* Filters sidebar for submission history. */}
              <aside className={`lg:w-80 space-y-6 ${filtersOpen ? "block" : "hidden lg:block"}`}>
                <Card className="shadow-archival-md">
                  <CardContent className="pt-6 space-y-4">
                    <div className="flex items-center justify-between mb-4">
                      <h2 className="font-heading text-lg font-semibold">Filters</h2>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="lg:hidden"
                        onClick={() => setFiltersOpen(false)}
                      >
                        Close
                      </Button>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="editor-history-search">Search</Label>
                      <div className="relative">
                        <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        <Input
                          id="editor-history-search"
                          type="search"
                          placeholder="Search across fields..."
                          value={editorSearchQuery}
                          onChange={(e) => setEditorSearchQuery(e.target.value)}
                          className="pl-9 bg-background"
                          aria-label="Search user submissions by name, town, state, shape, or contributor"
                          disabled={editorHistoryLoading}
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <SortableLabel
                        htmlFor="editor-history-status"
                        label="Status"
                        field="status"
                        currentSort={submissionQueueSort}
                        onToggle={toggleEditorHistorySort}
                      />
                      <Select
                        value={editorHistoryStatusFilter}
                        onValueChange={setEditorHistoryStatusFilter}
                        disabled={editorHistoryLoading}
                      >
                        <SelectTrigger id="editor-history-status" className="bg-background">
                          <SelectValue placeholder="All Statuses" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Statuses</SelectItem>
                          <SelectItem value="pending">Pending</SelectItem>
                          <SelectItem value="approved">Approved</SelectItem>
                          <SelectItem value="rejected">Rejected</SelectItem>
                          <SelectItem value="needs_revision">Needs Revision</SelectItem>
                          <SelectItem value="archived">Archived</SelectItem>
                          <SelectItem value="removed">Removed</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <SortableLabel
                        htmlFor="editor-state-filter"
                        label={regionLabel}
                        field="state"
                        currentSort={submissionQueueSort}
                        onToggle={toggleEditorHistorySort}
                      />
                      <SearchableSelect
                        id="editor-state-filter"
                        value={editorStateFilter}
                        onValueChange={setEditorStateFilter}
                        placeholder={`All ${regionPlural}`}
                        allOption={{ value: "all", label: `All ${regionPlural}` }}
                        options={Array.isArray(stateOptions) ? stateOptions : []}
                        loading={isLoadingFilters}
                        error={!!filterError}
                        errorMessage={`Failed to load ${regionPluralLower}`}
                        searchPlaceholder={`Search ${regionPluralLower}...`}
                        emptyMessage={`No ${regionLower} found.`}
                        aria-label={`Filter editor data by ${regionLower}`}
                        disabled={
                          editorHistoryLoading ||
                          isLoadingFilters ||
                          editorHistoryStatusFilter === "removed"
                        }
                      />
                    </div>
                    <div className="space-y-2">
                      <SortableLabel
                        htmlFor="editor-town-filter"
                        label="Town"
                        field="town"
                        currentSort={submissionQueueSort}
                        onToggle={toggleEditorHistorySort}
                      />
                      <Input
                        id="editor-town-filter"
                        placeholder="Enter town name..."
                        value={editorTownFilter}
                        onChange={(e) => setEditorTownFilter(e.target.value)}
                        className="bg-background"
                        disabled={editorHistoryLoading}
                      />
                    </div>
                    <div className="space-y-2">
                      <SortableLabel
                        htmlFor="editor-shape-filter"
                        label="Shape"
                        field="shape"
                        currentSort={submissionQueueSort}
                        onToggle={toggleEditorHistorySort}
                      />
                      <SearchableSelect
                        id="editor-shape-filter"
                        value={editorShapeFilter}
                        onValueChange={setEditorShapeFilter}
                        placeholder="All Shapes"
                        allOption={{ value: "all", label: "All Shapes" }}
                        options={Array.isArray(shapeOptions) ? shapeOptions : []}
                        loading={isLoadingFilters}
                        error={!!filterError}
                        errorMessage="Failed to load types"
                        searchPlaceholder="Search types..."
                        emptyMessage="No type found."
                        aria-label="Filter editor history by shape"
                        disabled={editorHistoryLoading || isLoadingFilters}
                      />
                    </div>
                    <div className="space-y-2">
                      <SortableLabel
                        htmlFor="editor-color-filter"
                        label="Color"
                        field="color"
                        currentSort={submissionQueueSort}
                        onToggle={toggleEditorHistorySort}
                      />
                      <SearchableSelect
                        id="editor-color-filter"
                        value={editorColorFilter}
                        onValueChange={setEditorColorFilter}
                        placeholder="All Colors"
                        allOption={{ value: "all", label: "All Colors" }}
                        options={Array.isArray(colorOptions) ? colorOptions : []}
                        loading={isLoadingFilters}
                        error={!!filterError}
                        errorMessage="Failed to load colors"
                        searchPlaceholder="Search colors..."
                        emptyMessage="No color found."
                        aria-label="Filter editor history by color"
                        disabled={editorHistoryLoading || isLoadingFilters}
                      />
                    </div>
                    {/* Issue #101. Separating the ingest from real people is
                        what makes "select all matching" safe to offer at all:
                        the eight human submissions in this queue need reading,
                        not a batch. Defaults to the ingest. */}
                    <div className="space-y-2">
                      <label
                        htmlFor="editor-source-filter"
                        className="text-sm font-medium text-foreground"
                      >
                        Source
                      </label>
                      <SearchableSelect
                        id="editor-source-filter"
                        value={editorSourceFilter}
                        onValueChange={(v) =>
                          setEditorSourceFilter(v as DashboardSource)
                        }
                        placeholder="All sources"
                        options={[
                          { value: "vphc", label: "VPHC ingest" },
                          { value: "human", label: "Submitted by a person" },
                          { value: "all", label: "All sources" },
                        ]}
                        aria-label="Filter editor history by submission source"
                        disabled={editorHistoryLoading}
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-4">
                      <div className="space-y-2">
                        <SortableLabel
                          htmlFor="editor-history-date-from"
                          label="Submission Date From"
                          field="submitted"
                          currentSort={submissionQueueSort}
                          onToggle={toggleEditorHistorySort}
                        />
                        <div className="relative">
                          <Input
                            id="editor-history-date-from"
                            ref={editorDateFromInputRef}
                            type={editorDateFrom ? "date" : "text"}
                            value={editorDateFrom}
                            placeholder={editorSubmissionDateBounds.earliest}
                            onFocus={(e) => {
                              e.currentTarget.type = "date";
                              e.currentTarget.showPicker?.();
                            }}
                            onBlur={(e) => {
                              if (!e.currentTarget.value) e.currentTarget.type = "text";
                            }}
                            onChange={(e) => setEditorDateFrom(e.target.value)}
                            className="bg-background pr-10 date-input-hide-native-icon"
                            disabled={editorHistoryLoading}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="absolute right-0 top-0 h-full px-3 text-muted-foreground hover:bg-transparent hover:text-foreground"
                            onClick={() => {
                              const el = editorDateFromInputRef.current;
                              if (!el) return;
                              el.type = "date";
                              el.focus();
                              el.showPicker?.();
                            }}
                            disabled={editorHistoryLoading}
                            aria-label="Pick Submission Date From"
                          >
                            <Calendar className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                      <div className="space-y-2">
                        <SortableLabel
                          htmlFor="editor-history-date-to"
                          label="Submission Date To"
                          field="submitted"
                          currentSort={submissionQueueSort}
                          onToggle={toggleEditorHistorySort}
                        />
                        <div className="relative">
                          <Input
                            id="editor-history-date-to"
                            ref={editorDateToInputRef}
                            type={editorDateTo ? "date" : "text"}
                            value={editorDateTo}
                            placeholder={editorSubmissionDateBounds.latest}
                            onFocus={(e) => {
                              e.currentTarget.type = "date";
                              e.currentTarget.showPicker?.();
                            }}
                            onBlur={(e) => {
                              if (!e.currentTarget.value) e.currentTarget.type = "text";
                            }}
                            onChange={(e) => setEditorDateTo(e.target.value)}
                            className="bg-background pr-10 date-input-hide-native-icon"
                            disabled={editorHistoryLoading}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="absolute right-0 top-0 h-full px-3 text-muted-foreground hover:bg-transparent hover:text-foreground"
                            onClick={() => {
                              const el = editorDateToInputRef.current;
                              if (!el) return;
                              el.type = "date";
                              el.focus();
                              el.showPicker?.();
                            }}
                            disabled={editorHistoryLoading}
                            aria-label="Pick Submission Date To"
                          >
                            <Calendar className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    </div>

                    <Button
                      variant="outline"
                      className="w-full"
                      onClick={clearEditorFilters}
                      disabled={editorHistoryLoading}
                    >
                      Clear Filters
                    </Button>
                  </CardContent>
                </Card>
              </aside>

              <div className="flex-1 flex flex-col gap-6">
              <section aria-label="Submission history" className="flex-1 space-y-4">
                {/* Submission history in assigned states. */}
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-card p-4 rounded-lg border border-border shadow-archival-sm">
                  <div>
                    <p
                      ref={editorHistoryCountRef}
                      tabIndex={-1}
                      className="text-sm text-muted-foreground rounded-sm"
                    >
                      {editorHistoryLoading ? (
                        "Loading history..."
                      ) : editorHistoryError ? (
                        "History could not be loaded"
                      ) : (
                        <>
                          Showing{" "}
                          <span className="font-semibold text-foreground">
                            {editorHistoryTotalCount === 0
                              ? "0"
                              : `${editorHistoryPageStart.toLocaleString()}-${editorHistoryPageEnd.toLocaleString()}`}
                          </span>{" "}
                          of{" "}
                          <span className="font-semibold text-foreground">
                            {editorHistoryTotalCount.toLocaleString()}
                          </span>{" "}
                          {/* Names what is counted. Not "in history": with the Pending filter this
                              is the queue still to be reviewed. Removed counts the removed markings. */}
                          {editorHistoryStatusFilter === "removed" ? "removed marking" : "submission"}
                          {editorHistoryTotalCount !== 1 ? "s" : ""}
                          {editorHistoryRefreshing && (
                            // Filtering now costs a round trip, so say so --
                            // without this the rows just sit there looking stale.
                            <Loader2
                              className="inline-block h-3 w-3 ml-2 animate-spin align-[-1px]"
                              aria-label="Updating results"
                            />
                          )}
                        </>
                      )}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="lg:hidden"
                    onClick={() => setFiltersOpen((open) => !open)}
                  >
                    <SlidersHorizontal className="h-4 w-4 mr-2" />
                    Filters
                  </Button>
                </div>

                {editorBatchFilter != null && (
                  <div
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/50 px-4 py-2.5 text-sm"
                    role="status"
                  >
                    <span className="font-medium text-foreground">
                      Filtered to Batch #{editorBatchFilter}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setEditorBatchFilter(null);
                        setEditorHistoryPage(1);
                      }}
                    >
                      Clear batch filter
                    </Button>
                  </div>
                )}

                {editorHistoryLoading ? (
                  <div className="flex flex-col justify-center items-center gap-3 py-12 text-muted-foreground">
                    <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
                    <p>Loading history...</p>
                  </div>
                ) : editorHistoryError ? (
                  // Never "No submissions" after a failed load: that
                  // reads as an empty queue (Trello T136).
                  <LoadFailed
                    what={editorHistoryStatusFilter === "removed" ? "the removed items" : "the submission history"}
                    onRetry={retrySubmissions}
                    restoreFocusTo={editorHistoryCountRef}
                  />
                ) : editorHistoryStatusFilter === "removed" ? (
                  <div className="space-y-8">
                    <div className="space-y-3">
                      <h3 className="text-sm font-semibold text-foreground">Removed Markings</h3>
                      {removedMarkings.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                          No removed markings found.
                        </p>
                      ) : (
                        <ul className="space-y-3">
                          {removedMarkings.map((m) => {
                            const title = [m.town, m.stateAbbrev || m.state].filter(Boolean).join(", ");
                            const shapeStr = (m.shapeName || "").trim();
                            const displayLabel =
                              [title, shapeStr]
                                .filter((x) => x && String(x).trim().toLowerCase() !== "unknown")
                                .join(" - ") ||
                              title ||
                              `Marking #${m.id}`;
                            return (
                              <li
                                key={m.id}
                                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4 bg-card hover:shadow-archival-sm transition-shadow"
                              >
                                <div className="flex items-center gap-4 min-w-0 flex-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      navigate(`/record/${m.id}`, { state: dashboardReturnState() })
                                    }
                                    className="w-16 h-16 shrink-0 p-0 border-0 bg-transparent cursor-pointer rounded overflow-hidden focus:outline-none focus:ring-2 focus:ring-ring"
                                    aria-label={`Open ${displayLabel}`}
                                  >
                                    <ImageOrPlaceholder
                                      src={m.mainImage?.imageUrl ?? null}
                                      alt={displayLabel}
                                      className="w-full h-full object-contain bg-muted rounded border border-border hover:opacity-90 transition-opacity"
                                    />
                                  </button>
                                  <div className="min-w-0">
                                    <span className="font-medium text-foreground block truncate">
                                      {displayLabel}
                                    </span>
                                    <span className="text-xs text-muted-foreground block truncate">
                                      Removed
                                      {m.removedByUsername ? ` by ${m.removedByUsername}` : ""}
                                      {m.removedAt
                                        ? ` on ${new Date(m.removedAt).toLocaleDateString()}`
                                        : ""}
                                      {m.removalReason ? ` - ${m.removalReason}` : ""}
                                    </span>
                                  </div>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                  <Badge className="rounded-full px-3 py-1 text-xs font-semibold shadow-sm bg-muted text-muted-foreground hover:bg-muted">
                                    Removed
                                  </Badge>
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => void handleRestoreMarking(m)}
                                    disabled={restoringMarkingId === m.id}
                                  >
                                    <ArchiveRestore className="mr-2 h-4 w-4" />
                                    {restoringMarkingId === m.id ? "Restoring..." : "Restore"}
                                  </Button>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                    <div className="space-y-3">
                      <h3 className="text-sm font-semibold text-foreground">Removed Covers</h3>
                      {removedCovers.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                          No removed covers found.
                        </p>
                      ) : (
                        <ul className="space-y-3">
                          {removedCovers.map((c) => {
                            const coverLabel = c.code ?? `Cover #${c.id}`;
                            const coverMeta = [
                              c.colorName,
                              coverTypeLabel(c.type),
                            ]
                              .filter(Boolean)
                              .join(" - ");
                            return (
                              <li
                                key={c.id}
                                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4 bg-card hover:shadow-archival-sm transition-shadow"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    navigate(`/covers/${c.id}`, { state: dashboardReturnState() })
                                  }
                                  className="min-w-0 flex-1 text-left p-0 border-0 bg-transparent cursor-pointer rounded focus:outline-none focus:ring-2 focus:ring-ring"
                                  aria-label={`Open ${coverLabel}`}
                                >
                                  <span className="font-medium text-foreground block truncate">
                                    {coverLabel}
                                  </span>
                                  {coverMeta && (
                                    <span className="text-xs text-muted-foreground block truncate">
                                      {coverMeta}
                                    </span>
                                  )}
                                </button>
                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                  <Badge className="rounded-full px-3 py-1 text-xs font-semibold shadow-sm bg-muted text-muted-foreground hover:bg-muted">
                                    Removed
                                  </Badge>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  </div>
                ) : editorHistoryItems.length === 0 ? (
                  <Card className="flex-1 flex items-center justify-center min-h-[200px]">
                    <CardContent className="text-center">
                      <p className="text-muted-foreground mb-1">
                        {isArchivedView
                          ? "Nothing archived yet."
                          : "No submissions for the selected status."}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {isArchivedView
                          ? "Archiving a reviewed entry clears it off this queue without deleting it."
                          : "User submissions in your assigned states will appear here."}
                      </p>
                    </CardContent>
                  </Card>
                ) : (
                  <>
                    {isEditor && !isArchivedView && (
                      <>
                        <BulkReviewBar
                          filters={{
                            mode: "editor",
                            status:
                              editorHistoryStatusFilter !== "all" &&
                              ["pending", "approved", "rejected", "needs_revision"].includes(
                                editorHistoryStatusFilter,
                              )
                                ? editorHistoryStatusFilter
                                : undefined,
                            state: editorStateFilter !== "all" ? editorStateFilter : undefined,
                            q: debouncedEditorSearch.trim() || undefined,
                            town: debouncedEditorTown.trim() || undefined,
                            shape: editorShapeFilter !== "all" ? editorShapeFilter : undefined,
                            color: editorColorFilter !== "all" ? editorColorFilter : undefined,
                            submittedFrom: editorFrom || undefined,
                            submittedTo: editorTo || undefined,
                            source: editorSourceFilter,
                            batch: editorBatchFilter ?? undefined,
                          }}
                          selectedIds={selectedSubmissionIds}
                          onSelectionChange={setSelectedSubmissionIds}
                          visibleIds={editorHistoryItems.map((i) => i.id)}
                          matchCount={editorHistoryTotalCount}
                          onCompleted={() => setSubmissionsRefetchKey((k) => k + 1)}
                        />
                        <div className="flex items-center gap-2 mb-2 px-1">
                          <Checkbox
                            id="select-page"
                            checked={
                              editorHistoryItems.length > 0 &&
                              editorHistoryItems.every((i) =>
                                selectedSubmissionIds.includes(i.id),
                              )
                            }
                            onCheckedChange={(checked) => {
                              const pageIds = editorHistoryItems.map((i) => i.id);
                              setSelectedSubmissionIds((prev) =>
                                checked
                                  ? Array.from(new Set([...prev, ...pageIds]))
                                  : prev.filter((id) => !pageIds.includes(id)),
                              );
                            }}
                          />
                          <label htmlFor="select-page" className="text-sm text-muted-foreground">
                            Select all {editorHistoryItems.length} on this page
                          </label>
                        </div>
                      </>
                    )}
                  <ul className="space-y-3">
                    {editorHistoryItems.map((item) => {
                      const displayLabel = item.presentation.title;
                      const statusClassName = statusColorClass(item.status, { clickable: true });
                      const target = openTarget(item);
                      return (
                        <li
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-4 bg-card hover:shadow-archival-sm transition-shadow"
                        >
                          <div className="flex items-center gap-4 min-w-0 flex-1">
                            {isEditor && !isArchivedView && (
                              <Checkbox
                                checked={selectedSubmissionIds.includes(item.id)}
                                onCheckedChange={(checked) =>
                                  setSelectedSubmissionIds((prev) =>
                                    checked
                                      ? [...prev, item.id]
                                      : prev.filter((id) => id !== item.id),
                                  )
                                }
                                aria-label={`Select ${displayLabel}`}
                              />
                            )}
                            <button
                              type="button"
                              onClick={() => goOpenDashboardItem(item)}
                              className="w-16 h-16 shrink-0 p-0 border-0 bg-transparent cursor-pointer rounded overflow-hidden focus:outline-none focus:ring-2 focus:ring-ring"
                              aria-label={`Open ${displayLabel}`}
                            >
                              <ImageOrPlaceholder
                                src={item.image_url}
                                alt={displayLabel}
                                className="w-full h-full object-contain bg-muted rounded border border-border hover:opacity-90 transition-opacity"
                              />
                            </button>
                            <div className="min-w-0">
                              <Link
                                to={target.to}
                                state={target.state}
                                className="font-medium text-foreground block truncate rounded hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                {displayLabel}
                              </Link>
                              <span className="text-muted-foreground text-sm">
                                by {item.contributor_username}
                              </span>
                              <SubmissionSummaryFields
                                presentation={item.presentation}
                                updatedAt={item.updated_at}
                                compact
                              />
                              {isArchivedView && (
                                <span className="text-xs text-muted-foreground block truncate">
                                  Archived
                                  {item.archived_by_username ? ` by ${item.archived_by_username}` : ""}
                                  {item.archived_at
                                    ? ` on ${new Date(item.archived_at).toLocaleDateString()}`
                                    : ""}
                                  {item.archive_reason ? ` - ${item.archive_reason}` : ""}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {item.batch_id != null && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditorBatchFilter(item.batch_id ?? null);
                                  setEditorHistoryPage(1);
                                }}
                                className="inline-flex items-center rounded-full border border-border bg-secondary px-3 py-1 text-xs font-semibold text-secondary-foreground hover:bg-secondary/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                aria-label={`Filter queue to Batch #${item.batch_id}`}
                              >
                                Batch #{item.batch_id}
                                {item.batch_item_count != null && item.batch_item_count >= 2
                                  ? ` (${item.batch_item_count})`
                                  : ""}
                              </button>
                            )}
                            <Badge variant="outline" className="rounded-full px-3 py-1 text-xs font-semibold">
                              {item.presentation.entryKind}
                            </Badge>
                            <Badge
                              className={`rounded-full px-3 py-1 text-xs font-semibold shadow-sm cursor-pointer ${statusClassName}`}
                              onClick={() => goOpenDashboardItem(item)}
                            >
                              {item.status === "needs_revision"
                                ? "Needs Revision"
                                : item.status === "approved"
                                  ? "Approved"
                                  : item.status === "rejected"
                                    ? "Rejected"
                                    : "Pending"}
                            </Badge>
                            {isArchivedView ? (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => void handleRestoreArchived(item)}
                                disabled={restoringId === item.id}
                              >
                                <ArchiveRestore className="mr-2 h-4 w-4" />
                                {restoringId === item.id ? "Restoring..." : "Restore"}
                              </Button>
                            ) : (
                              canArchive(item) && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => {
                                    setArchiveReason("");
                                    setArchiveTarget(item);
                                  }}
                                  aria-label={`Archive ${displayLabel}`}
                                >
                                  <Archive className="mr-2 h-4 w-4" />
                                  Archive
                                </Button>
                              )
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  </>
                )}

                {!editorHistoryLoading && !editorHistoryError && editorHistoryTotalCount > 0 && (
                  <div className="mt-8 flex flex-col items-center gap-4">
                    {editorHistoryTotalPages > 1 && (
                      <Pagination>
                        <PaginationContent>
                          <PaginationItem>
                            <PaginationPrevious
                              onClick={() => {
                                setEditorHistoryPage((p) => Math.max(1, p - 1));
                                window.scrollTo({ top: 0, left: 0, behavior: "auto" });
                              }}
                              disabled={editorHistoryPage === 1}
                            />
                          </PaginationItem>

                          {getPaginationPages(editorHistoryPage, editorHistoryTotalPages).map((p, i) =>
                            p === "ellipsis" ? (
                              <PaginationItem key={`ellipsis-history-${i}`}>
                                <PaginationEllipsis />
                              </PaginationItem>
                            ) : (
                              <PaginationItem key={`history-${p}`}>
                                <PaginationLink
                                  onClick={() => {
                                    setEditorHistoryPage(p);
                                    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
                                  }}
                                  isActive={editorHistoryPage === p}
                                  className="cursor-pointer"
                                >
                                  {p}
                                </PaginationLink>
                              </PaginationItem>
                            ),
                          )}

                          <PaginationItem>
                            <PaginationNext
                              onClick={() => {
                                setEditorHistoryPage((p) => Math.min(editorHistoryTotalPages, p + 1));
                                window.scrollTo({ top: 0, left: 0, behavior: "auto" });
                              }}
                              disabled={editorHistoryPage === editorHistoryTotalPages}
                            />
                          </PaginationItem>
                        </PaginationContent>
                      </Pagination>
                    )}

                    <div className="flex items-center gap-2">
                      <span className="text-sm text-muted-foreground">Records shown</span>
                      <Select
                        value={String(editorHistoryPageSize)}
                        onValueChange={(v) => {
                          const n = parseInt(v, 10);
                          if (n === 10 || n === 25 || n === 50 || n === 100) {
                            setEditorHistoryPageSize(n);
                            setEditorHistoryPage(1);
                          }
                        }}
                      >
                        <SelectTrigger className="h-9 w-[80px]" aria-label="Records per page">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="10">10</SelectItem>
                          <SelectItem value="25">25</SelectItem>
                          <SelectItem value="50">50</SelectItem>
                          <SelectItem value="100">100</SelectItem>
                        </SelectContent>
                      </Select>
                      {editorHistoryTotalPages > 1 && (
                        <>
                          <span className="text-sm text-muted-foreground">Go to page</span>
                          <Input
                            type="number"
                            min={1}
                            max={editorHistoryTotalPages}
                            placeholder="Page"
                            value={editorHistoryGoToInput}
                            onChange={(e) => {
                              const raw = e.target.value;
                              if (raw === "") {
                                setEditorHistoryGoToInput("");
                                return;
                              }
                              const n = parseInt(raw, 10);
                              if (Number.isNaN(n)) return;
                              const clamped = Math.max(1, Math.min(editorHistoryTotalPages, n));
                              setEditorHistoryGoToInput(String(clamped));
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                const n = parseInt(editorHistoryGoToInput, 10);
                                if (!Number.isNaN(n)) {
                                  setEditorHistoryPage(Math.max(1, Math.min(editorHistoryTotalPages, n)));
                                  window.scrollTo({ top: 0, left: 0, behavior: "auto" });
                                  setEditorHistoryGoToInput("");
                                }
                              }
                            }}
                            className="h-9 w-16 text-center [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                            aria-label="Go to history page number"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-9"
                            onClick={() => {
                              const n = parseInt(editorHistoryGoToInput, 10);
                              if (!Number.isNaN(n)) {
                                setEditorHistoryPage(Math.max(1, Math.min(editorHistoryTotalPages, n)));
                                window.scrollTo({ top: 0, left: 0, behavior: "auto" });
                                setEditorHistoryGoToInput("");
                              }
                            }}
                          >
                            Go
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </section>
              </div>
            </div>
          )}
      </main>
      <Footer />
    </div>

    <Dialog
      open={archiveTarget != null}
      onOpenChange={(open) => {
        if (archiving) return;
        if (!open) {
          setArchiveTarget(null);
          setArchiveError(null);
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Archive this entry</DialogTitle>
          <DialogDescription>
            This clears the entry off your review queue without deleting it. The
            submission, its status and your feedback are kept, the contributor
            still sees it on their own dashboard, and you can restore it from the
            Archived list at any time. Optionally record a reason.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          placeholder="Reason (optional) - e.g. duplicate, not needed, blatantly wrong"
          value={archiveReason}
          onChange={(e) => setArchiveReason(e.target.value)}
          disabled={archiving}
        />
        {archiveError && (
          <p role="alert" className="text-sm text-destructive">{archiveError}</p>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              setArchiveTarget(null);
              setArchiveError(null);
            }}
            disabled={archiving}
          >
            Cancel
          </Button>
          <Button onClick={() => void handleArchiveConfirm()} disabled={archiving}>
            {archiving ? "Archiving..." : "Archive Entry"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <Dialog
      open={removeBatchTarget != null}
      onOpenChange={(open) => {
        if (removingBatch) return;
        if (!open) setRemoveBatchTarget(null);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove draft batch?</DialogTitle>
          <DialogDescription>
            {removeBatchTarget
              ? `This removes Draft Batch #${removeBatchTarget.id} and its unsent draft entries (${formatDraftBatchCounts(removeBatchTarget)}). This cannot be undone.`
              : "This removes the draft batch and its unsent draft entries."}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => setRemoveBatchTarget(null)}
            disabled={removingBatch}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => void handleRemoveDraftBatchConfirm()}
            disabled={removingBatch}
          >
            {removingBatch ? "Removing..." : "Remove"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
  );
};

export default Dashboard;
