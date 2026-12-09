import { SubmissionFormData } from "@/lib/submission";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  appendSubmissionCitations, referenceDetailsForForm, parseCitationDetail,
  type ReferenceDetailInput,
} from "@/lib/submissionCitations";
import {
  CARRIED_OVER_LABEL,
  markingImageFromSourceMarkingImage,
  sourceMarkingImageFromState,
  insertCarriedTile,
} from "@/lib/coverFromImageHandoff";
import {
  COVER_TYPE_OPTIONS,
  DEFAULT_COVER_TYPE,
  isCoverTypeCode,
  normalizeCoverType,
} from "@/lib/coverTypes";
import { FieldError } from "@/components/FieldError";
import { fieldErrorId, fieldErrorProps } from "@/lib/fieldErrorProps";
import { FormErrorSummary } from "@/components/FormErrorSummary";
import { useFormProblems, type FormProblem } from "@/hooks/useFormProblems";
import { sortServerFieldErrors } from "@/lib/serverFieldErrors";
import { requestMessage } from "@/lib/requestMessage";
import { focusTargetWithin } from "@/lib/focusTarget";
import { workingButtonProps } from "@/lib/workingButton";
import { SEND_BUSY_LABEL, sendActionFor, type SendAction } from "@/lib/sendAction";
import { useLocation, useNavigate, useParams, useSearchParams, type NavigateOptions, type To } from "react-router-dom";
import { ArrowLeft, ChevronDown, Loader2, Upload } from "lucide-react";
import { OpenFullSizeLink } from "@/components/OpenFullSizeLink";
import {
  getSubmission,
  createSubmission,
  approveSubmittedEntry,
} from "@/services/submissions";
import { SUBMISSION_LABELS } from "@/labels/submission";
import { getCoverById } from "@/services/covers";

import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ImageCaptionInput } from "@/components/ImageCaptionInput";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
import {
  ALLOWED_IMAGE_TYPES,
  MAX_IMAGE_SIZE_MB,
  PICTURE_PICKER_HINT,
  refusedImagesMessage,
  sortPickedImageFiles,
} from "@/lib/pickedImageFiles";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";
import { PartialDateFields } from "@/components/PartialDateFields";
import { UploadProgress } from "@/components/UploadProgress";
import { SimilarEntriesPanel } from "@/components/SimilarEntriesPanel";
import { findSimilarCovers } from "@/lib/similarEntries";
import { WrongImageKindWarning } from "@/components/WrongImageKindWarning";
import { LowResolutionImageWarning } from "@/components/LowResolutionImageWarning";
import { LocalRotateImageDialog } from "@/components/LocalRotateImageDialog";
import { CoverReviewBanner } from "@/components/CoverReviewBanner";
import { MAIN_CONTENT_ID } from "@/components/SkipLink";
import { scrollBehavior } from "@/lib/motion";
import { useUnsavedChangesGuard } from "@/hooks/useUnsavedChangesGuard";
import { useInFlight } from "@/hooks/useInFlight";
import { keepEnterFromSubmitting } from "@/lib/formKeys";
import { APPROVAL_UNCERTAIN_NOTICE, isUncertainWrite, SEND_UNCERTAIN_NOTICE } from "@/lib/uncertainWrite";
import { PictureTileActions } from "@/components/PictureTileActions";
import { SubmissionSent } from "@/pages/SubmissionSent";
import { SENT_STATE_KEY, readSentSummary, type SubmissionSentSummary } from "@/lib/submissionSent";
import { looksLikeWrongKind, measureImageFile } from "@/lib/imageShape";
import { isBelowPreferredImageDpi, measureImageDpi } from "@/lib/imageResolution";
import {
  COVER_SUBMISSION_GUIDELINES,
  COVER_TYPE_HELP,
  COVER_DATE_HELP,
  INSTITUTIONAL_HELP,
  BACKSTAMP_HELP,
  NO_COVER_IMAGE_HELP,
  COVER_DESCRIPTION_HELP,
  REFERENCE_WORKS_HELP,
} from "@/labels/guidelines";
import { FieldHelp } from "@/components/FieldHelp";
import { isCoverSubmissionData } from "@/lib/submissionDisplay";
import {
  submissionImageMetasFromSubmittedData,
  isDraftSubmissionImage,
  markingImagesFromSubmissionMetas,
} from "@/lib/submissionImages";

import {
  partialDateInputFromDateSeen,
  partialDateInputFromSubmittedData,
  validatePartialDate,
  type PartialDateInput,
} from "@/lib/partialDate";
import { listCitationsForSubject } from "@/services/citations";
import {
  getImagesForSubject,
  getMarkingById,
  getMarkingCovers,
  normalizeImageUrl,
  resolveMarkingRoutingState,
  routingStateFromMarkingRecord,
  type AssociatedCover,
  type MarkingImage,
  type MarkingRecord,
} from "@/services/markings";
import { formatReferenceWorkLabel, getReferenceWorks, type ReferenceWorkRecord } from "@/services/referenceWorks";
import { compactReferenceWorkLine } from "@/lib/referenceWorkDisplay";

type Mode = "create" | "edit";

type PendingUpload = {
  key: string;
  file: File;
  tracing: boolean;
  previewUrl: string;
  /** Caption (T43), saved as the image's description on approval. */
  description: string;
};

// One entry in the combined image gallery. "existing" wraps an already-saved
// catalog or draft image; "pending" wraps a newly-picked file. Reorder and
// set-default operate across both kinds in a single ordered list.
type GalleryItem =
  | { kind: "existing"; key: string; img: MarkingImage }
  | { kind: "pending"; key: string; upload: PendingUpload };

type ReferenceDetailFieldErrors = {
  catalogNumber?: string;
  pageNumber?: string;
  citationUrl?: string;
};


const EMPTY_COVER_DATE: PartialDateInput = { unknown: false, year: "", month: "", day: "" };

const PAGE_NUMBER_RE = /^[A-Za-z0-9][A-Za-z0-9\s\-.,:;()/#]*$/;

/**
 * What the "remove the pictures?" question adds when some of them are already
 * on the published Cover: ticking the box takes those off the Cover itself.
 */
function publishedPicturesNote(total: number, published: number): string {
  if (published === 0) return "";
  const outcome = "will be removed from the Cover when this change is approved.";
  if (published < total) {
    return ` ${published} of them ${published === 1 ? "is" : "are"} already on the published Cover, and ${outcome}`;
  }
  return total === 1
    ? ` It is already on the published Cover, and it ${outcome}`
    : ` They are already on the published Cover, and they ${outcome}`;
}

/**
 * The same warning for a resumed draft that changes a published Cover. Such a
 * draft lists the Cover's own pictures beside the ones added to the draft, and
 * the form cannot tell them apart, so it gives no count.
 */
const RESUMED_EDIT_PICTURES_NOTE =
  " This draft changes a published Cover: any of these pictures that are already on the Cover" +
  " will be removed from it when this change is approved.";

/** Shown when the list loaded but a cited Reference Work is not in it; trying again cannot fix that. */
const CITED_WORK_MISSING_MESSAGE =
  "A Reference Work cited by this Cover is no longer in the list of Reference Works, so the Cover" +
  " cannot be saved from this form. Please ask an editor to check the Reference Works list.";

function buildEditState(cover: AssociatedCover | null | undefined) {
  const c = cover?.coverDetails ?? null;
  const seen = c?.datesSeen ?? [];
  const sorted = [...seen].sort((a, b) => String(a.date ?? "").localeCompare(String(b.date ?? "")));
  const primary = sorted[0];
  const coverDate: PartialDateInput =
    primary != null ? partialDateInputFromDateSeen(primary) : { ...EMPTY_COVER_DATE };

  return {
    type: normalizeCoverType(c?.type ?? null),
    isInstitutional: c?.isInstitutional === true,
    isBackstamp: cover?.isBackstamp === true,
    displaySubmitterName: c?.displaySubmitterName === true,
    description: c?.description ?? "",
    coverDate,
  };
}

function fileKey(file: File) {
  return `${file.name}-${file.size}-${file.lastModified}`;
}

type FieldErrorsShape = {
  type?: string;
  date?: string;
  images?: string;
  referenceWorks?: string;
  contributorComment?: string;
};

/** The server's name for a field -> this form's key for it, for errors the server reports by field. */
const COVER_SERVER_FIELDS: Readonly<Record<string, keyof FieldErrorsShape>> = {
  type: "type",
  cover_type: "type",
  date: "date",
  cover_date: "date",
  images: "images",
  reference_work_ids: "referenceWorks",
  reference_work_details: "referenceWorks",
  contributor_comment: "contributorComment",
};

const COVER_FIELD_SCROLL_ORDER: Array<{ key: keyof FieldErrorsShape; id: string }> = [
  { key: "type", id: "cover-type" },
  { key: "date", id: "cover-date" },
  // The button that opens the file picker: the hidden file input cannot take focus.
  { key: "images", id: "cover-images-button" },
  { key: "referenceWorks", id: "cover-reference-works" },
  { key: "contributorComment", id: "contributor-comment" },
];

function scrollAndFocusElement(el: HTMLElement | null): boolean {
  if (!el) return false;
  el.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
  const focusable = focusTargetWithin(el);
  if (typeof focusable.focus === "function") {
    window.setTimeout(() => focusable.focus(), 300);
  }
  return true;
}

/**
 * The Cover form's route element. After a Submit the form replaces its own
 * history entry with one that carries what was sent, and this shows the "Sent"
 * confirmation (card C6) in its place.
 */
export default function CoverEdit() {
  const sent = readSentSummary(useLocation().state);
  return sent ? <SubmissionSent summary={sent} /> : <CoverEditForm />;
}

function CoverEditForm() {
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams();
  const [searchParams] = useSearchParams();
  const user = useAuth();
  // Editor-only "Submit & Approve" next to "Submit for Review".
  // Same roles canReviewSubmission accepts; see approveSubmittedEntry.
  const isStateEditor =
    user?.role === "editor" || user?.role === "administrator" || user?.is_superuser === true;
  const showSubmitAndApprove = isStateEditor;

  const markingId = params.id ? parseInt(String(params.id).replace(/^api-/, ""), 10) : NaN;
  const routeCoverId = params.coverId ? parseInt(String(params.coverId).replace(/^api-/, ""), 10) : null;
  const mode: Mode = routeCoverId != null && Number.isFinite(routeCoverId) ? "edit" : "create";
  const editSubmissionIdRaw = searchParams.get("edit");
  const editSubmissionId =
    editSubmissionIdRaw && /^\d+$/.test(editSubmissionIdRaw)
      ? parseInt(editSubmissionIdRaw, 10)
      : null;
  // Create Similar (Trello T44): ?copy=<coverId> on the new-cover route starts a
  // NEW Cover under this Marking from that cover's fields and citations. No
  // edit_cover_* key is sent, so approval creates a separate Cover.
  const copyParam = searchParams.get("copy");
  const copySourceCoverId =
    mode === "create" && editSubmissionId == null && copyParam && /^\d+$/.test(copyParam)
      ? parseInt(copyParam, 10)
      : null;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draftLoadDone, setDraftLoadDone] = useState(editSubmissionId == null);
  const [draftLoadError, setDraftLoadError] = useState<string | null>(null);
  const [coverRow, setCoverRow] = useState<AssociatedCover | null>(null);
  const [copySource, setCopySource] = useState<AssociatedCover | null>(null);
  // T48: every sibling cover of the parent Marking, for the advisory
  // "similar existing Covers" panel; the edited cover is excluded below.
  const [siblingCovers, setSiblingCovers] = useState<AssociatedCover[]>([]);
  const [resumedEditCoverId, setResumedEditCoverId] = useState<number | null>(null);
  // Captions typed on images already saved with a resumed draft (T87), by tile key.
  const [savedCaptionEdits, setSavedCaptionEdits] = useState<Record<string, string>>({});
  const [copySourceError, setCopySourceError] = useState<string | null>(null);
  const [markingRecord, setMarkingRecord] = useState<MarkingRecord | null>(null);
  // Review state of a submission resumed via ?edit=<id>. `mode` is "edit" only when the
  // route carries a coverId, but the dashboard sends a needs-revision cover to
  // /record/:id/cover/new?edit=<id> — i.e. create mode — so coverRow is never loaded on
  // the one path contributors actually take. Without this, the editor's feedback is
  // invisible to the person being asked to act on it.
  const [draftReview, setDraftReview] = useState<{
    status: string;
    reviewNotes: string | null;
  } | null>(null);

  const initial = useMemo(
    () => (mode === "edit" ? buildEditState(coverRow) : null),
    [mode, coverRow],
  );

  // Review banners must work on both routes into this page: /cover/:coverId/edit (coverRow)
  // and /cover/new?edit=<submissionId> (draftReview).
  const reviewStatus = mode === "edit" ? coverRow?.reviewStatus ?? null : draftReview?.status ?? null;
  const reviewNotes = mode === "edit" ? coverRow?.reviewNotes ?? null : draftReview?.reviewNotes ?? null;

  const [type, setType] = useState(mode === "create" ? "" : DEFAULT_COVER_TYPE);
  const [isInstitutional, setIsInstitutional] = useState(false);
  const [isBackstamp, setIsBackstamp] = useState(false);
  const [displaySubmitterName, setDisplaySubmitterName] = useState(false);
  const [canChangeSubmitterName, setCanChangeSubmitterName] = useState(
    mode === "create" && editSubmissionId == null,
  );
  const [description, setDescription] = useState("");
  const [coverDate, setCoverDate] = useState<PartialDateInput>({ ...EMPTY_COVER_DATE });
  const [noCoverImage, setNoCoverImage] = useState(false);
  const [confirmRemoveImagesOpen, setConfirmRemoveImagesOpen] = useState(false);
  /** What the question says, fixed when it opens so it does not change while it closes. */
  const [removeImagesAsk, setRemoveImagesAsk] = useState({ total: 0, publishedNote: "" });
  const focusBeforeRemoveImagesRef = useRef<HTMLElement | null>(null);
  /**
   * Why the last picked or dropped files were not all added; null when they
   * were. `pick` numbers the attempt, so the same refusal is announced again.
   */
  const [refusedImages, setRefusedImages] = useState<{ message: string; pick: number } | null>(null);
  const pickCountRef = useRef(0);

  const [fieldErrors, setFieldErrors] = useState<FieldErrorsShape>({});
  // The error summary at the top of the form (Trello T136): shown after a
  // failed send, built from the error maps below, and given focus.
  const formProblems = useFormProblems();
  const [referenceDetailErrorsById, setReferenceDetailErrorsById] = useState<
    Record<number, ReferenceDetailFieldErrors>
  >({});

  const [contributorComment, setContributorComment] = useState("");

  // One send at a time for every send button (Submit, Save as Draft, Submit &
  // Approve): the lock is taken before anything is awaited.
  const { inFlight: submitting, run: runSend, isRunning: sendIsRunning } = useInFlight();
  // Which send button was pressed, so that one carries the "working" label (Trello T136).
  const [sendAction, setSendAction] = useState<SendAction | null>(null);
  const busyWith = submitting ? sendAction : null;

  const coverId = coverRow?.coverDetails?.id ?? null;
  // Single ordered gallery: already-saved images interleaved with new uploads.
  // Reorder + set-default operate across the whole list; the chosen order is sent
  // as image_order and applied at approval (see backend
  // _reorder_metas_by_image_order in common/api/v2/views.py). The edit form never
  // writes to the catalog directly.
  const [gallery, setGallery] = useState<GalleryItem[]>([]);
  const [imagesLoading, setImagesLoading] = useState(false);
  // Catalog image URLs the contributor removed during this edit session. Sent as
  // removed_existing_image_keys so the catalog image is dropped on approval.
  const [removedExistingImageKeys, setRemovedExistingImageKeys] = useState<string[]>([]);
  // Gallery keys whose pixel dimensions read as a marking closeup rather than a
  // cover scan (issue #76). Keyed rather than flagged on the item so removing
  // an image drops it from the count for free.
  const [markingLikeImageKeys, setMarkingLikeImageKeys] = useState<string[]>([]);
  const [lowResolutionImageKeys, setLowResolutionImageKeys] = useState<string[]>([]);
  // The new upload whose Rotate dialog is open (Trello T66, Cover form).
  const [rotateTargetKey, setRotateTargetKey] = useState<string | null>(null);
  const markingLikeImageCount = useMemo(
    () => gallery.filter((item) => markingLikeImageKeys.includes(item.key)).length,
    [gallery, markingLikeImageKeys],
  );
  const lowResolutionImageCount = useMemo(
    () => gallery.filter((item) => lowResolutionImageKeys.includes(item.key)).length,
    [gallery, lowResolutionImageKeys],
  );

  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dropActive, setDropActive] = useState(false);
  // How far a send that carries pictures has got, 0 to 100; null between sends.
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);

  const [referenceWorks, setReferenceWorks] = useState<ReferenceWorkRecord[]>([]);
  const [referenceWorksLoading, setReferenceWorksLoading] = useState(true);
  const [referenceWorksError, setReferenceWorksError] = useState<string | null>(null);
  const [referenceWorksReloadKey, setReferenceWorksReloadKey] = useState(0);
  const [citedWorkMissing, setCitedWorkMissing] = useState(false);
  const referenceWorksTriggerRef = useRef<HTMLButtonElement>(null);
  const focusReferenceWorksAfterRetryRef = useRef(false);
  const [selectedReferenceWorks, setSelectedReferenceWorks] = useState<ReferenceWorkRecord[]>([]);
  const [referenceDetailsById, setReferenceDetailsById] = useState<Record<number, ReferenceDetailInput>>({});

  const citationsLoadedRef = useRef(false);
  // The same fact as citationsLoadedRef, as state, so the leave-page guard
  // knows when the page has finished filling the form by itself.
  const [citationsLoaded, setCitationsLoaded] = useState(false);

  useEffect(() => {
    citationsLoadedRef.current = false;
    setCitationsLoaded(false);
  }, [routeCoverId, mode, editSubmissionId]);

  // Resume an existing cover draft from My Submissions (?edit=submissionId).
  useEffect(() => {
    if (editSubmissionId == null || mode !== "create") {
      setDraftLoadDone(true);
      setDraftLoadError(null);
      setDraftReview(null);
      return;
    }
    if (referenceWorksLoading) return;
    if (referenceWorksError) {
      setDraftLoadError(referenceWorksError);
      setDraftLoadDone(true);
      return;
    }
    let cancelled = false;
    setDraftLoadDone(false);
    setDraftLoadError(null);
    void (async () => {
      try {
        const submission = await getSubmission(editSubmissionId);
        if (!cancelled) {
          setDraftReview({
            status: String(submission.status ?? "").toLowerCase(),
            reviewNotes: submission.reviewNotes ?? null,
          });
        }
        const sd = submission.submittedData;
        if (!sd || typeof sd !== "object" || !isCoverSubmissionData(sd)) {
          if (!cancelled) {
            setDraftLoadError("This draft is not a cover submission.");
            setDraftLoadDone(true);
          }
          return;
        }
        const typeVal = String(sd.type ?? "").trim().toUpperCase();
        if (isCoverTypeCode(typeVal)) setType(typeVal);
        const draftDate = partialDateInputFromSubmittedData(sd);
        if (draftDate.unknown || draftDate.year || draftDate.month || draftDate.day) {
          setCoverDate(draftDate);
        }
        setIsInstitutional(String(sd.is_institutional) === "true");
        setIsBackstamp(String(sd.is_backstamp) === "true");
        setDisplaySubmitterName(String(sd.display_submitter_name) === "true");
        const editedCoverId = Number(sd.edit_cover_id);
        setResumedEditCoverId(Number.isInteger(editedCoverId) && editedCoverId > 0 ? editedCoverId : null);
        const editedCover = Number.isInteger(editedCoverId) && editedCoverId > 0
          ? await getCoverById(editedCoverId)
          : null;
        if (cancelled) return;
        setCanChangeSubmitterName(
          Number.isInteger(editedCoverId) && editedCoverId > 0
            ? editedCover?.canChangeSubmitterName === true
            : true,
        );
        setDescription(String(sd.description ?? ""));
        const loadedNoCoverImage = String(sd.no_cover_image) === "true";
        setNoCoverImage(loadedNoCoverImage);
        const comment = String(sd.contributor_comment ?? "").trim();
        if (comment) setContributorComment(comment);

        const refIds = sd.reference_work_ids ?? [];
        if (refIds.some((id) => !referenceWorks.some((work) => work.id === id))) {
          throw new Error("Could not load all selected Reference Works.");
        }
        setSelectedReferenceWorks(referenceWorks.filter((work) => refIds.includes(work.id)));
        setReferenceDetailsById(referenceDetailsForForm(
          sd.reference_work_details,
        ));

        const metas = submissionImageMetasFromSubmittedData(sd);
        const draftImages = markingImagesFromSubmissionMetas(metas, markingId);
        // Trello T37: a "Create cover from this image" draft has no uploaded
        // meta for its picture, only an id the server resolves for us. Router
        // state is long gone by the time a Dashboard link reopens the draft,
        // so this is the only way the tile comes back.
        const carried = submission.sourceMarkingImage;
        if (!loadedNoCoverImage && (draftImages.length > 0 || carried)) {
          const tags = sd.cover_image_tags ?? [];
          const metaItems = draftImages.map((img, i) => ({
            kind: "existing" as const,
            key: normalizeImageUrl(img.imageUrl),
            img: { ...img, isTracing: tags[i] === "tracing" },
          }));
          // Back at the slot the contributor left it in (workspace issues.md
          // #181); first when the draft predates the recorded position.
          setGallery(
            carried
              ? insertCarriedTile(
                  metaItems,
                  {
                    kind: "existing" as const,
                    key: normalizeImageUrl(carried.imageUrl),
                    img: markingImageFromSourceMarkingImage(carried, markingId),
                  },
                  carried.position,
                )
              : metaItems,
          );
        }

        if (!cancelled) setDraftLoadDone(true);
      } catch {
        if (!cancelled) {
          setDraftLoadError("Could not load cover draft.");
          setDraftLoadDone(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [editSubmissionId, markingId, mode, referenceWorks, referenceWorksLoading, referenceWorksError]);

  useEffect(() => {
    if (mode !== "edit" || !initial) return;
    setType(initial.type);
    setIsInstitutional(initial.isInstitutional);
    setIsBackstamp(initial.isBackstamp);
    setDisplaySubmitterName(initial.displaySubmitterName);
    setDescription(initial.description);
    setCoverDate(initial.coverDate);
    setNoCoverImage(false);
  }, [mode, initial]);

  const coverRowId = coverRow?.id;
  const coverContributorComment = coverRow?.contributorComment;

  useEffect(() => {
    if (coverRowId == null) return;
    setContributorComment(coverContributorComment ?? "");
  }, [coverRowId, coverContributorComment]);

  useEffect(() => {
    let cancelled = false;
    setReferenceWorksLoading(true);
    // The error stays up until a load succeeds, so Retry keeps its place (and
    // keyboard focus) while the list is asked for again.
    getReferenceWorks()
      .then((rows) => {
        if (cancelled) return;
        setReferenceWorks(rows);
        setReferenceWorksError(null);
      })
      .catch(() => {
        if (!cancelled) setReferenceWorksError("Could not load reference works.");
      })
      .finally(() => {
        if (!cancelled) setReferenceWorksLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [referenceWorksReloadKey]);

  // Asks for the list (and then this Cover's citations) again after a failed
  // load, without reloading the page (a reload would empty the form).
  const retryReferenceWorks = () => {
    if (referenceWorksLoading) return;
    focusReferenceWorksAfterRetryRef.current = true;
    setReferenceWorksReloadKey((key) => key + 1);
  };

  // Retry goes away when the list loads; hand focus to the list's own button.
  useEffect(() => {
    if (!focusReferenceWorksAfterRetryRef.current || referenceWorksLoading) return;
    focusReferenceWorksAfterRetryRef.current = false;
    if (!referenceWorksError) referenceWorksTriggerRef.current?.focus();
  }, [referenceWorksLoading, referenceWorksError]);

  useEffect(() => {
    if (!Number.isFinite(markingId) || markingId <= 0) {
      setMarkingRecord(null);
      return;
    }
    let cancelled = false;
    getMarkingById(markingId)
      .then((rec) => {
        if (!cancelled) setMarkingRecord(rec);
      })
      .catch(() => {
        if (!cancelled) setMarkingRecord(null);
      });
    return () => {
      cancelled = true;
    };
  }, [markingId]);

  useEffect(() => {
    if (!Number.isFinite(markingId) || markingId <= 0) {
      setLoadError("Invalid marking id.");
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    getMarkingCovers(markingId)
      .then(({ covers }) => {
        if (cancelled) return;
        setSiblingCovers(covers);
        if (mode === "create") {
          setCoverRow(null);
          if (copySourceCoverId != null) {
            const source = covers.find((c) => c.coverDetails?.id === copySourceCoverId) ?? null;
            if (source) setCopySource(source);
            else setCopySourceError("The Cover to start from is not linked to this Marking. Fill in the form from scratch.");
          }
          return;
        }
        const found = covers.find((c) => c.coverDetails?.id === routeCoverId) ?? null;
        if (!found) {
          setLoadError("Cover not found for this marking.");
          setCoverRow(null);
          return;
        }
        setCoverRow(found);
        setCanChangeSubmitterName(found.coverDetails?.canChangeSubmitterName === true);
      })
      .catch(() => {
        if (!cancelled) setLoadError("Unable to load cover details.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [markingId, routeCoverId, mode, copySourceCoverId]);

  // Only the fields a sibling Cover shares; its date, images, comment and
  // submitter-name choice describe the source itself and stay behind.
  useEffect(() => {
    if (!copySource) return;
    const shared = buildEditState(copySource);
    setType(shared.type);
    setIsInstitutional(shared.isInstitutional);
    setIsBackstamp(shared.isBackstamp);
    setDescription(shared.description);
  }, [copySource]);

  // Citations come from the cover being edited, or from the Create Similar source.
  const citationSourceCoverId =
    mode === "edit" ? coverRow?.coverDetails?.id ?? null : copySource?.coverDetails?.id ?? null;
  // An edit, or a Create Similar copy, starts from citations that must be on
  // the form before it is saved; without them the save would drop them.
  const startsFromCitations = mode === "edit" || citationSourceCoverId != null;
  useEffect(() => {
    if (
      citationSourceCoverId == null ||
      referenceWorksLoading || referenceWorksError ||
      citationsLoadedRef.current
    ) {
      return;
    }
    const cid = citationSourceCoverId;
    let cancelled = false;
    void listCitationsForSubject({ subjectType: "COVER", subjectId: cid }).then((rows) => {
      if (cancelled) return;
      const picked: ReferenceWorkRecord[] = [];
      const details: Record<number, ReferenceDetailInput> = {};
      for (const row of rows) {
        const rw = referenceWorks.find((w) => w.id === row.referenceWorkId);
        if (!rw) {
          // The list did load; the cited work is not in it. Say so, and do not offer Retry.
          setCitedWorkMissing(true);
          setReferenceWorksError(CITED_WORK_MISSING_MESSAGE);
          return;
        }
        picked.push(rw);
        details[rw.id] = parseCitationDetail(row.citationDetail, row.catalogNumber);
      }
      if (picked.length > 0) {
        setSelectedReferenceWorks(picked);
        setReferenceDetailsById((prev) => ({ ...details, ...prev }));
      }
      citationsLoadedRef.current = true;
      setCitationsLoaded(true);
    }).catch(() => {
      if (!cancelled) setReferenceWorksError("Could not load Citations.");
    });
    return () => {
      cancelled = true;
    };
  }, [citationSourceCoverId, referenceWorks, referenceWorksLoading, referenceWorksError]);

  const refreshImages = async () => {
    if (coverId == null) {
      // Create/draft flow stores images in submitted_data until a Cover row exists.
      return;
    }
    setImagesLoading(true);
    try {
      const imgs = await getImagesForSubject({ subjectType: "COVER", subjectId: coverId });
      setGallery(
        imgs.map((img) => ({
          kind: "existing" as const,
          key: normalizeImageUrl(img.imageUrl),
          img,
        })),
      );
    } finally {
      setImagesLoading(false);
    }
  };

  useEffect(() => {
    void refreshImages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coverId]);

  /**
   * "Create cover from this image" (issues.md 167 / Trello T37).
   *
   * The marking screen sends an image descriptor in router state. It is shown
   * as a CARRIED-OVER image, not re-uploaded: the bytes already exist on the
   * server, and uploading a copy would put a second file on disk and a second
   * row on the cover for one picture.
   *
   * So the form sends no file for it -- only `source_marking_image_id`. On
   * approval the backend repoints that one existing Image to the new cover,
   * which is also what removes it from the marking's thumbnails. One row, one
   * file, no duplicate, and no delete (issues.md 113: destroy drops the row and
   * leaves the file, with no reaper).
   *
   * An `existing` gallery item satisfies the "at least one image" rule and
   * appends nothing to the FormData, which is exactly the behaviour wanted.
   */
  useEffect(() => {
    if (mode !== "create") return;
    const source = sourceMarkingImageFromState(location.state);
    if (!source || seededImageRef.current === source.imageId) return;
    seededImageRef.current = source.imageId;

    setGallery((prev) =>
      prev.length > 0
        ? prev
        : [
            {
              kind: "existing" as const,
              key: normalizeImageUrl(source.imageUrl),
              img: markingImageFromSourceMarkingImage(source, markingId ?? 0),
            },
          ],
    );
  }, [mode, location.state, markingId]);

  /** Guards against re-seeding when the effect re-runs. */
  const seededImageRef = useRef<number | null>(null);
  const returnPath = () => {
    const from = (location.state as { from?: string } | null)?.from;
    if (from) return from;
    if (mode === "edit" && routeCoverId != null) {
      return `/record/${markingId}/cover/${routeCoverId}`;
    }
    return `/record/${markingId}`;
  };

  const handleBack = () => {
    navigate(returnPath());
  };

  const handleCancelEditing = () => {
    navigate(returnPath());
  };

  const mergePickedFiles = (files: FileList | File[] | null) => {
    if (!files || (Array.isArray(files) && files.length === 0)) return;
    const list = Array.isArray(files) ? files : Array.from(files);
    const sorted = sortPickedImageFiles(list);
    // A refused picture is named with the reason, never dropped silently.
    const refusal = refusedImagesMessage(sorted);
    pickCountRef.current += 1;
    setRefusedImages(refusal ? { message: refusal, pick: pickCountRef.current } : null);
    const next: GalleryItem[] = [];
    for (const file of sorted.accepted) {
      const key = fileKey(file);
      next.push({
        kind: "pending",
        key,
        upload: {
          key,
          file,
          tracing: false,
          previewUrl: URL.createObjectURL(file),
          description: "",
        },
      });
    }
    if (next.length === 0) {
      // Clear the picker so choosing the same file again is noticed.
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    setNoCoverImage(false);
    setGallery((prev) => {
      const seen = new Set(prev.map((p) => p.key));
      const additions = next.filter((p) => !seen.has(p.key));
      return [...prev, ...additions];
    });
    setFieldErrors((prev) => ({ ...prev, images: undefined }));
    if (inputRef.current) inputRef.current.value = "";
    // The inverse of the marking form's check (issue #76): a small, square
    // image on the cover form is probably a marking closeup. Best-effort --
    // an image that will not decode is left alone.
    for (const item of next) {
      if (item.kind !== "pending") continue;
      const { key, upload } = item;
      void measureImageFile(upload.file).then((dimensions) => {
        if (!dimensions || !looksLikeWrongKind(dimensions, "COVER")) return;
        setMarkingLikeImageKeys((prev) =>
          prev.includes(key) ? prev : [...prev, key],
        );
      });
      void measureImageDpi(upload.file).then((dpi) => {
        if (!isBelowPreferredImageDpi(dpi)) return;
        setLowResolutionImageKeys((prev) =>
          prev.includes(key) ? prev : [...prev, key],
        );
      });
    }
  };

  // Swap a new upload for its turned copy, keeping its place, key, Tracing flag
  // and caption. A turn only moves the same pixels (and may add white
  // corners), so the marking-closeup and resolution flags measured on pick
  // still describe the image.
  // Object URLs are made and revoked here, not in the updater, which React may
  // run twice.
  const replacePendingUpload = (key: string, file: File) => {
    const target = gallery.find((item) => item.kind === "pending" && item.key === key);
    if (target?.kind !== "pending") return;
    URL.revokeObjectURL(target.upload.previewUrl);
    const previewUrl = URL.createObjectURL(file);
    setGallery((prev) =>
      prev.map((item) =>
        item.kind === "pending" && item.key === key
          ? { ...item, upload: { ...item.upload, file, previewUrl } }
          : item,
      ),
    );
  };
  const rotateTarget = gallery.find(
    (item): item is Extract<GalleryItem, { kind: "pending" }> =>
      item.kind === "pending" && item.key === rotateTargetKey,
  );

  // Reorder + set-default + tracing + remove all act on the single combined
  // gallery, so they work uniformly across already-saved and newly-picked images.
  const removeGalleryAt = (index: number) => {
    setGallery((prev) => {
      const item = prev[index];
      if (!item) return prev;
      if (item.kind === "pending") {
        URL.revokeObjectURL(item.upload.previewUrl);
      } else {
        // Both catalog images and draft previews carry a media URL whose tail is
        // the storage_filename; the backend tail-matches removed keys against it,
        // so the same key works for a published-cover edit and a draft resume.
        const key = normalizeImageUrl(item.img.imageUrl);
        if (key) {
          setRemovedExistingImageKeys((keys) => (keys.includes(key) ? keys : [...keys, key]));
        }
      }
      return prev.filter((_, i) => i !== index);
    });
    setFieldErrors((prev) => ({ ...prev, images: undefined }));
    // The refusal was about an earlier pick; the picture list has moved on.
    setRefusedImages(null);
  };

  // Ticking "No image is available" removes every picture on the form, so it
  // asks first when there are pictures to lose (as the Marking form does).
  const setNoCoverImageChecked = (checked: boolean) => {
    if (checked && gallery.length > 0) {
      focusBeforeRemoveImagesRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      // Removing pictures that are already on the published Cover changes the Cover itself.
      const saved = gallery.filter((item) => item.kind === "existing").length;
      const publishedNote =
        mode === "edit"
          ? publishedPicturesNote(gallery.length, saved)
          : resumedEditCoverId != null && saved > 0
            ? RESUMED_EDIT_PICTURES_NOTE
            : "";
      setRemoveImagesAsk({ total: gallery.length, publishedNote });
      setConfirmRemoveImagesOpen(true);
      return;
    }
    applyNoCoverImage(checked);
  };

  const applyNoCoverImage = (checked: boolean) => {
    setNoCoverImage(checked);
    setFieldErrors((prev) => ({ ...prev, images: undefined }));
    if (!checked) return;
    setRefusedImages(null);
    setGallery((prev) => {
      const removed = prev
        .filter(
          (item): item is Extract<GalleryItem, { kind: "existing" }> =>
            item.kind === "existing",
        )
        .map((item) => normalizeImageUrl(item.img.imageUrl))
        .filter((url) => url.length > 0);
      if (removed.length > 0) {
        setRemovedExistingImageKeys((keys) => {
          const next = [...keys];
          for (const url of removed) {
            if (!next.includes(url)) next.push(url);
          }
          return next;
        });
      }
      for (const item of prev) {
        if (item.kind === "pending") URL.revokeObjectURL(item.upload.previewUrl);
      }
      return [];
    });
    if (inputRef.current) inputRef.current.value = "";
  };

  const moveGalleryBy = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    setGallery((prev) => {
      if (target < 0 || target >= prev.length) return prev;
      const next = prev.slice();
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const setGalleryDefault = (index: number) => {
    if (index <= 0) return;
    setGallery((prev) => {
      if (index >= prev.length) return prev;
      const next = prev.slice();
      const [picked] = next.splice(index, 1);
      next.unshift(picked);
      return next;
    });
  };

  const setGalleryTracingAt = (index: number, tracing: boolean) => {
    setGallery((prev) =>
      prev.map((item, i) => {
        if (i !== index) return item;
        return item.kind === "pending"
          ? { ...item, upload: { ...item.upload, tracing } }
          : { ...item, img: { ...item.img, isTracing: tracing } };
      }),
    );
  };

  const setPendingDescription = (key: string, description: string) => {
    setGallery((prev) =>
      prev.map((item) =>
        item.key === key && item.kind === "pending"
          ? { ...item, upload: { ...item.upload, description } }
          : item,
      ),
    );
  };

  const validateForm = (saveAsDraft: boolean): boolean => {
    if (saveAsDraft) {
      setReferenceDetailErrorsById({});
      setFieldErrors({});
      return true;
    }
    const errors: FieldErrorsShape = {};
    const referenceDetailErrors: Record<number, ReferenceDetailFieldErrors> = {};

    if (!type.trim()) {
      errors.type = "Cover type is required.";
    }
    const dateResult = validatePartialDate(coverDate);
    if (dateResult.ok === false) {
      errors.date = dateResult.error;
    }
    const imageCount = gallery.length;
    if (imageCount < 1 && !noCoverImage) {
      errors.images = "Add at least one cover image or confirm no image is available.";
    }

    for (const work of selectedReferenceWorks) {
      const detail = referenceDetailsById[work.id];
      const catalogNum = detail?.catalogNumber?.trim() ?? "";
      const page = detail?.pageNumber.trim() ?? "";
      const citationUrl = detail?.citationUrl.trim() ?? "";
      const rowErrors: ReferenceDetailFieldErrors = {};

      if (catalogNum) {
        if (catalogNum.length > 100) {
          rowErrors.catalogNumber = "Catalog number must be 100 characters or fewer";
        } else if (!PAGE_NUMBER_RE.test(catalogNum)) {
          rowErrors.catalogNumber = "Catalog number has invalid characters";
        }
      }
      if (page) {
        if (page.length > 120) {
          rowErrors.pageNumber = "Page number must be 120 characters or fewer";
        } else if (!PAGE_NUMBER_RE.test(page)) {
          rowErrors.pageNumber = "Page number has invalid characters";
        }
      }
      if (citationUrl) {
        if (citationUrl.length > 2000) {
          rowErrors.citationUrl = "Citation URL must be 2000 characters or fewer";
        } else {
          try {
            const parsed = new URL(citationUrl);
            if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
              rowErrors.citationUrl = "Citation URL must start with http:// or https://";
            }
          } catch {
            rowErrors.citationUrl = "Citation URL must be a valid URL";
          }
        }
      }

      if (rowErrors.catalogNumber || rowErrors.pageNumber || rowErrors.citationUrl) {
        referenceDetailErrors[work.id] = rowErrors;
      }
    }

    setReferenceDetailErrorsById(referenceDetailErrors);
    if (Object.keys(referenceDetailErrors).length > 0) {
      errors.referenceWorks = "Fix citation fields for selected reference works.";
    }

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      // Listed at the top of the form, each a link to its field (Trello T136).
      formProblems.show();
      return false;
    }
    return true;
  };

  // Everything the person can enter, as one comparable string, so leaving the
  // page with unsaved input can be caught (see useUnsavedChangesGuard).
  const enteredValuesSnapshot = useMemo(
    () =>
      JSON.stringify({
        type, isInstitutional, isBackstamp, displaySubmitterName, description, coverDate,
        noCoverImage, contributorComment, removedExistingImageKeys, savedCaptionEdits,
        referenceDetailsById,
        referenceWorkIds: selectedReferenceWorks.map((work) => work.id),
        gallery: gallery.map((item) =>
          item.kind === "pending"
            ? [item.key, item.upload.tracing, item.upload.description]
            : [item.key, item.img.isTracing === true],
        ),
      }),
    [
      type, isInstitutional, isBackstamp, displaySubmitterName, description, coverDate,
      noCoverImage, contributorComment, removedExistingImageKeys, savedCaptionEdits,
      referenceDetailsById, selectedReferenceWorks, gallery,
    ],
  );
  const unsavedGuard = useUnsavedChangesGuard({
    snapshot: enteredValuesSnapshot,
    // Not ready while the page is still filling the form by itself: the cover
    // being edited, a resumed draft, a cover being copied, and their citations
    // and pictures.
    ready:
      !loading &&
      draftLoadDone &&
      !imagesLoading &&
      (citationSourceCoverId == null || citationsLoaded || referenceWorksError != null) &&
      (copySourceCoverId == null || copySource != null || copySourceError != null),
    description:
      "What you have entered on this form has not been saved and will be lost. " +
      "To keep it, stay on this page and choose Save as Draft.",
  });

  // Save a cover draft (asDraft=true) or submit it for editor review (asDraft=false).
  // Both create a Submission via createSubmission; only the save_as_draft flag and
  // the post-success toast/navigation differ. A submitted cover goes through the same
  // review queue as a marking, so it appears under My Submissions (contributor) and the
  // editor pending-review queue -- not directly on the marking record. The backend sets
  // status=pending when save_as_draft is absent and materializes the Cover + CoverMarking
  // on approval (see backend SubmissionViewSet.approve / submission_apply.py).
  //
  // approve=true is the editor-only "Submit & Approve" button: submit as
  // above, then approve the new submission (approveSubmittedEntry). It is
  // ignored when asDraft is true.
  const submitCoverSubmission = (asDraft: boolean, approve = false) => {
    if (sendIsRunning()) return Promise.resolve(undefined);
    setSendAction(sendActionFor(asDraft, approve));
    return runSend(() => sendCover(asDraft, approve));
  };

  // The error summary's list, from the same maps that put a message beside
  // each field: fix a field and its line leaves the list. A citation problem
  // links to the citation box itself, not to the section.
  // The list of Reference Works matters only when this Cover cites one, or
  // when the citations it starts from (the Cover being edited, or the Create
  // Similar source) are not known yet: a failed load must not block a Cover
  // that has no citation.
  const citationsUnknown = startsFromCitations && !citationsLoaded;
  const citationsUnchecked =
    selectedReferenceWorks.length > 0 && (referenceWorksLoading || referenceWorksError != null);
  const citationsProblem =
    citationsUnknown || citationsUnchecked
      ? `Citations are not ready. ${
          citedWorkMissing
            ? CITED_WORK_MISSING_MESSAGE
            : referenceWorksError
              ? `${referenceWorksError} Choose Retry under Reference Works, then save again.`
              : "Wait for the Citations to load before saving."
        }`
      : null;
  const oversizedPictureProblem = gallery.some(
    (item) => item.kind === "pending" && item.upload.file.size > MAX_IMAGE_SIZE_MB * 1024 * 1024,
  )
    ? `A picture is too large. Use pictures under ${MAX_IMAGE_SIZE_MB}MB.`
    : null;

  const summaryProblems = useMemo<FormProblem[]>(() => {
    const list: FormProblem[] = [];
    const citationProblems: FormProblem[] = [];
    for (const work of selectedReferenceWorks) {
      const row = referenceDetailErrorsById[work.id];
      if (!row) continue;
      if (row.catalogNumber) {
        citationProblems.push({ targetId: `cover-reference-catalog-number-${work.id}`, message: row.catalogNumber });
      }
      if (row.pageNumber) citationProblems.push({ targetId: `cover-reference-page-${work.id}`, message: row.pageNumber });
      if (row.citationUrl) citationProblems.push({ targetId: `cover-reference-url-${work.id}`, message: row.citationUrl });
    }
    for (const { key, id } of COVER_FIELD_SCROLL_ORDER) {
      const message = fieldErrors[key];
      if (!message) continue;
      if (key === "referenceWorks" && citationProblems.length > 0) list.push(...citationProblems);
      else list.push({ targetId: id, message });
    }
    // Worked out from the form as it is now, so each leaves when it is fixed.
    if (oversizedPictureProblem) list.push({ targetId: "cover-images-button", message: oversizedPictureProblem });
    if (citationsProblem) list.push({ targetId: "cover-reference-works", message: citationsProblem });
    return [...list, ...formProblems.extra];
  }, [
    fieldErrors, referenceDetailErrorsById, selectedReferenceWorks, formProblems.extra,
    citationsProblem, oversizedPictureProblem,
  ]);

  const sendCover = async (asDraft: boolean, approve: boolean) => {
    formProblems.clear();
    if (citationsProblem) {
      // Listed from `citationsProblem` itself, so the line leaves once the citations load.
      formProblems.show();
      return;
    }
    if (!user) {
      formProblems.show({
        notice: {
          title: "Sign in required",
          description: asDraft ? "Please sign in to save a draft." : "Please sign in before submitting.",
        },
      });
      return;
    }
    if (!Number.isFinite(markingId) || markingId <= 0) {
      formProblems.show({
        notice: { title: "Invalid marking", description: "This cover must be linked to a marking record." },
      });
      return;
    }

    if (oversizedPictureProblem) {
      // Listed from `oversizedPictureProblem` itself, so the line leaves with the picture.
      formProblems.show();
      return;
    }
    if (!validateForm(asDraft)) return;

    try {
      // State helps route the draft to the correct Collection when available; the
      // API still accepts cover drafts without it (fallback collection + status=draft).
      // These lookups run inside the send lock and inside the try, so the buttons
      // are already busy while they wait and a failure here is reported below.
      let stateRoute = routingStateFromMarkingRecord(markingRecord);
      if (!stateRoute) {
        const rec = markingRecord ?? (await getMarkingById(markingId));
        if (rec) {
          if (!markingRecord) setMarkingRecord(rec);
          stateRoute = routingStateFromMarkingRecord(rec);
        }
      }
      if (!stateRoute) {
        stateRoute = await resolveMarkingRoutingState(markingId);
      }

      const form = new SubmissionFormData();
      form.append("submission_kind", "cover");
      if (asDraft) form.append("save_as_draft", "true");
      if (editSubmissionId != null) {
        form.append("edit_submission_id", String(editSubmissionId));
      }
      if (stateRoute) {
        form.append("state", stateRoute);
      }
      form.append("parent_marking_id", String(markingId));
      form.append("marking_id", String(markingId));
      // issues.md 167: when this cover is approved, repoint THIS existing image
      // to it instead of creating a second copy, and the marking's gallery
      // loses it for free. Never a delete -- perform_destroy drops the row and
      // leaves the file, with no reaper (issues.md 113).
      //
      // Trello T37: the gallery decides, not router state. A resumed draft has
      // no router state (the tile came back from the server), and a tile the
      // user removed must not be carried just because the page was opened
      // from the marking. A published cover's own images sit on the COVER
      // subject and draft previews carry negative ids, so neither can match.
      const carriedTile =
        mode === "create"
          ? gallery.find(
              (item) =>
                item.kind === "existing" &&
                item.img.subjectType === "MARKING" &&
                item.img.imageId > 0,
            )
          : undefined;
      if (carriedTile && carriedTile.kind === "existing") {
        form.append("source_marking_image_id", String(carriedTile.img.imageId));
      }
      if (type.trim()) form.append("type", type.trim().toUpperCase());
      if (coverDate.unknown) {
        form.append("cover_date_unknown", "true");
      } else {
        const rawYear = coverDate.year.trim();
        const rawMonth = coverDate.month.trim();
        const rawDay = coverDate.day.trim();
        if (rawYear) form.append("cover_date_year", rawYear);
        if (rawMonth) form.append("cover_date_month", rawMonth);
        if (rawDay) form.append("cover_date_day", rawDay);
        const parsedDate = validatePartialDate(coverDate);
        if (parsedDate.ok && parsedDate.value.legacyDate && parsedDate.value.legacyGranularity) {
          form.append("cover_date", parsedDate.value.legacyDate);
          form.append("cover_granularity", parsedDate.value.legacyGranularity);
        }
      }
      form.append("is_institutional", String(isInstitutional));
      form.append("is_backstamp", String(isBackstamp));
      if (canChangeSubmitterName) {
        form.append("display_submitter_name", String(displaySubmitterName));
      }
      if (noCoverImage) form.append("no_cover_image", "true");
      form.append("description", description.trim());
      const trimmedComment = contributorComment.trim();
      if (trimmedComment) {
        form.append("contributor_comment", trimmedComment);
        form.append("comment_for_editor", trimmedComment);
      }
      const citationDetails = selectedReferenceWorks.map((work) => ({
        reference_work_id: work.id,
        ...(referenceDetailsById[work.id]?.catalogNumber?.trim()
          ? { catalog_number: referenceDetailsById[work.id]?.catalogNumber?.trim() }
          : {}),
        page_number: referenceDetailsById[work.id]?.pageNumber?.trim() || undefined,
        url: referenceDetailsById[work.id]?.citationUrl?.trim() || undefined,
      }));
      appendSubmissionCitations(form, selectedReferenceWorks.map((work) => work.id), citationDetails);
      // Walk the combined gallery in display order: append each new-upload file
      // with its positional tracing tag, and emit an image_order token per image
      // (the existing image's key, or "__new__" for a new upload). The backend
      // rebuilds the saved metas list in this order so display_order at approval
      // matches the on-screen order (and index 0 becomes the catalog default).
      const tracingTags: string[] = [];
      const descriptions: string[] = [];
      const imageOrder: string[] = [];
      for (const item of gallery) {
        if (item.kind === "pending") {
          form.append("cover_image", item.upload.file, item.upload.file.name);
          tracingTags.push(item.upload.tracing ? "tracing" : "photograph");
          descriptions.push(item.upload.description.trim());
          imageOrder.push("__new__");
        } else {
          imageOrder.push(item.key);
        }
      }
      form.append("cover_image_tags", JSON.stringify(tracingTags));
      // Changed captions of images saved with this draft (T87), by image URL.
      const changedSavedCaptions: Record<string, string> = {};
      for (const item of gallery) {
        if (item.kind !== "existing" || !(item.key in savedCaptionEdits)) continue;
        const caption = savedCaptionEdits[item.key].trim();
        if (caption !== item.img.imageDescription.trim()) changedSavedCaptions[item.key] = caption;
      }
      if (editSubmissionId != null && Object.keys(changedSavedCaptions).length > 0) {
        form.append("existing_image_descriptions", JSON.stringify(changedSavedCaptions));
      }
      if (descriptions.some(Boolean)) {
        form.append("cover_image_descriptions", JSON.stringify(descriptions));
      }
      form.append("image_order", JSON.stringify(imageOrder));

      // Existing-image removals apply on approval in both flows: the fresh
      // published-cover edit (edit_cover_id) and the draft-resume merge
      // (edit_submission_id). Harmless no-op for a brand-new cover (empty list).
      if (removedExistingImageKeys.length > 0) {
        form.append("removed_existing_image_keys", JSON.stringify(removedExistingImageKeys));
      }

      if (mode === "edit" && coverRow?.coverDetails) {
        // Edit markers: the backend updates the existing Cover/CoverMarking in
        // place on approval (no duplicate) -- see backend/common/api/v2/views.py
        // _apply_fresh_edit_image_metas and submission_apply.py _apply_cover_edit.
        form.append("edit_cover_id", String(coverRow.coverDetails.id));
        form.append("edit_cover_marking_id", String(coverRow.id));
        // existing_image_tags: {url: "tracing"|"photograph"} over retained catalog
        // images (imageId > 0). Emit every kept image (not just tracings) so
        // unchecking Tracing flips the value back to photograph; the backend
        // tail-matches each URL against Image.storage_filename.
        const existingTagMap: Record<string, string> = {};
        for (const item of gallery) {
          if (item.kind === "existing" && item.img.imageId > 0) {
            existingTagMap[normalizeImageUrl(item.img.imageUrl)] =
              item.img.isTracing ? "tracing" : "photograph";
          }
        }
        if (Object.keys(existingTagMap).length > 0) {
          form.append("existing_image_tags", JSON.stringify(existingTagMap));
        }
      }

      // The Cover always goes as form data; it is big enough to report
      // progress only when a new picture file is in it.
      const carriesPictures = gallery.some((item) => item.kind === "pending");
      const writeResult = await (carriesPictures
        ? createSubmission(form, { onUploadProgress: setUploadPercent })
        : createSubmission(form)
      ).finally(() => setUploadPercent(null));
      // Saved on the server: each navigation below must not ask about unsaved
      // input. Leaving is allowed right before navigating (not here), so the
      // catch below can protect the input again if a later step throws.
      const leaveTo = (to: To, options?: NavigateOptions) => {
        unsavedGuard.allowLeaving();
        navigate(to, options);
      };

      if (approve && !asDraft) {
        const submittedId = writeResult.submissionId ?? editSubmissionId;
        const outcome = submittedId != null
          ? await approveSubmittedEntry(submittedId)
          : { status: "not_approved" as const, error: "The server did not return a submission id." };
        if (outcome.status === "approved") {
          toast({
            title: "Submitted and approved",
            description: "The cover is approved and published to the site.",
          });
          // Same cover path the review screen's "View cover" toast uses.
          const coverId = outcome.result.coverId;
          leaveTo(coverId != null ? `/record/${markingId}/cover/${coverId}` : returnPath());
        } else {
          // The submission exists and is pending; send the editor where a
          // plain submit would, with the reason approval failed.
          toast(
            outcome.uncertain
              ? { ...APPROVAL_UNCERTAIN_NOTICE, variant: "destructive" }
              : {
                  title: "Submitted, but not approved",
                  description: `It is waiting in the review queue. ${outcome.error}`,
                  variant: "destructive",
                },
          );
          leaveTo("/dashboard", { state: { tab: "submissions" } });
        }
      } else if (asDraft) {
        toast({
          title: editSubmissionId != null ? "Cover draft updated" : "Cover draft saved",
          description: "Your draft is saved and available in your Dashboard under My Submissions.",
        });
        // Return to wherever the editor opened this form from (dashboard, record,
        // or submission detail); returnPath honors location.state.from and
        // falls back to the parent marking record.
        leaveTo(returnPath());
      } else if (isStateEditor) {
        // The Sent page (card C6) is for contributors; editors and admins keep
        // the toast and the trip to their submissions they had before it.
        toast({
          title: mode === "edit" ? "Cover edit submitted for review" : "Cover submitted",
          description:
            mode === "edit"
              ? "Your changes have been submitted for approval. The published cover updates after an editor approves them."
              : "Your cover has been submitted for approval. It will appear on this marking after an editor approves it.",
        });
        leaveTo("/dashboard", { state: { tab: "submissions" } });
      } else {
        // The published cover an edit changes (a fresh edit or a resumed edit draft).
        const editedCoverId = mode === "edit" ? routeCoverId : resumedEditCoverId;
        // Card C6: the "Sent" confirmation replaces this form's history entry,
        // so Back leads to where the person came from.
        const markingPlace = [markingRecord?.town, markingRecord?.state].filter(Boolean).join(", ");
        const sent: SubmissionSentSummary = {
          subject: "cover",
          change:
            mode === "edit" || resumedEditCoverId != null
              ? "edit"
              : reviewStatus === "needs_revision" || reviewStatus === "rejected"
                ? "resubmit"
                : "new",
          what: markingPlace ? `for the ${markingPlace} marking` : "",
          regionName: markingRecord?.state ?? "",
          // An edit keeps the published cover's pictures; count only what it adds.
          pictureCount: mode === "edit" ? gallery.filter((item) => item.kind === "pending").length : gallery.length,
          withCover: false,
          submissionId: writeResult.submissionId ?? editSubmissionId,
          ...(editedCoverId != null
            ? { nextHref: `/record/${markingId}/cover/${editedCoverId}`, nextLabel: "Back to this Cover" }
            : { nextHref: `/record/${markingId}/cover/new`, nextLabel: "Submit another Cover" }),
        };
        leaveTo(location.pathname, { replace: true, state: { [SENT_STATE_KEY]: sent } });
      }
    } catch (err) {
      // Nothing navigated: protect the input again.
      unsavedGuard.blockLeaving();
      if (isUncertainWrite(err)) {
        formProblems.show({ notice: SEND_UNCERTAIN_NOTICE });
        return;
      }
      // What the server said about a field goes beside that field and into the
      // list; anything else is one sentence at the top.
      const { mapped, unknown } = sortServerFieldErrors(err, COVER_SERVER_FIELDS);
      const hasFieldErrors = Object.keys(mapped).length > 0;
      if (hasFieldErrors) setFieldErrors((prev) => ({ ...prev, ...mapped }));
      formProblems.show(
        hasFieldErrors && unknown.length === 0
          ? undefined
          : {
              notice: {
                title: asDraft ? "Could not save draft" : "Could not submit cover",
                description:
                  unknown.length > 0 ? unknown.join(" ") : err instanceof Error ? err.message : requestMessage(),
              },
            },
      );
    }
  };

  // Route the form's submit button. Both new covers and edits go through the
  // editor review queue (submitCoverSubmission); nothing writes to the catalog
  // directly -- approval applies the change (and updates edits in place).
  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitCoverSubmission(false);
  };

  if (loading || !draftLoadDone) {
    return (
      <div className="min-h-screen flex flex-col">
        <Navigation />
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="flex-1 flex items-center justify-center focus:outline-none">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </main>
        <Footer />
      </div>
    );
  }

  if (loadError || draftLoadError) {
    return (
      <div className="min-h-screen flex flex-col">
        <Navigation />
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="flex-1 bg-background focus:outline-none">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
            <Card className="border-destructive/50">
              <CardContent className="pt-6 space-y-4">
                <p className="text-destructive">{loadError || draftLoadError}</p>
                {/* A draft waits for the Reference Works list; a failed load can be tried again here. */}
                {!loadError && referenceWorksError && (
                  <Button aria-disabled={referenceWorksLoading} onClick={retryReferenceWorks}>
                    {referenceWorksLoading ? "Loading..." : "Retry"}
                  </Button>
                )}
                <Button variant="outline" onClick={handleBack}>
                  Go back
                </Button>
              </CardContent>
            </Card>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  // The page title names the task. The card under it says which Marking the
  // Cover belongs to, so the two headings do not repeat each other.
  const pageTitle =
    mode === "create"
      ? editSubmissionId != null
        ? reviewStatus === "needs_revision"
          ? "Revise cover submission"
          : "Continue cover draft"
        : "Submit new cover"
      : "Edit cover";
  const markingName = [markingRecord?.town, markingRecord?.state].filter(Boolean).join(", ");

  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />
      {unsavedGuard.dialog}
      <AlertDialog open={confirmRemoveImagesOpen} onOpenChange={setConfirmRemoveImagesOpen}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            const previous = focusBeforeRemoveImagesRef.current;
            if (previous?.isConnected) {
              event.preventDefault();
              previous.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {removeImagesAsk.total === 1
                ? "Remove the picture from this form?"
                : `Remove the ${removeImagesAsk.total} pictures from this form?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              "No image is available to upload" means this Cover is sent without a picture, so
              {removeImagesAsk.total === 1 ? " the picture on this form is" : " the pictures on this form are"} taken off.
              {removeImagesAsk.publishedNote}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{removeImagesAsk.total === 1 ? "Keep the picture" : "Keep the pictures"}</AlertDialogCancel>
            <AlertDialogAction onClick={() => applyNoCoverImage(true)}>
              {removeImagesAsk.total === 1 ? "Remove the picture" : "Remove the pictures"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <main
        id={MAIN_CONTENT_ID}
        tabIndex={-1}
        className="flex-1 bg-background focus:outline-none"
        {...unsavedGuard.interactionProps}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <div className="mb-6 flex flex-wrap items-center gap-3">
            <Button variant="ghost" onClick={handleBack} className="-ml-4">
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back
            </Button>
          </div>

          <div className="mb-8">
            <h1 className="font-heading text-3xl md:text-4xl font-bold text-foreground mb-2">
              {pageTitle}
            </h1>
            <p className="text-muted-foreground">
              Submit new cover entries or corrections. All fields match what reviewers see on Submission Detail page.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <div className="min-w-0 lg:col-span-2 space-y-6">
              <Card className="shadow-archival-lg">
                <CardHeader className="p-4 sm:p-6">
                  {/* h2, not CardTitle (an h3): the level under the page's h1. */}
                  <h2 className="font-heading text-xl font-semibold leading-snug">
                    {markingName ? `Cover for the ${markingName} marking` : "Cover details"}
                  </h2>
                </CardHeader>
                <CardContent className="space-y-6 p-4 pt-0 sm:p-6 sm:pt-0">
                  <CoverReviewBanner status={reviewStatus} notes={reviewNotes} />
                  {copySourceCoverId != null && (
                    copySourceError ? (
                      <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
                        {copySourceError}
                      </div>
                    ) : (
                      <div className="rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
                        {copySource
                          ? `Started from Cover ${copySource.coverDetails?.code || copySourceCoverId}. Change what differs; images, the date and the catalog code are not copied.`
                          : "Loading the Cover to start from..."}
                      </div>
                    )
                  )}

                  <form onSubmit={handleFormSubmit} onKeyDownCapture={keepEnterFromSubmitting} className="space-y-6" noValidate>
                    <FormErrorSummary
                      shown={formProblems.shown}
                      focusKey={formProblems.focusKey}
                      notice={formProblems.notice}
                      problems={summaryProblems}
                      onGoTo={(targetId) => scrollAndFocusElement(document.getElementById(targetId))}
                      onDismiss={formProblems.clear}
                    />
                    <p id="cover-required-fields-note" className="text-sm text-muted-foreground">
                      Fields marked <span className="text-destructive" aria-hidden="true">*</span>
                      <span className="sr-only">with a star</span> are required: Type, Date (or tick &ldquo;Date
                      unknown&rdquo;), and a picture (or tick &ldquo;No image is available to upload&rdquo;).
                    </p>
                    <div className="space-y-2">
                      <div className="flex items-center gap-1">
                        <Label htmlFor="cover-type">
                          Type <span className="text-destructive" aria-hidden="true">*</span>
                        </Label>
                        <FieldHelp label="Type">{COVER_TYPE_HELP}</FieldHelp>
                      </div>
                      <Select
                        value={type || undefined}
                        onValueChange={(v) => {
                          setType(v);
                          setFieldErrors((prev) => ({ ...prev, type: undefined }));
                        }}
                      >
                        <SelectTrigger
                          id="cover-type"
                          aria-required="true"
                          className={cn(fieldErrors.type && "border-destructive")}
                          {...fieldErrorProps("cover-type", fieldErrors.type)}
                        >
                          <SelectValue placeholder="Select cover type..." />
                        </SelectTrigger>
                        <SelectContent>
                          {COVER_TYPE_OPTIONS.map((opt) => (
                            <SelectItem key={opt.value} value={opt.value}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FieldError fieldId="cover-type" message={fieldErrors.type} />
                    </div>

                    <div className="space-y-3" id="cover-date">
                      <div className="flex items-center gap-1">
                        <Label id="cover-date-label">
                          Date <span className="text-destructive" aria-hidden="true">*</span>
                          <span className="sr-only"> (required)</span>
                        </Label>
                        <FieldHelp label="Date">{COVER_DATE_HELP}</FieldHelp>
                      </div>
                      <PartialDateFields
                        idPrefix="cover-date"
                        labelledBy="cover-date-label"
                        value={coverDate}
                        onChange={(next) => {
                          setCoverDate(next);
                          setFieldErrors((prev) => ({ ...prev, date: undefined }));
                        }}
                        disabled={submitting}
                        error={fieldErrors.date}
                        showUnknown
                      />
                    </div>

                    <SimilarEntriesPanel
                      noun="Covers"
                      rows={findSimilarCovers(
                        siblingCovers,
                        { type, coverDate },
                        markingId,
                        mode === "edit" ? routeCoverId : resumedEditCoverId,
                      )}
                      showThumbnails={false}
                    />

                    <div className="space-y-2" id="cover-images-zone">
                      <Label id="cover-images-label">
                        Cover images <span className="text-destructive" aria-hidden="true">*</span>
                        <span className="sr-only"> (required)</span>
                      </Label>
                      <input
                        ref={inputRef}
                        type="file"
                        accept={ALLOWED_IMAGE_TYPES.join(",")}
                        multiple
                        className="hidden"
                        onChange={(e) => mergePickedFiles(e.target.files)}
                      />
                      {/* The box only takes dropped files. It used to open the
                          file picker on any click or key press inside it, with
                          no button to say so; the picker now opens from the real
                          button (WCAG 4.1.2, 2.1.1). */}
                      <div
                        onDragEnter={(e) => {
                          e.preventDefault();
                          setDropActive(true);
                        }}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setDropActive(true);
                        }}
                        onDragLeave={(e) => {
                          e.preventDefault();
                          setDropActive(false);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          setDropActive(false);
                          mergePickedFiles(e.dataTransfer.files);
                        }}
                        className={cn(
                          "rounded-lg border-2 border-dashed border-border bg-muted/20 px-3 py-6 sm:px-4 transition-colors",
                          dropActive && "border-primary bg-muted/40",
                          fieldErrors.images && "border-destructive",
                        )}
                      >
                        <div className="flex flex-col items-center gap-2 text-center">
                          <Upload className="h-10 w-10 text-muted-foreground" aria-hidden />
                          <Button
                            id="cover-images-button"
                            type="button"
                            variant="outline"
                            className="min-h-11"
                            disabled={submitting}
                            aria-invalid={fieldErrors.images ? true : undefined}
                            aria-describedby={[
                              "cover-images-label",
                              "cover-images-hint",
                              fieldErrors.images && fieldErrorId("cover-images"),
                            ].filter(Boolean).join(" ")}
                            onClick={() => inputRef.current?.click()}
                          >
                            {gallery.length > 0 ? "Add more pictures" : "Choose pictures"}
                          </Button>
                          <p id="cover-images-hint" className="text-sm text-muted-foreground">{PICTURE_PICKER_HINT}</p>
                        </div>

                        {imagesLoading ? (
                          <div className="flex items-center gap-2 text-sm text-muted-foreground mt-4 justify-center">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Loading images...
                          </div>
                        ) : (
                          gallery.length > 0 && (
                            <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-6">
                              {gallery.map((item, idx) => {
                                const isDefault = idx === 0;
                                const url =
                                  item.kind === "existing"
                                    ? normalizeImageUrl(item.img.imageUrl)
                                    : item.upload.previewUrl;
                                const tracing =
                                  item.kind === "existing"
                                    ? item.img.isTracing === true
                                    : item.upload.tracing;
                                return (
                                  <div key={item.key} className="flex flex-col items-center gap-2 rounded border border-border p-3">
                                    <div className="relative h-36 w-36 rounded overflow-hidden bg-muted shrink-0 flex items-center justify-center border border-border">
                                      {url ? (
                                        <img src={url} alt="" className="max-h-full max-w-full object-contain" />
                                      ) : (
                                        <span className="text-xs text-muted-foreground text-center px-2">No preview</span>
                                      )}
                                      {isDefault && (
                                        <span className="absolute top-1 left-1 rounded bg-primary px-1.5 py-0.5 text-xs font-semibold uppercase text-primary-foreground">
                                          Main picture
                                        </span>
                                      )}
                                    </div>
                                    <OpenFullSizeLink href={url} />
                                    {item.kind === "existing" &&
                                      item.img.subjectType === "MARKING" &&
                                      item.img.imageId > 0 && (
                                        <span className="text-xs text-muted-foreground text-center">
                                          {CARRIED_OVER_LABEL}
                                        </span>
                                      )}
                                    <PictureTileActions
                                      position={idx + 1}
                                      isFirst={idx === 0}
                                      isLast={idx === gallery.length - 1}
                                      isMain={isDefault}
                                      disabled={submitting}
                                      onMove={(offset) => moveGalleryBy(idx, offset)}
                                      onSetMain={() => setGalleryDefault(idx)}
                                      onTurn={item.kind === "pending" ? () => setRotateTargetKey(item.key) : undefined}
                                      onRemove={() => removeGalleryAt(idx)}
                                    />
                                    <label className="flex items-center gap-2 text-sm">
                                      <Checkbox
                                        checked={tracing}
                                        onCheckedChange={(v) => setGalleryTracingAt(idx, v === true)}
                                        disabled={submitting}
                                      />
                                      Tracing
                                    </label>
                                    {item.kind === "pending" ? (
                                      <ImageCaptionInput
                                        id={`cover-caption-${idx}`}
                                        value={item.upload.description}
                                        onChange={(value) => setPendingDescription(item.key, value)}
                                      />
                                    ) : isDraftSubmissionImage(item.img.imageId) ? (
                                      <ImageCaptionInput
                                        id={`cover-caption-${idx}`}
                                        value={savedCaptionEdits[item.key] ?? item.img.imageDescription}
                                        onChange={(value) =>
                                          setSavedCaptionEdits((prev) => ({ ...prev, [item.key]: value }))
                                        }
                                      />
                                    ) : (
                                      item.img.imageDescription && (
                                        <p className="w-full text-xs break-words">{item.img.imageDescription}</p>
                                      )
                                    )}
                                    {item.kind === "pending" && (
                                      <p className="text-xs text-muted-foreground truncate max-w-[200px]">{item.upload.file.name}</p>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )
                        )}
                      </div>
                      {gallery.length > 0 && (
                        <p className="text-sm text-muted-foreground">
                          The first picture is the main picture, shown in Catalog Search. Use Move left, Move
                          right or Use as main picture to change the order; check Tracing on hand-traced or
                          computer-traced diagrams.
                        </p>
                      )}
                      <div className="flex items-center gap-1">
                        <label className="flex items-center gap-2 text-sm">
                          <Checkbox
                            checked={noCoverImage}
                            onCheckedChange={(v) => setNoCoverImageChecked(v === true)}
                            disabled={submitting}
                            aria-describedby={fieldErrorProps("cover-images", fieldErrors.images)["aria-describedby"]}
                          />
                          No image is available to upload
                        </label>
                        <FieldHelp label="No image available">{NO_COVER_IMAGE_HELP}</FieldHelp>
                      </div>
                      <FieldError fieldId="cover-images" message={fieldErrors.images} />
                      {refusedImages && (
                        <p key={refusedImages.pick} role="alert" className="text-sm text-destructive">
                          {refusedImages.message}
                        </p>
                      )}
                      <WrongImageKindWarning
                        expected="COVER"
                        count={markingLikeImageCount}
                      />
                      <LowResolutionImageWarning count={lowResolutionImageCount} />
                    </div>

                    <div className="space-y-3 pt-1">
                      <div className="flex items-center gap-1">
                        <label className="flex items-center gap-2 text-sm">
                          <Checkbox
                            checked={isInstitutional}
                            onCheckedChange={(v) => setIsInstitutional(v === true)}
                            disabled={submitting}
                          />
                          Institutionally Owned
                        </label>
                        <FieldHelp label="Institutionally Owned">{INSTITUTIONAL_HELP}</FieldHelp>
                      </div>
                      <div className="flex items-center gap-1">
                        <label className="flex items-center gap-2 text-sm">
                          <Checkbox checked={isBackstamp} onCheckedChange={(v) => setIsBackstamp(v === true)} disabled={submitting} />
                          Backstamp
                        </label>
                        <FieldHelp label="Backstamp">{BACKSTAMP_HELP}</FieldHelp>
                      </div>
                      {canChangeSubmitterName ? <label className="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={displaySubmitterName}
                          onCheckedChange={(v) => setDisplaySubmitterName(v === true)}
                          disabled={submitting}
                        />
                        Would you like your name to display as the submitter?
                      </label> : <p className="text-sm text-muted-foreground">
                        The original Contributor's public-name preference will stay unchanged.
                      </p>}
                    </div>

                    <div className="space-y-2">
                      <div className="flex items-center gap-1">
                        <Label htmlFor="cover-description">Description</Label>
                        <FieldHelp label="Description">{COVER_DESCRIPTION_HELP}</FieldHelp>
                      </div>
                      <Textarea
                        id="cover-description"
                        rows={3}
                        placeholder="Optional description / notes about this cover (shown on the cover's detail page)."
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        disabled={submitting}
                      />
                    </div>

                    <div className="space-y-3" id="cover-reference-works">
                      <div className="space-y-2">
                        <div className="flex items-center gap-1">
                          <Label>Reference Works</Label>
                          <FieldHelp label="Reference Works">{REFERENCE_WORKS_HELP}</FieldHelp>
                        </div>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              ref={referenceWorksTriggerRef}
                              type="button"
                              variant="outline"
                              className="h-auto min-h-10 w-full justify-between whitespace-normal text-left"
                              disabled={referenceWorksLoading}
                              {...fieldErrorProps("cover-reference-works", fieldErrors.referenceWorks)}
                            >
                              <span>
                                {referenceWorksLoading
                                  ? "Loading reference works..."
                                  : selectedReferenceWorks.length > 0
                                    ? `${selectedReferenceWorks.length} selected`
                                    : "Select reference works"}
                              </span>
                              <ChevronDown className="h-4 w-4 opacity-60" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            className="w-[var(--radix-dropdown-menu-trigger-width)] max-h-72 overflow-y-auto"
                            align="start"
                          >
                            {referenceWorksError ? (
                              <div className="px-2 py-1.5 text-sm text-destructive">{referenceWorksError}</div>
                            ) : referenceWorks.length === 0 ? (
                              <div className="px-2 py-1.5 text-sm text-muted-foreground">No reference works found.</div>
                            ) : (
                              referenceWorks.map((work) => {
                                const checked = selectedReferenceWorks.some((w) => w.id === work.id);
                                return (
                                  <DropdownMenuCheckboxItem
                                    key={work.id}
                                    checked={checked}
                                    onCheckedChange={(next) => {
                                      if (next) {
                                        setSelectedReferenceWorks((prev) =>
                                          prev.some((w) => w.id === work.id) ? prev : [...prev, work],
                                        );
                                        setReferenceDetailsById((prev) => ({
                                          ...prev,
                                          [work.id]: prev[work.id] ?? { pageNumber: "", citationUrl: "" },
                                        }));
                                      } else {
                                        setSelectedReferenceWorks((prev) => prev.filter((w) => w.id !== work.id));
                                        setReferenceDetailsById((prev) => {
                                          const u = { ...prev };
                                          delete u[work.id];
                                          return u;
                                        });
                                        setReferenceDetailErrorsById((prev) => {
                                          const u = { ...prev };
                                          delete u[work.id];
                                          return u;
                                        });
                                      }
                                      setFieldErrors((prev) => ({ ...prev, referenceWorks: undefined }));
                                    }}
                                  >
                                    {formatReferenceWorkLabel(work, `Reference #${work.id}`)}
                                  </DropdownMenuCheckboxItem>
                                );
                              })
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                        {referenceWorksError && (
                          <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-destructive">
                            {citedWorkMissing ? (
                              <p>{referenceWorksError}</p>
                            ) : (
                              <>
                                <p>
                                  {referenceWorksError}{" "}
                                  {(startsFromCitations && !citationsLoaded) || selectedReferenceWorks.length > 0
                                    ? "This Cover cannot be saved until its Reference Works have loaded."
                                    : "You can still save a Cover that cites no Reference Work."}
                                </p>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  aria-disabled={referenceWorksLoading}
                                  onClick={retryReferenceWorks}
                                >
                                  {referenceWorksLoading ? "Loading..." : "Retry"}
                                </Button>
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      {selectedReferenceWorks.length > 0 && (
                        <div className="space-y-2">
                          {selectedReferenceWorks.map((work) => (
                            <div key={work.id} className="rounded-md border border-border px-3 py-2 space-y-3">
                              <p className="text-sm font-medium truncate">{formatReferenceWorkLabel(work, "Untitled")}</p>
                              <p className="text-xs text-muted-foreground truncate">{compactReferenceWorkLine(work)}</p>
                              <div className="grid gap-3 sm:grid-cols-3">
                                <div className="space-y-1">
                                  <Label
                                    htmlFor={`cover-reference-catalog-number-${work.id}`}
                                    className="text-xs text-muted-foreground"
                                  >
                                    Catalog number
                                  </Label>
                                  <Input
                                    id={`cover-reference-catalog-number-${work.id}`}
                                    placeholder="e.g. AB35, RU 1"
                                    value={referenceDetailsById[work.id]?.catalogNumber ?? ""}
                                    className={referenceDetailErrorsById[work.id]?.catalogNumber ? "border-destructive" : ""}
                                    {...fieldErrorProps(`cover-reference-catalog-number-${work.id}`, referenceDetailErrorsById[work.id]?.catalogNumber)}
                                    onChange={(e) => {
                                      const v = e.target.value;
                                      setReferenceDetailsById((prev) => ({
                                        ...prev,
                                        [work.id]: {
                                          catalogNumber: v,
                                          pageNumber: prev[work.id]?.pageNumber ?? "",
                                          citationUrl: prev[work.id]?.citationUrl ?? "",
                                        },
                                      }));
                                      setReferenceDetailErrorsById((prev) => ({
                                        ...prev,
                                        [work.id]: { ...prev[work.id], catalogNumber: undefined },
                                      }));
                                    }}
                                  />
                                  <FieldError
                                    fieldId={`cover-reference-catalog-number-${work.id}`}
                                    message={referenceDetailErrorsById[work.id]?.catalogNumber}
                                  />
                                </div>
                                <div className="space-y-1">
                                  <Label
                                    htmlFor={`cover-reference-page-${work.id}`}
                                    className="text-xs text-muted-foreground"
                                  >
                                    Page number
                                  </Label>
                                  <Input
                                    id={`cover-reference-page-${work.id}`}
                                    value={referenceDetailsById[work.id]?.pageNumber ?? ""}
                                    className={referenceDetailErrorsById[work.id]?.pageNumber ? "border-destructive" : ""}
                                    {...fieldErrorProps(`cover-reference-page-${work.id}`, referenceDetailErrorsById[work.id]?.pageNumber)}
                                    onChange={(e) => {
                                      const v = e.target.value;
                                      setReferenceDetailsById((prev) => ({
                                        ...prev,
                                        [work.id]: {
                                          catalogNumber: prev[work.id]?.catalogNumber ?? "",
                                          pageNumber: v,
                                          citationUrl: prev[work.id]?.citationUrl ?? "",
                                        },
                                      }));
                                      setReferenceDetailErrorsById((prev) => ({
                                        ...prev,
                                        [work.id]: { ...prev[work.id], pageNumber: undefined },
                                      }));
                                    }}
                                  />
                                  <FieldError
                                    fieldId={`cover-reference-page-${work.id}`}
                                    message={referenceDetailErrorsById[work.id]?.pageNumber}
                                  />
                                </div>
                                <div className="space-y-1">
                                  <Label
                                    htmlFor={`cover-reference-url-${work.id}`}
                                    className="text-xs text-muted-foreground"
                                  >
                                    Citation URL
                                  </Label>
                                  <Input
                                    id={`cover-reference-url-${work.id}`}
                                    value={referenceDetailsById[work.id]?.citationUrl ?? ""}
                                    className={referenceDetailErrorsById[work.id]?.citationUrl ? "border-destructive" : ""}
                                    {...fieldErrorProps(`cover-reference-url-${work.id}`, referenceDetailErrorsById[work.id]?.citationUrl)}
                                    onChange={(e) => {
                                      const v = e.target.value;
                                      setReferenceDetailsById((prev) => ({
                                        ...prev,
                                        [work.id]: {
                                          catalogNumber: prev[work.id]?.catalogNumber ?? "",
                                          pageNumber: prev[work.id]?.pageNumber ?? "",
                                          citationUrl: v,
                                        },
                                      }));
                                      setReferenceDetailErrorsById((prev) => ({
                                        ...prev,
                                        [work.id]: { ...prev[work.id], citationUrl: undefined },
                                      }));
                                    }}
                                  />
                                  <FieldError
                                    fieldId={`cover-reference-url-${work.id}`}
                                    message={referenceDetailErrorsById[work.id]?.citationUrl}
                                  />
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                      <FieldError fieldId="cover-reference-works" message={fieldErrors.referenceWorks} />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="contributor-comment">Comment for editor</Label>
                      <Textarea
                        id="contributor-comment"
                        rows={3}
                        placeholder="Optional notes for reviewers."
                        value={contributorComment}
                        onChange={(e) => setContributorComment(e.target.value)}
                        disabled={submitting}
                        {...fieldErrorProps("contributor-comment", fieldErrors.contributorComment)}
                      />
                      <FieldError fieldId="contributor-comment" message={fieldErrors.contributorComment} />
                    </div>

                    <UploadProgress percent={uploadPercent} />
                    <div className="flex flex-col sm:flex-row gap-3 pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full sm:flex-1"
                        {...workingButtonProps(busyWith === "draft", submitting)}
                        onClick={() => void submitCoverSubmission(true)}
                      >
                        {busyWith === "draft" ? SEND_BUSY_LABEL.draft : "Save as Draft"}
                      </Button>
                      <Button
                        type="submit"
                        className={
                          showSubmitAndApprove
                            ? "w-full sm:flex-1 bg-yellow-500 text-black hover:bg-yellow-600"
                            : mode === "edit"
                              ? "w-full sm:flex-1 bg-green-800 text-white hover:bg-green-900"
                              : "w-full sm:flex-1"
                        }
                        {...workingButtonProps(busyWith === "submit", submitting)}
                      >
                        {busyWith === "submit"
                          ? SEND_BUSY_LABEL.submit
                          : showSubmitAndApprove
                            ? SUBMISSION_LABELS.action.submitForReview
                            : mode === "create" ? "Submit Cover" : "Submit changes for review"}
                      </Button>
                      {showSubmitAndApprove && (
                        <Button
                          type="button"
                          className="w-full sm:flex-1 bg-green-800 text-white hover:bg-green-900"
                          {...workingButtonProps(busyWith === "approve", submitting)}
                          onClick={() => void submitCoverSubmission(false, true)}
                        >
                          {busyWith === "approve" ? SEND_BUSY_LABEL.approve : SUBMISSION_LABELS.action.submitAndApprove}
                        </Button>
                      )}
                      {mode === "edit" && (
                        <Button
                          type="button"
                          className="w-full sm:flex-1 bg-primary text-primary-foreground hover:bg-primary/90"
                          disabled={submitting}
                          onClick={handleCancelEditing}
                        >
                          Cancel Editing
                        </Button>
                      )}
                    </div>
                    {/* Said once when a send starts; the pressed button keeps focus. */}
                    <span aria-live="polite" className="sr-only">
                      {busyWith ? SEND_BUSY_LABEL[busyWith] : ""}
                    </span>
                  </form>
                </CardContent>
              </Card>
            </div>

            <div className="min-w-0 space-y-6">
              <Card className="shadow-archival-md">
                <CardHeader>
                  <h2 className="font-heading text-lg font-semibold leading-snug">Submission Guidelines</h2>
                </CardHeader>
                <CardContent className="space-y-3 text-sm text-muted-foreground">
                  {COVER_SUBMISSION_GUIDELINES.map((g) => (
                    <p key={g.label} className="leading-relaxed">
                      <strong className="text-foreground">{g.label}:</strong> {g.body}
                    </p>
                  ))}
                </CardContent>
              </Card>
            </div>
          </div>
        </div>
      </main>
      <LocalRotateImageDialog
        open={rotateTarget != null}
        onOpenChange={(open) => {
          if (!open) setRotateTargetKey(null);
        }}
        file={rotateTarget?.upload.file ?? null}
        description="Turn the image until the cover reads upright. The turned image replaces this upload."
        onRotated={(file) => {
          if (rotateTarget) replacePendingUpload(rotateTarget.key, file);
        }}
      />
      <Footer />
    </div>
  );
}
