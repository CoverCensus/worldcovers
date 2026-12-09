import { SubmissionFormData, type SubmittedData, type SubmissionRequest, type PendingCoverSubmission } from "@/lib/submission";
import { Navigation } from "@/components/Navigation";
import {
  appendSubmissionCitations, referenceDetailsForForm, parseCitationDetail,
  type ReferenceDetailInput, type ReferenceDetailPayload,
} from "@/lib/submissionCitations";
import { Footer } from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ImageCaptionInput } from "@/components/ImageCaptionInput";
import { FieldHelp } from "@/components/FieldHelp";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Upload, Loader2, ChevronDown, ArrowLeft, Trash2, Crop } from "lucide-react";
import { OpenFullSizeLink } from "@/components/OpenFullSizeLink";
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import type { FormEvent, MouseEvent } from "react";
import { FieldError } from "@/components/FieldError";
import { fieldErrorId, fieldErrorProps } from "@/lib/fieldErrorProps";
import { FormErrorSummary } from "@/components/FormErrorSummary";
import { useFormProblems, type FormProblem } from "@/hooks/useFormProblems";
import { sortServerFieldErrors } from "@/lib/serverFieldErrors";
import { focusTargetWithin } from "@/lib/focusTarget";
import { workingButtonProps } from "@/lib/workingButton";
import { SEND_BUSY_LABEL, sendActionFor, type SendAction } from "@/lib/sendAction";
import { applyTownEdit, townDroppedMessage } from "@/lib/townInput";
import { Link, useNavigate, useLocation, useSearchParams, useParams, type NavigateOptions, type To } from "react-router-dom";
import { getColors, type ColorOption } from "@/services/colors";
import { getShapes, type ShapeOption } from "@/services/shapes";
import { getPostOffices, type PostOfficeOption } from "@/services/postOffices";
import { getCountyRegions, getRegions, type CountyOption, type StateOption } from "@/services/regions";
import { useSiteInfo } from "@/hooks/useSiteInfo";
import { hasSubregionCounty, pluralizeLabel, resolveSiteBrand } from "@/services/site";
import { getMarkingByIdRaw, mapApiMarkingToRecord, normalizeImageUrl, resolveMarkingRoutingState, routingStateFromMarkingRecord, type MarkingRecord, type AssociatedDateSeen } from "@/services/markings";
import { DatesSeenCard } from "@/components/DatesSeenCard";
import { PendingCoverSection } from "@/components/PendingCoverSection";
import {
  EMPTY_PENDING_COVER,
  type PendingCoverErrors,
  type PendingCoverFields,
  type PendingCoverSavedImage,
} from "@/lib/pendingCover";
import { DRAFT_COVER_FROM_EDIT, PENDING_COVER_SECTION } from "@/labels/guidelines";
import {
  partialDateInputFromDateSeen,
  markingBoundaryDateInputFromSubmission as markingBoundaryDateFromPayload,
  partialDateInputFromSubmittedData,
  validatePartialDate,
  type PartialDateInput,
  type PartialDateValue,
} from "@/lib/partialDate";
import { getLetterings, type LetteringOption } from "@/services/letterings";
import { getDateFormats, type DateFormatOption } from "@/constants/markingEnums";
import { formatReferenceWorkLabel, getReferenceWorks, type ReferenceWorkRecord } from "@/services/referenceWorks";
import { compactReferenceWorkLine } from "@/lib/referenceWorkDisplay";
import {
  getSubmission,
  listSubmissions,
  createSubmission,
  deleteOwnSubmission,
  getDirectCatalogCodeSuggestion,
  approveSubmittedEntry,
} from "@/services/submissions";
import { ENTRY_LABELS } from "@/labels/entry";
import { SUBMISSION_LABELS } from "@/labels/submission";
import { ToastAction } from "@/components/ui/toast";
import {
  MARKING_SUBMISSION_GUIDELINES,
  INSCRIPTION_TEXT_HELP,
  DATE_FORMAT_HELP,
  LETTERING_HELP,
  IMPRESSION_HELP,
  IRREGULAR_HELP,
  MARKING_TYPE_HELP,
  MANUSCRIPT_HELP,
  STATE_HELP,
  COUNTY_HELP,
  TOWN_HELP,
  INSCRIPTION_DEFINITION_HELP,
  SHAPE_HELP,
  COLOR_HELP,
  DESCRIPTION_HELP,
  rateValueHelp,
  CATALOG_CODE_HELP,
  DIMENSIONS_HELP,
  REFERENCE_WORKS_HELP,
} from "@/labels/guidelines";
import { WrongImageKindWarning } from "@/components/WrongImageKindWarning";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { LocalCropImageDialog } from "@/components/LocalCropImageDialog";
import { LocalRotateImageDialog } from "@/components/LocalRotateImageDialog";
import { LowResolutionImageWarning } from "@/components/LowResolutionImageWarning";
import { looksLikeWrongKind, measureImageFile } from "@/lib/imageShape";
import {
  formatRateNumber,
  rateValueLabel,
  rateValueValidationError,
} from "@/lib/rateDisplay";
import { PartialDateFields } from "@/components/PartialDateFields";
import { isBelowPreferredImageDpi, measureImageDpi } from "@/lib/imageResolution";
import { useToast } from "@/hooks/use-toast";
import { dashboardHref, dashboardHrefForTab } from "@/lib/dashboardParams";
import { catalogHref } from "@/lib/catalogParams";
import { withReturnTo } from "@/lib/returnTo";
import { useAuth } from "@/hooks/useAuth";
import {
  MM_DECIMAL_MARK_MESSAGE,
  sanitizeMmInput,
  validateMmPair,
  submittedDataToWidthHeightStrings,
} from "@/lib/dimensionsMm";
import { isTrueCircleShapeName, shapeCodeFromName } from "@/lib/shapeDisplay";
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
import { useUnsavedChangesGuard } from "@/hooks/useUnsavedChangesGuard";
import { useInFlight } from "@/hooks/useInFlight";
import { useConfirmDialog } from "@/hooks/useConfirmDialog";
import { UploadProgress } from "@/components/UploadProgress";
import { keepEnterFromSubmitting } from "@/lib/formKeys";
import { APPROVAL_UNCERTAIN_NOTICE, isUncertainWrite, SEND_UNCERTAIN_NOTICE } from "@/lib/uncertainWrite";
import { PictureTileActions } from "@/components/PictureTileActions";
import { CoverReviewBanner } from "@/components/CoverReviewBanner";
import { MAIN_CONTENT_ID } from "@/components/SkipLink";
import { scrollBehavior } from "@/lib/motion";
import { SubmissionSent } from "@/pages/SubmissionSent";
import { SENT_STATE_KEY, readSentSummary, type SubmissionSentSummary } from "@/lib/submissionSent";
import { useSimilarMarkings } from "@/hooks/useSimilarMarkings";
import { useOwnWaitingChange } from "@/hooks/useOwnWaitingChange";
import {
  ADD_PICTURE_COPY,
  ADD_PICTURE_OPENED_DRAFT_KEY,
  addPictureFallbackSentence,
  isAddPictureRequest,
  readRestatedListingValues,
  type AddPictureFallback,
} from "@/lib/addPicture";
import { SimilarEntriesPanel } from "@/components/SimilarEntriesPanel";
import { describeSimilarMarking } from "@/lib/similarEntries";
import {
  ALLOWED_IMAGE_TYPES,
  MAX_IMAGE_SIZE_MB,
  PICTURE_PICKER_HINT,
  refusedImagesMessage,
  sortPickedImageFiles,
} from "@/lib/pickedImageFiles";

const SUBMISSION_IMAGES_BUCKET = "submission-images";
/** Shown when the list loaded but a cited Reference Work is not in it; trying again cannot fix that. */
const CITED_WORK_MISSING_MESSAGE =
  "A Reference Work cited by this entry is no longer in the list of Reference Works, so the entry" +
  " cannot be saved from this form. Please ask an editor to check the Reference Works list.";


const IMPRESSION_OPTIONS = [
  { value: "Normal", label: "Normal" },
  { value: "Stencil", label: "Stencil" },
  { value: "Negative", label: "Negative" },
];

const MARKING_TYPE_OPTIONS = [
  { value: "TOWNMARK", label: ENTRY_LABELS.markingType.TOWNMARK },
  { value: "RATEMARK", label: ENTRY_LABELS.markingType.RATEMARK },
  { value: "AUXMARK", label: ENTRY_LABELS.markingType.AUXMARK },
];


const EMPTY_PARTIAL_DATE: PartialDateInput = {
  unknown: false,
  year: "",
  month: "",
  day: "",
};

type MarkingBoundaryPrefix = "marking_erd" | "marking_lrd";



function partialDateKey(value: PartialDateInput): string {
  return JSON.stringify({
    unknown: value.unknown,
    year: value.year.trim(),
    month: value.month.trim(),
    day: value.day.trim(),
  });
}

function partialDateHasValue(value: PartialDateInput): boolean {
  return value.unknown || !!value.year.trim() || !!value.month.trim() || !!value.day.trim();
}

function appendMarkingBoundaryDate(
  form: SubmissionFormData,
  prefix: MarkingBoundaryPrefix,
  value: PartialDateValue,
) {
  if (value.unknown) {
    form.append(`${prefix}_unknown`, "true");
    return;
  }
  form.append(`${prefix}_unknown`, "false");
  if (value.year != null) form.append(`${prefix}_date_year`, String(value.year));
  if (value.month != null) form.append(`${prefix}_date_month`, String(value.month));
  if (value.day != null) form.append(`${prefix}_date_day`, String(value.day));
  if (value.legacyDate && value.legacyGranularity) {
    form.append(prefix, value.legacyDate);
    form.append(`${prefix}_granularity`, value.legacyGranularity);
  }
}

function markingBoundaryDatePayload(
  prefix: MarkingBoundaryPrefix,
  value: PartialDateValue,
): SubmittedData {
  if (value.unknown) return { [`${prefix}_unknown`]: true };
  return {
    [`${prefix}_unknown`]: false,
    ...(value.year != null ? { [`${prefix}_date_year`]: value.year } : {}),
    ...(value.month != null ? { [`${prefix}_date_month`]: value.month } : {}),
    ...(value.day != null ? { [`${prefix}_date_day`]: value.day } : {}),
    ...(value.legacyDate && value.legacyGranularity
      ? { [prefix]: value.legacyDate, [`${prefix}_granularity`]: value.legacyGranularity }
      : {}),
  };
}

/** docs/model.md lettering seed values; the dropdown is restricted to these. */
const LETTERING_SEED_NAMES = new Set([
  "Italic",
  "Serif",
  "Sans-serif",
  "Small",
  "Large",
  "Outline",
  "Bold",
  "Block",
  "Gothic",
]);

type ContributeMode = "new" | "edit-submission" | "edit-marking";

/** The Color list's "Not specified" item (Radix Select items cannot use ""). */
const NO_COLOR_VALUE = "__not_specified__";

const MODE_COPY: Record<ContributeMode, {
  h1: string;
  intro: string;
  card: string;
  button: string;
  // Editors (and admins) still get a toast and the pre-C6 navigation after a submit;
  // the Sent page (card C6) is for contributors. See the submit handler.
  toastTitle: string;
  toastBody: string;
}> = {
  "new": {
    h1: SUBMISSION_LABELS.action.submitNewMarking,
    intro: "Fill in the fields below. All fields match what reviewers see on the Submission Detail page.",
    card: "New Marking",
    button: SUBMISSION_LABELS.action.submitNewMarking,
    toastTitle: SUBMISSION_LABELS.toast.received,
    toastBody: "Your Marking has been submitted for approval. It will appear in Search after an editor approves it.",
  },
  "edit-submission": {
    h1: "Edit and resubmit",
    intro: "Update your submission using the editor feedback, then submit to send it back for review.",
    card: "Edit submission",
    button: SUBMISSION_LABELS.action.resubmit,
    toastTitle: "Changes submitted",
    toastBody: "Your updated submission has been sent for review again.",
  },
  "edit-marking": {
    h1: "Submit Edit to Existing Marking",
    intro: "Edit requests are prefilled from the selected Marking and always go through the approval workflow before the published Marking is updated.",
    card: "Edit and Submit",
    button: SUBMISSION_LABELS.action.submitEditToMarking,
    toastTitle: "Submitted for review",
    toastBody: "Changes to published Marking fields are submitted for editor approval and do not update the catalog directly.",
  },
};

type MarkingTypeValue = "TOWNMARK" | "RATEMARK" | "AUXMARK";

function normalizeMarkingTypeValue(raw: string): MarkingTypeValue | "" {
  const v = String(raw || "").trim().toUpperCase().replace(/[\s/_-]+/g, "");
  if (v === "TOWNMARK") return "TOWNMARK";
  if (v === "RATEMARK") return "RATEMARK";
  if (v === "AUXMARK" || v.includes("AUX")) return "AUXMARK";
  return "";
}

const PAGE_NUMBER_RE = /^[A-Za-z0-9][A-Za-z0-9\s\-.,:;()/#]*$/;

/** The Marking form's field errors, by field. */
type MarkingFieldErrors = {
  markingType?: string;
  state?: string;
  town?: string;
  shape?: string;
  color?: string;
  widthMm?: string;
  heightMm?: string;
  images?: string;
  imageTags?: string;
  lettering?: string;
  dateFormat?: string;
  inscriptionText?: string;
  rateValue?: string;
  erd?: string;
  lrd?: string;
};

/**
 * The server's name for a field -> this form's key for it, for errors the
 * server reports by field. Citations have no key in the field-error map; the
 * server's two citation fields are shown against the Reference Works section.
 */
const MARKING_SERVER_FIELDS: Readonly<Record<string, keyof MarkingFieldErrors | "referenceWorks">> = {
  reference_work_ids: "referenceWorks",
  reference_work_details: "referenceWorks",
  type: "markingType",
  state: "state",
  town: "town",
  shape: "shape",
  shape_id: "shape",
  color: "color",
  color_id: "color",
  width_mm: "widthMm",
  height_mm: "heightMm",
  inscription_txt: "inscriptionText",
  lettering_id: "lettering",
  lettering_style_id: "lettering",
  date_format: "dateFormat",
  date_format_id: "dateFormat",
  rate_value: "rateValue",
  images: "images",
};

/** Where the error summary sends someone for a problem with the pictures: the button, which can take focus. */
const MARKING_IMAGES_TARGET = "marking-images-button";
const REFERENCE_WORKS_TARGET = "marking-reference-works";
const PENDING_COVER_IMAGES_TARGET = "pending-cover-images-button";

/** Field-error key -> element id, in DOM order (drives the error summary's links). */
const FIELD_ERROR_SCROLL_TARGETS: Array<[keyof MarkingFieldErrors, string]> = [
  ["markingType", "marking-type"],
  ["state", "state"],
  ["town", "town"],
  ["inscriptionText", "inscription-text"],
  ["shape", "shape"],
  ["color", "color"],
  ["dateFormat", "date-format"],
  ["erd", "marking-erd"],
  ["lrd", "marking-lrd"],
  ["widthMm", "width-mm"],
  ["heightMm", "height-mm"],
  ["lettering", "lettering"],
  ["rateValue", "rate-value"],
  ["images", MARKING_IMAGES_TARGET],
  ["imageTags", MARKING_IMAGES_TARGET],
];

/**
 * Opens every closed <details> around `el`, so a field folded under "Add more
 * detail" can be shown and focused. The section's onToggle keeps React's copy
 * of "open" in step.
 */
function revealFoldedElement(el: HTMLElement) {
  for (let details = el.closest("details"); details; details = details.parentElement?.closest("details") ?? null) {
    if (!details.open) details.open = true;
  }
}

function scrollAndFocusElement(el: HTMLElement | null): boolean {
  if (!el) return false;
  revealFoldedElement(el);
  el.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
  const focusable = focusTargetWithin(el);
  if (typeof focusable.focus === "function") {
    window.setTimeout(() => focusable.focus(), 300);
  }
  return true;
}


type ReferenceDetailFieldErrors = {
  catalogNumber?: string;
  pageNumber?: string;
  citationUrl?: string;
};

/**
 * Per-image tag persisted on Submission.submitted_data. Marking-image
 * uploads can only ever be one of two things from the contributor's POV:
 *
 *   - "photograph" (default) -- a normal photo of the marking on a cover
 *   - "tracing"              -- a hand-traced or computer-traced diagram
 *
 * We retain the string form (rather than a bare boolean) for forward-compat
 * with any cover-image plumbing that may grow back later, and so the editor
 * portal can read the same key it always has (image_tag) and recognize a
 * "tracing" image without a schema migration.
 */
type UploadedImageTag = "photograph" | "tracing";

function tracingToTag(tracing: boolean): UploadedImageTag {
  return tracing ? "tracing" : "photograph";
}


/** True when two image URLs name the same media file, whatever their origin or
 * media prefix: a draft stores "/media/va/x.jpg", the marking API an absolute URL. */
function sameMediaPath(a: string, b: string): boolean {
  const tail = (u: string) => u.replace(/^[a-z]+:\/\/[^/]+/i, "").replace(/^\/+/, "");
  const ta = tail(a);
  const tb = tail(b);
  return ta !== "" && tb !== "" && (ta === tb || ta.endsWith(`/${tb}`) || tb.endsWith(`/${ta}`));
}

const Contribute = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();
  const markingFileInputRef = useRef<HTMLInputElement>(null);

  const user = useAuth();
  const brand = resolveSiteBrand(useSiteInfo());
  const primaryTiersKey = brand.primaryRegionTiers.join(",");
  const showSubregionCounty = hasSubregionCounty(brand);
  const regionLabel = brand.regionLabel;
  const regionLower = regionLabel.toLowerCase();
  const regionPluralLower = pluralizeLabel(regionLabel).toLowerCase();
  const { id: editMarkingIdParam } = useParams();
  const editMarkingIdRaw = editMarkingIdParam
    ? parseInt(String(editMarkingIdParam).replace(/^api-/, ""), 10)
    : NaN;
  const editMarkingId =
    Number.isFinite(editMarkingIdRaw) && editMarkingIdRaw > 0 ? editMarkingIdRaw : null;
  const editSubmissionIdRaw =
    location.state?.editSubmissionId ??
    (() => {
      const edit = searchParams.get("edit");
      if (!edit) return null;
      const n = parseInt(edit, 10);
      return Number.isNaN(n) ? null : n;
    })();
  const editSubmissionId = editSubmissionIdRaw ?? null;
  const mode: ContributeMode =
    editMarkingId != null
      ? "edit-marking"
      : editSubmissionId != null
        ? "edit-submission"
        : "new";
  const isEditSubmission = mode === "edit-submission";
  const isEditMarking = mode === "edit-marking";
  // Trello T145: /edit/:id?add=picture asks for the picture-only form, which
  // is this same form showing the picture, a note and the send buttons.
  const addPictureRequested = isEditMarking && isAddPictureRequest(searchParams);
  // Why the whole form is shown instead. Once set it stays: the whole form
  // never turns back into the short one under the person's hands.
  const [addPictureFallback, setAddPictureFallback] = useState<AddPictureFallback | null>(null);
  // True from the request until the whole form takes over.
  const addPictureQuiet = addPictureRequested && addPictureFallback === null;
  // The listing as the API returned it. The short form's request restates a
  // few of its values exactly as stored and leaves every other field out, so
  // approval (which merges) changes nothing but the pictures.
  const [addPictureListing, setAddPictureListing] = useState<Record<string, unknown> | null>(null);
  const ownWaitingChange = useOwnWaitingChange(addPictureRequested ? editMarkingId : null);
  const addPictureNoticeRef = useRef<HTMLDivElement>(null);
  const [editLoadDone, setEditLoadDone] = useState(!editSubmissionId);
  const [editLoadError, setEditLoadError] = useState<string | null>(null);
  // Status of the submission we are editing (draft / needs_revision /
  // rejected / pending / approved). Only meaningful when mode is
  // "edit-submission"; drives the header copy so a draft does not display
  // "use the editor feedback" wording.
  const [loadedSubmissionStatus, setLoadedSubmissionStatus] = useState<string | null>(null);
  // The editor's note on a returned submission (card C7), shown above the form.
  const [loadedReviewNotes, setLoadedReviewNotes] = useState<string | null>(null);
  // When resuming an edit-submission draft that targets an existing
  // marking, this holds that marking's id. Drives both the staleness
  // banner and the page copy ("Submit edit to Marking" vs "Submit new
  // Marking"). Null for new-marking drafts.
  const [resumedEditMarkingId, setResumedEditMarkingId] = useState<number | null>(null);
  // Resolve page copy. For "edit-submission" we further split on the
  // loaded submission's status so a draft does not show the
  // "use the editor feedback" wording reserved for needs_revision /
  // rejected resubmissions, and further on whether the draft targets an
  // existing marking (edit-marking draft) vs a brand-new marking.
  const baseCopy = MODE_COPY[mode];
  // The "Resubmit" / "Edit and resubmit" / "use the editor feedback" wording
  // baked into MODE_COPY["edit-submission"] only fits the
  // needs_revision / rejected resubmission flow. Drafts (and the brief
  // window before status loads) get a draft-style header + Submit button
  // instead. Status check is an explicit allowlist so a future status
  // value never silently falls back to "Resubmit".
  const isResubmissionStatus =
    loadedSubmissionStatus === "needs_revision" ||
    loadedSubmissionStatus === "rejected";
  const isPendingEditSubmission = loadedSubmissionStatus === "pending";
  const isResumingDraft = isEditSubmission && !isResubmissionStatus && !isPendingEditSubmission;
  const isResumingMarkingEditDraft = isResumingDraft && resumedEditMarkingId != null;
  const isMarkingEditAction = isEditMarking || isResumingMarkingEditDraft;
  const copy = isPendingEditSubmission
    ? {
        ...baseCopy,
        h1: "Edit pending submission",
        intro: "Update your pending submission before an editor reviews it.",
        card: "Edit submission",
        button: "Save pending submission",
        toastTitle: "Pending submission updated",
        toastBody: "Your updated submission remains pending editor review.",
      }
    : isResumingDraft
      ? isResumingMarkingEditDraft
        ? {
            ...baseCopy,
            h1: "Continue your draft",
            intro: "Pick up where you left off. Keep saving as a draft or submit your edit when you are ready for editor review.",
            card: "Edit draft",
            button: SUBMISSION_LABELS.action.submitEditToMarking,
            toastTitle: "Submitted for review",
            toastBody: "Changes to published Marking fields are submitted for editor approval and do not update the catalog directly.",
          }
        : {
            ...baseCopy,
            h1: "Continue your draft",
            intro: "Pick up where you left off. Keep saving as a draft or submit when you are ready for editor review.",
            card: "Edit draft",
            button: SUBMISSION_LABELS.action.submitNewMarking,
            toastTitle: SUBMISSION_LABELS.toast.received,
            toastBody:
              "Your Marking has been submitted for approval. It will appear in Search after an editor approves it.",
          }
      : baseCopy;
  const [loadingRecord, setLoadingRecord] = useState(isEditMarking);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [dateRecord, setDateRecord] = useState<MarkingRecord | null>(null);
  const [newMarkingDates, setNewMarkingDates] = useState<AssociatedDateSeen[]>([]);
  const [colorOptions, setColorOptions] = useState<ColorOption[]>([]);
  const [stateOptions, setStateOptions] = useState<StateOption[]>([]);
  // Trello T70: the county of the Post Office, optional. The list is the
  // COUNTY-tier Regions under the chosen state; a county that is not listed
  // goes in countyProposed as text for the Editor.
  const [countyId, setCountyId] = useState("");
  // The picked county's name, kept beside the id so a draft saved before the
  // county list has loaded still carries a readable name for review.
  const [countyLabel, setCountyLabel] = useState("");
  const [countyProposed, setCountyProposed] = useState("");
  const [countyOptions, setCountyOptions] = useState<CountyOption[]>([]);
  const [loadingCounties, setLoadingCounties] = useState(false);
  const [shapeOptions, setShapeOptions] = useState<ShapeOption[]>([]);
  const [postOffices, setPostOffices] = useState<PostOfficeOption[]>([]);
  const [loadingShapes, setLoadingShapes] = useState(true);
  const [shapeOptionsError, setShapeOptionsError] = useState<string | null>(null);
  const [loadingTowns, setLoadingTowns] = useState(false);
  const [townOptionsError, setTownOptionsError] = useState<string | null>(null);
  // One send at a time for every send button (Submit, Save as Draft, Submit &
  // Approve): the lock is taken before anything is awaited.
  const { inFlight: submitting, run: runSend, isRunning: sendIsRunning } = useInFlight();
  // Asks before the draft is deleted or thrown away, with worded buttons.
  const { confirm: askFirst, dialog: confirmDialog } = useConfirmDialog();

  // Form state - all fields shown on Submission Detail
  const [state, setState] = useState("");

  const [town, setTown] = useState("");
  // Characters the Town/City box left out of what was typed since it last
  // took focus; the line under the box names them.
  const [townDropped, setTownDropped] = useState<string[]>([]);
  // How far a send that carries pictures has got, 0 to 100; null between sends.
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [markingType, setMarkingType] = useState("");
  const [rateValue, setRateValue] = useState("");
  const [description, setDescription] = useState("");
  const [displaySubmitterName, setDisplaySubmitterName] = useState(false);
  const [canChangeSubmitterName, setCanChangeSubmitterName] = useState(
    !isEditMarking && editSubmissionId == null,
  );
  const [contributorComment, setContributorComment] = useState("");
  const [noMarkingImage, setNoMarkingImage] = useState(false);
  const [confirmRemoveImagesOpen, setConfirmRemoveImagesOpen] = useState(false);
  // The tick-box that opened the dialog, so focus returns to it afterwards.
  const focusBeforeRemoveImagesRef = useRef<HTMLElement | null>(null);
  // One entry in the combined image gallery: "existing" wraps an already-saved
  // image (edit-marking or draft-resume); "new" wraps a freshly-picked file.
  // `description` is the caption (T43), editable on new uploads and (T87) on
  // images saved with a resumed draft; `savedDescription` is what the draft
  // holds, so only changed captions are sent.
  type MarkingGalleryItem =
    | {
        kind: "existing";
        key: string;
        url: string;
        tracing: boolean;
        description?: string;
        savedDescription?: string;
      }
    | {
        kind: "new";
        key: string;
        file: File;
        previewUrl: string;
        tracing: boolean;
        description: string;
        /** The file as picked, before any crop or rotation (Trello T37): it
         *  becomes the Cover's image when the Cover is submitted alongside. */
        originalFile?: File;
      };
  // Single ordered gallery: already-saved images interleaved with new uploads.
  // Reorder + set-default work across the whole list; the chosen order is sent as
  // image_order and applied at approval (see backend _reorder_metas_by_image_order
  // in common/api/v2/views.py). The edit form never writes to the catalog directly.
  const [gallery, setGallery] = useState<MarkingGalleryItem[]>([]);
  // Monotonic key source for new-upload items: previews resolve asynchronously,
  // so each new file needs a stable key independent of its array position.
  const newImageKeyCounter = useRef(0);
  const [removedExistingImageKeys, setRemovedExistingImageKeys] = useState<string[]>([]);
  // A marking edit adds images only (Ian, 2026-10-14): the marking's current
  // images are shown read-only, outside `gallery`, and approval keeps them as
  // they are (backend _keep_marking_images_on_edit / _sync_images additive_only).
  const [currentMarkingImages, setCurrentMarkingImages] = useState<
    Array<{ url: string; tracing: boolean }>
  >([]);
  // Gallery keys whose pixel dimensions read as a whole cover rather than a
  // marking closeup (issue #76). Held as keys rather than a flag on the item so
  // removing an image drops it from the count for free.
  const [coverLikeImageKeys, setCoverLikeImageKeys] = useState<string[]>([]);
  // Key of the new upload open in the crop dialog, if any.
  const [cropTargetKey, setCropTargetKey] = useState<string | null>(null);
  // Trello T92: on a Marking edit, a whole-cover upload can become a Cover
  // draft for the published Marking. The request is in flight while `saving`
  // is true; the notice names the draft the server created so the contributor
  // can go and finish it.
  const { inFlight: draftCoverSaving, run: runDraftCoverSave } = useInFlight();
  const [draftCoverNotice, setDraftCoverNotice] = useState<{ draftId: number; markingId: number } | null>(null);
  // Trello T37: the Cover submitted together with a new Marking. Staged here and
  // sent as pending_cover + pending_cover_image; the server turns it into a
  // cover submission when the Marking is approved. Never offered on a Marking edit.
  const [pendingCoverOn, setPendingCoverOn] = useState(false);
  const [pendingCoverFields, setPendingCoverFields] = useState<PendingCoverFields>({ ...EMPTY_PENDING_COVER });
  const [pendingCoverFiles, setPendingCoverFiles] = useState<File[]>([]);
  // Captions for pendingCoverFiles, keyed by File identity (the list already
  // dedupes by identity). A removed file's entry is left behind and ignored:
  // only files still in pendingCoverFiles are read at submit.
  const [pendingCoverFileCaptions, setPendingCoverFileCaptions] = useState<Map<File, string>>(() => new Map());
  const [pendingCoverSavedImages, setPendingCoverSavedImages] = useState<PendingCoverSavedImage[]>([]);
  const [pendingCoverRemovedKeys, setPendingCoverRemovedKeys] = useState<string[]>([]);
  const [pendingCoverErrors, setPendingCoverErrors] = useState<PendingCoverErrors>({});
  const [rotateTargetKey, setRotateTargetKey] = useState<string | null>(null);
  const [lowResolutionImageKeys, setLowResolutionImageKeys] = useState<string[]>([]);
  // Timestamp of the marking record as observed when this edit session loaded
  // (Marking.modified_date). Stamped into save-as-draft payloads so a later
  // resume can detect upstream edits and warn the user before they overwrite.
  const [markingModifiedAtBaseline, setMarkingModifiedAtBaseline] = useState<string | null>(null);
  // True when resume detected that the marking was modified after the
  // baseline -- drives the staleness banner. Reset on every load.
  const [markingChangedSinceDraft, setMarkingChangedSinceDraft] = useState(false);
  // Whether the discard action is in flight (disables both banner buttons).
  const [discardingDraft, setDiscardingDraft] = useState(false);
  // Whether the hard-delete-draft action is in flight (disables the button).
  const [deletingDraft, setDeletingDraft] = useState(false);
  // `submitting` is the send lock, which discard and delete also hold; the
  // Submit button says "Submitting..." only for a send.
  const sending = submitting && !discardingDraft && !deletingDraft;
  // Which send button was pressed, so that one carries the "working" label (Trello T136).
  const [sendAction, setSendAction] = useState<SendAction | null>(null);
  const busyWith = sending ? sendAction : null;
  const [shape, setShape] = useState("");
  const [color, setColor] = useState("");
  const [widthMm, setWidthMm] = useState("");
  const [heightMm, setHeightMm] = useState("");
  const [isManuscript, setIsManuscript] = useState(false);
  // What ticking Manuscript cleared, so unticking it can put the values back.
  const clearedByManuscriptRef = useRef<{
    shape: string;
    letteringId: string;
    impression: string;
    isIrregular: boolean;
    widthMm: string;
    heightMm: string;
  } | null>(null);
  const [isIrregular, setIsIrregular] = useState(false);
  const [impression, setImpression] = useState("Normal");
  const [inscriptionText, setInscriptionText] = useState("");
  const [catalogCode, setCatalogCode] = useState("");
  const [catalogCodeTouched, setCatalogCodeTouched] = useState(false);
  const [catalogCodeLoading, setCatalogCodeLoading] = useState(false);
  const [catalogCodeError, setCatalogCodeError] = useState<string | null>(null);
  const [selectedReferenceWorks, setSelectedReferenceWorks] = useState<ReferenceWorkRecord[]>([]);
  const [referenceDetailsById, setReferenceDetailsById] = useState<Record<number, ReferenceDetailInput>>({});
  const [referenceDetailErrorsById, setReferenceDetailErrorsById] = useState<Record<number, ReferenceDetailFieldErrors>>({});
  // New-upload files/previews/tags now live as "new" items inside `gallery`.
  const [letteringId, setLetteringId] = useState("");
  const [dateFormatIds, setDateFormatIds] = useState<string[]>([]);
  // ERD/LRD (earliest/latest recorded date) for markings sourced from another
  // catalog. Stored as MARKING DateSeen rows server-side and merged with
  // cover-derived dates at read time. *Baseline holds the value prefilled on
  // edit so we send a boundary only when the user changed it (a no-touch edit
  // must not re-write the catalog's date history).
  const [erd, setErd] = useState<PartialDateInput>({ ...EMPTY_PARTIAL_DATE });
  const [lrd, setLrd] = useState<PartialDateInput>({ ...EMPTY_PARTIAL_DATE });
  const [erdBaseline, setErdBaseline] = useState<PartialDateInput>({ ...EMPTY_PARTIAL_DATE });
  const [lrdBaseline, setLrdBaseline] = useState<PartialDateInput>({ ...EMPTY_PARTIAL_DATE });
  const [fieldErrors, setFieldErrors] = useState<MarkingFieldErrors>({});
  // The error summary at the top of the form (Trello T136): shown after a
  // failed send, built from the error maps below, and given focus.
  const formProblems = useFormProblems();
  // A problem with the "Make this a Cover" step, shown beside the pictures.
  const [draftCoverProblem, setDraftCoverProblem] = useState<{ title: string; body: string } | null>(null);
  // Pictures that were not added, named with the reason, under the picture button.
  const [refusedImages, setRefusedImages] = useState<{ message: string; pick: number } | null>(null);
  const refusedPickRef = useRef(0);

  const [letteringOptions, setLetteringOptions] = useState<LetteringOption[]>([]);
  const [dateFormatOptions, setDateFormatOptions] = useState<DateFormatOption[]>([]);
  const [catalogOptionsLoading, setCatalogOptionsLoading] = useState(false);
  const [referenceWorks, setReferenceWorks] = useState<ReferenceWorkRecord[]>([]);
  const [pendingReferenceWorkIds, setPendingReferenceWorkIds] = useState<number[]>([]);
  const [referenceWorksLoading, setReferenceWorksLoading] = useState(false);
  const [referenceWorksError, setReferenceWorksError] = useState<string | null>(null);
  const [referenceWorksFetched, setReferenceWorksFetched] = useState(false);
  const [citedWorkMissing, setCitedWorkMissing] = useState(false);
  const referenceWorksTriggerRef = useRef<HTMLButtonElement>(null);
  const focusReferenceWorksAfterRetryRef = useRef(false);

  const isStateEditor =
    user?.role === "editor" || user?.role === "administrator" || user?.is_superuser === true;
  const showRecordedDateRange = isStateEditor && (
    isMarkingEditAction ? (dateRecord?.datesSeen.length ?? 0) > 0 : newMarkingDates.length > 0
  );

  const canEditCatalogCode = Boolean(isStateEditor);
  // Editor-only "Submit & Approve" next to "Submit for Review".
  // Same roles canReviewSubmission accepts; see approveSubmittedEntry.
  const showSubmitAndApprove = isStateEditor;

  useEffect(() => {
    getColors()
      .then(setColorOptions)
      .catch(() => setColorOptions([{ id: 0, name: "Black", value: "" }]));
  }, []);

  // Editors get Black filled in for an empty colour, as before. Contributors
  // do not (card C8): their Color field is folded under "Add more detail", so a
  // filled-in Black would be sent without them ever seeing it. The backend
  // accepts a Marking with no colour (Marking.color is nullable).
  useEffect(() => {
    if (!isStateEditor || color.trim()) return;
    const black = colorOptions.find((c) => c.name.trim().toLowerCase() === "black");
    if (black) setColor(black.name);
  }, [colorOptions, color, isStateEditor]);

  useEffect(() => {
    setLoadingTowns(true);
    setTownOptionsError(null);
    getPostOffices()
      .then(setPostOffices)
      .catch((err) => {
        setTownOptionsError(err instanceof Error ? err.message : "Failed to load towns");
        setPostOffices([]);
      })
      .finally(() => setLoadingTowns(false));
  }, []);

  // State options for the Contribute form come from the Regions endpoint
  // (same source as Catalog Search), not from the post-office town-options
  // payload. Deriving states from post offices silently filtered the
  // dropdown down to whichever states currently have post_office_regions
  // links populated (commonly just Virginia in dev fixtures), even though
  // the contributor may have authorization to submit for any state.
  useEffect(() => {
    let cancelled = false;
    const primaryTiers = primaryTiersKey ? primaryTiersKey.split(",") : undefined;
    getRegions(false, primaryTiers)
      .then((regions) => {
        if (cancelled) return;
        const seen = new Set<string>();
        const options = regions
          .map((r) => ({ ...r, value: String(r.value || "").trim(), label: String(r.label || "").trim() }))
          .filter((opt) => {
            if (!opt.value) return false;
            const key = opt.value.toLowerCase();
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          })
          .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
        setStateOptions(options);
      })
      .catch((err) => {
        if (cancelled) return;
        setTownOptionsError(
          err instanceof Error ? err.message : `Failed to load ${regionPluralLower}`,
        );
        setStateOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [primaryTiersKey, regionPluralLower]);

  // T70: the chosen primary Region's id. Saved drafts and edits may carry the
  // abbreviation where the options carry names, so match either.
  const stateRegionId = useMemo(() => {
    const wanted = state.trim().toLowerCase();
    if (!wanted) return null;
    const match = stateOptions.find(
      (opt) => opt.value.toLowerCase() === wanted || (opt.abbrev ?? "").toLowerCase() === wanted,
    );
    return match?.id ?? null;
  }, [state, stateOptions]);

  useEffect(() => {
    if (!showSubregionCounty || stateRegionId == null) {
      setCountyOptions([]);
      return;
    }
    let cancelled = false;
    setLoadingCounties(true);
    getCountyRegions(stateRegionId)
      .then((counties) => {
        if (!cancelled) setCountyOptions(counties);
      })
      .catch(() => {
        if (!cancelled) setCountyOptions([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingCounties(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showSubregionCounty, stateRegionId]);

  useEffect(() => {
    setLoadingShapes(true);
    setShapeOptionsError(null);
    getShapes()
      .then(setShapeOptions)
      .catch((err) => {
        setShapeOptionsError(err instanceof Error ? err.message : "Failed to load marking shapes");
        setShapeOptions([]);
      })
      .finally(() => setLoadingShapes(false));
  }, []);

  /**
   * Default Shape rule: when Ratemark or Auxmark is selected and Manuscript
   * is False, the catalog convention is that the marking is a circle unless
   * the contributor specifies otherwise. We therefore prefill Shape with the
   * C ("Circle") option whenever:
   *
   *   - the type is RATEMARK or AUXMARK,
   *   - manuscript is "No",
   *   - the user hasn't already chosen a shape (we never override an explicit
   *     selection),
   *   - the shape options have finished loading (otherwise the C row isn't
   *     in the dropdown yet and the prefill silently no-ops).
   *
   * Townmark intentionally does NOT trigger this default -- Townmarks have a
   * far wider variety of shapes and forcing Circle would be misleading.
   */
  useEffect(() => {
    if (loadingShapes || shapeOptions.length === 0) return;
    if (isManuscript) return;
    if (shape.trim()) return;
    const t = normalizeMarkingTypeValue(markingType);
    if (t !== "RATEMARK" && t !== "AUXMARK") return;
    const circleOption =
      shapeOptions.find(
        (opt) => shapeCodeFromName(opt.name) === "C",
      ) ??
      shapeOptions.find((opt) =>
        String(opt.name).trim().toUpperCase() === "CIRCLE",
      );
    if (circleOption) setShape(circleOption.name);
  }, [markingType, isManuscript, shape, shapeOptions, loadingShapes]);

  useEffect(() => {
    setCatalogOptionsLoading(true);
    Promise.all([getLetterings(), getDateFormats()])
      .then(([lettering, dateFmt]) => {
        setLetteringOptions(lettering);
        setDateFormatOptions(dateFmt);

        // Default Lettering = Normal when creating a new submission.
        if (!editSubmissionId) {
          if (!letteringId) {
            const normal = lettering.find((o) => String(o.name || "").trim().toLowerCase() === "normal");
            if (normal) setLetteringId(String(normal.id));
          }
        }
      })
      .catch(() => {
        setLetteringOptions([]);
        setDateFormatOptions([]);
      })
      .finally(() => setCatalogOptionsLoading(false));
  }, [editSubmissionId, letteringId]);

  useEffect(() => {
    if (referenceWorksFetched || referenceWorksLoading) return;
    setReferenceWorksLoading(true);
    // The error stays up until a load succeeds, so Retry keeps its place (and
    // keyboard focus) while the list is asked for again.
    getReferenceWorks()
      .then((rows) => {
        setReferenceWorks(rows);
        setReferenceWorksError(null);
      })
      .catch((err) => {
        setReferenceWorksError(
          err instanceof Error ? err.message : "Failed to load reference works"
        );
      })
      .finally(() => {
        setReferenceWorksFetched(true);
        setReferenceWorksLoading(false);
      });
  }, [referenceWorksFetched, referenceWorksLoading]);

  // Asks for the list again after a failed load, without reloading the page
  // (a reload would empty the form).
  const retryReferenceWorks = () => {
    if (referenceWorksLoading) return;
    focusReferenceWorksAfterRetryRef.current = true;
    setReferenceWorksFetched(false);
  };

  // Retry goes away when the list loads; hand focus to the list's own button.
  useEffect(() => {
    if (!focusReferenceWorksAfterRetryRef.current || referenceWorksLoading || !referenceWorksFetched) return;
    focusReferenceWorksAfterRetryRef.current = false;
    if (!referenceWorksError) referenceWorksTriggerRef.current?.focus();
  }, [referenceWorksLoading, referenceWorksFetched, referenceWorksError]);

  useEffect(() => {
    if (pendingReferenceWorkIds.length === 0 || referenceWorks.length === 0) return;
    const mapped = pendingReferenceWorkIds
      .map((id) => referenceWorks.find((w) => w.id === id))
      .filter((w): w is ReferenceWorkRecord => w != null);
    if (mapped.length !== pendingReferenceWorkIds.length) {
      // The list did load; a cited work is not in it. Say so, and do not offer Retry.
      setCitedWorkMissing(true);
      setReferenceWorksError(CITED_WORK_MISSING_MESSAGE);
      return;
    }
    if (mapped.length > 0) {
      setSelectedReferenceWorks(mapped);
      setReferenceDetailsById((prev) => {
        const next = { ...prev };
        mapped.forEach((work) => {
          next[work.id] = next[work.id] ?? { pageNumber: "", citationUrl: "" };
        });
        return next;
      });
    }
    setPendingReferenceWorkIds([]);
  }, [pendingReferenceWorkIds, referenceWorks]);

  const fetchCatalogCodeSuggestion = async (force = false): Promise<string> => {
    if (!canEditCatalogCode) return "";
    const stateVal = state.trim();
    if (!stateVal) {
      setCatalogCodeError("Select a state before generating a Catalog Marking code.");
      return "";
    }
    setCatalogCodeLoading(true);
    setCatalogCodeError(null);
    try {
      const suggestion = await getDirectCatalogCodeSuggestion({
        subjectType: "MARKING",
        state: stateVal,
        referenceWorkIds: selectedReferenceWorks.map((work) => work.id),
        excludeId: editMarkingId ?? resumedEditMarkingId ?? null,
      });
      if (force || !catalogCodeTouched || !catalogCode.trim()) {
        setCatalogCode(suggestion.catalogCode);
      }
      return suggestion.catalogCode;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not generate Catalog Marking code.";
      setCatalogCodeError(message);
      throw err;
    } finally {
      setCatalogCodeLoading(false);
    }
  };

  // T48: advisory "similar existing Markings" panel, fed by the key fields.
  // Reads only; Submit is never gated on it.
  const similar = useSimilarMarkings({
    state,
    town,
    type: markingType,
    inscription: inscriptionText,
    shapeId: shapeOptions.find((opt) => opt.name === shape)?.id ?? null,
    color,
    isManuscript,
    widthMm,
    heightMm,
    excludeId: editMarkingId ?? resumedEditMarkingId ?? null,
  });
  const similarRows = similar.rows.map(describeSimilarMarking);
  const similarHint = !shape.trim() || !color.trim() ? "Choose a shape and colour to narrow this list." : null;

  useEffect(() => {
    if (!canEditCatalogCode) return;
    if (!state.trim()) return;
    if (catalogCodeTouched) return;
    let cancelled = false;
    setCatalogCodeLoading(true);
    setCatalogCodeError(null);
    getDirectCatalogCodeSuggestion({
      subjectType: "MARKING",
      state: state.trim(),
      referenceWorkIds: selectedReferenceWorks.map((work) => work.id),
      excludeId: editMarkingId ?? resumedEditMarkingId ?? null,
    })
      .then((suggestion) => {
        if (!cancelled) setCatalogCode(suggestion.catalogCode);
      })
      .catch((err) => {
        if (!cancelled) {
          setCatalogCodeError(err instanceof Error ? err.message : "Could not generate Catalog Marking code.");
        }
      })
      .finally(() => {
        if (!cancelled) setCatalogCodeLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    canEditCatalogCode,
    state,
    selectedReferenceWorks,
    editMarkingId,
    resumedEditMarkingId,
    catalogCodeTouched,
  ]);

  // Load submission for edit-and-resubmit (rejected / needs_revision)
  useEffect(() => {
    if (!editSubmissionId) {
      setEditLoadDone(true);
      return;
    }
    let cancelled = false;
    getSubmission(editSubmissionId)
      .then((submission) => {
        if (cancelled) return;
        setLoadedSubmissionStatus(String(submission.status ?? "").toLowerCase() || null);
        setLoadedReviewNotes(submission.reviewNotes ?? null);
        const sd = submission.submittedData;
        if (!sd || typeof sd !== "object") {
          setEditLoadDone(true);
          return;
        }
        const getStr = (v: unknown) => (v != null && v !== "" ? String(v).trim() : "");
        const stateVal = getStr(sd.state);
        const townVal = getStr(sd.town);
        const shapeVal = getStr(sd.shape);
        const colorVal = getStr(sd.color);
        const typeVal = getStr(sd.type);
        const loadedCatalogCode = getStr(
          sd.catalog_code,
        );
        setState(stateVal);
        setTown(townVal);
        setTownDropped([]);
        setCountyId(getStr(sd.county_id));
        setCountyLabel(getStr(sd.county));
        setCountyProposed(getStr(sd.county_proposed));
        if (loadedCatalogCode) {
          setCatalogCode(loadedCatalogCode);
          setCatalogCodeTouched(true);
        }
        if (typeVal) setMarkingType(typeVal);
        setDisplaySubmitterName(
          String(sd.display_submitter_name) === "true",
        );
        setContributorComment(
          getStr(sd.contributor_comment),
        );
        const loadedNoMarkingImage = sd.no_marking_image === true;
        setNoMarkingImage(loadedNoMarkingImage);
        setShape(shapeVal || "");
        setColor(colorVal || "");
        const wh = submittedDataToWidthHeightStrings(sd);
        setWidthMm(wh.width);
        setHeightMm(wh.height);
        setIsManuscript(sd.is_manuscript === true);
        const loadedImpression = getStr(sd.impression);
        setImpression(loadedImpression || "Normal");
        setIsIrregular(sd.is_irreg === true);
        setInscriptionText(getStr(sd.inscription_txt));
        setDescription(getStr(sd.description));
        const draftRate = getStr(sd.rate_val);
        setRateValue(formatRateNumber(draftRate) || draftRate);
        const referenceWorkIds = (sd.reference_work_ids ?? []);
        const referenceDetails = referenceDetailsForForm(
          sd.reference_work_details
        );
        setPendingReferenceWorkIds(referenceWorkIds);
        setReferenceDetailsById(referenceDetails);
        if (referenceWorkIds.length === 0) {
          setSelectedReferenceWorks([]);
        }
        const lid =
          sd.lettering_id ??
          sd.lettering_style_id;
        setLetteringId(lid != null ? String(lid) : "");
        const dateFmtCode = getStr(sd.date_fmt);
        if (dateFmtCode) {
          // dateFormatOptions is loaded by a separate effect; resolve once
          // the options arrive. For draft-rehydrate we look up by description
          // (the actual MD/YMD/... code) and fall back to no selection.
          const tryResolve = () => {
            const opt = dateFormatOptions.find(
              (o) =>
                String(o.description ?? "").trim().toLowerCase() === dateFmtCode.toLowerCase() ||
                String(o.name ?? "").trim().toLowerCase() === dateFmtCode.toLowerCase(),
            );
            setDateFormatIds(opt ? [String(opt.id)] : []);
          };
          tryResolve();
        } else {
          setDateFormatIds([]);
        }
        // Restore any ERD/LRD the contributor typed before saving the draft.
        // These ride submitted_data verbatim; no baseline (a draft has not
        // touched the catalog), so resubmitting sends them as a fresh boundary.
        setErd(markingBoundaryDateFromPayload(sd, "marking_erd"));
        setLrd(markingBoundaryDateFromPayload(sd, "marking_lrd"));
        setErdBaseline({ ...EMPTY_PARTIAL_DATE });
        setLrdBaseline({ ...EMPTY_PARTIAL_DATE });
        const submittedDates = Array.isArray(sd.marking_dates_seen) ? sd.marking_dates_seen : [];
        setNewMarkingDates(mapApiMarkingToRecord({
          dates_seen: submittedDates.map((date, index) => ({ ...date, id: index + 1 })),
        }).datesSeen);
        // Trello T37: a saved Cover rides the draft as pending_cover.
        const savedPendingCover = sd.pending_cover;
        if (savedPendingCover && typeof savedPendingCover === "object" && !Array.isArray(savedPendingCover)) {
          const pc = savedPendingCover;
          const mediaBase = (import.meta.env.VITE_IMAGE_URL ?? "").replace(/\/+$/, "") || "/media";
          const pcMetas = pc.image_metas ?? [];
          setPendingCoverOn(true);
          setPendingCoverFields({
            type: String(pc.type ?? "").trim().toUpperCase(),
            date: partialDateInputFromSubmittedData(pc),
            isInstitutional: String(pc.is_institutional) === "true",
            isBackstamp: String(pc.is_backstamp) === "true",
            description: String(pc.description ?? ""),
            noImage: String(pc.no_cover_image) === "true",
          });
          setPendingCoverSavedImages(
            pcMetas
              .map((m) => ({
                sf: String(m?.storage_filename ?? "").replace(/^\/+/, ""),
                caption: String(m?.image_description ?? ""),
              }))
              .filter(({ sf }) => sf.length > 0)
              .map(({ sf, caption }) => ({
                key: sf,
                url: `${mediaBase}/${sf}`,
                description: caption,
                savedDescription: caption,
              })),
          );
          setPendingCoverFiles([]);
          setPendingCoverFileCaptions(new Map());
          setPendingCoverRemovedKeys([]);
        } else {
          setPendingCoverOn(false);
        }
        // Load prior images as "existing" gallery items (same path used by the
        // edit-marking flow) so the remove button records removals in
        // `removedExistingImageKeys` and the contributor can reorder / set the
        // default across them and any new uploads.
        const submittedMarkingImages = (sd.marking_images ?? [])
          .map((v) => (typeof v === "string" ? v.trim() : ""))
          .filter((v) => v.length > 0);
        const metas = sd.marking_image_metas ?? [];
        const metaFilename = (m: (typeof metas)[number]) =>
          (m?.storage_filename ?? "").replace(/^\/+/, "");
        let existingUrls: string[] = submittedMarkingImages;
        if (existingUrls.length === 0) {
          const baseUrl =
            (import.meta.env.VITE_IMAGE_URL ?? "").replace(/\/+$/, "") || "/media";
          existingUrls = metas
            .map((m) => {
              const sf = metaFilename(m);
              return sf ? `${baseUrl}/${sf}` : "";
            })
            .filter((u) => u.length > 0);
        }
        // Captions live on the metas; match each saved image by filename tail.
        const savedDescription = (url: string) =>
          metas.find((m) => {
            const sf = metaFilename(m);
            return sf && url.endsWith(`/${sf}`);
          })?.image_description ?? "";
        if (!loadedNoMarkingImage && existingUrls.length > 0) {
          setGallery(
            existingUrls.map((url) => {
              const caption = savedDescription(url);
              return {
                kind: "existing" as const,
                key: url,
                url,
                tracing: false,
                description: caption,
                savedDescription: caption,
              };
            }),
          );
          setRemovedExistingImageKeys([]);
        }
        setEditLoadError(null);
        setEditLoadDone(true);

        // Marking-edit draft rehydration: if the draft targets an existing
        // marking, fetch the marking so (a) the existing-image rail shows
        // the marking's current images (the draft only snapshots field
        // edits, not images) and (b) we can compare its modified_date to
        // the baseline stamped in submitted_data and flag a stale draft.
        const editMarkingIdNum = Number(sd.edit_marking_id);
        setCanChangeSubmitterName(!(Number.isFinite(editMarkingIdNum) && editMarkingIdNum > 0));
        if (Number.isFinite(editMarkingIdNum) && editMarkingIdNum > 0) {
          setResumedEditMarkingId(editMarkingIdNum);
          const baselineRaw = sd.marking_modified_at_baseline;
          const baseline = typeof baselineRaw === "string" ? baselineRaw : null;
          const removedKeys = sd.removed_existing_image_keys ?? [];
          if (removedKeys.length > 0) {
            setRemovedExistingImageKeys(removedKeys.map((k) => String(k)));
          }
          getMarkingByIdRaw(editMarkingIdNum)
            .then((m) => {
              if (cancelled || !m) return;
              setDateRecord(mapApiMarkingToRecord(m));
              setCanChangeSubmitterName(m.can_change_submitter_name === true);
              // The draft's stored list mixes the marking's current images
              // with the contributor's own draft uploads. The current ones
              // move to the read-only strip; only the uploads stay editable.
              const rows = (Array.isArray(m.images) ? (m.images as unknown[]) : [])
                .map((img) => {
                  const o = img as Record<string, unknown>;
                  const url = normalizeImageUrl(
                    typeof o.image_url === "string" ? o.image_url : null,
                  );
                  if (!url) return null;
                  const tracing = Boolean(o.is_tracing);
                  return { url, tracing };
                })
                .filter(
                  (row): row is { url: string; tracing: boolean } => row !== null,
                );
              setCurrentMarkingImages(rows);
              setNoMarkingImage(false);
              setGallery((prev) =>
                prev.filter(
                  (item) =>
                    item.kind === "new" || !rows.some((r) => sameMediaPath(r.url, item.url)),
                ),
              );
              const modified = typeof m.modified_date === "string" ? m.modified_date : null;
              if (baseline && modified && modified > baseline) {
                setMarkingChangedSinceDraft(true);
              }
            })
            .catch(() => {
              // Non-fatal: the form is still usable, just without the
              // marking's existing images and without the staleness check.
            });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setEditLoadError(err instanceof Error ? err.message : "Failed to load submission");
          setEditLoadDone(true);
        }
      });
    return () => {
      cancelled = true;
    };
    // shapeOptions/colorOptions may not be loaded yet; we set shape/color as
    // strings. dateFormatOptions is read inside the closure for code -> id
    // resolution; adding it to deps would refire the entire fetch every
    // time options load, so we accept the snapshot at fetch time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editSubmissionId]);

  // The Marking fields a Contributor may change, set from a catalog record
  // (getMarkingByIdRaw). Submit Edit uses it and then adds its edit-only state;
  // Create Similar (T44) uses it alone, so nothing tying a submission to the
  // source -- catalog code, submitter-name choice, images, dates -- comes along.
  const prefillMarkingFields = useCallback((data: Record<string, unknown>) => {
    const typeRaw = String(data.type ?? "").trim().toUpperCase();
    if (typeRaw === "RATEMARK") setMarkingType("RATEMARK");
    else if (typeRaw === "AUXMARK") setMarkingType("AUXMARK");
    else if (typeRaw === "TOWNMARK") setMarkingType("TOWNMARK");

    setState(typeof data.state === "string" ? data.state : "");
    // The stored name as it is: the Town/City filter applies to what is typed
    // from here on, never to a name the catalog already holds.
    setTown(typeof data.town === "string" ? data.town : "");
    // The box was filled from the record, not typed: nothing was left out.
    setTownDropped([]);
    // T70: the town's subregion county, when COUNTY is a subregion tier.
    const regionRows = Array.isArray(data.regions) ? (data.regions as Array<Record<string, unknown>>) : [];
    const countyRegion = showSubregionCounty
      ? regionRows.find((r) => String(r.region_tier ?? "").toUpperCase() === "COUNTY")
      : undefined;
    setCountyId(countyRegion && countyRegion.id != null ? String(countyRegion.id) : "");
    setCountyLabel(countyRegion ? String(countyRegion.name ?? "") : "");
    setCountyProposed("");

    const shapeName = typeof data.shape_name === "string" ? data.shape_name : "";
    if (shapeName) {
      setShape(shapeName);
    } else if (data.shape != null) {
      const shapeById = shapeOptions.find((opt) => String(opt.id) === String(data.shape));
      setShape(shapeById?.name ?? "");
    } else {
      setShape("");
    }
    setColor(typeof data.color_name === "string" ? data.color_name : "");
    setWidthMm(String(data.width ?? "").replace(/[^0-9.]/g, ""));
    setHeightMm(String(data.height ?? "").replace(/[^0-9.]/g, ""));
    setIsManuscript(Boolean(data.is_manuscript));
    setIsIrregular(Boolean(data.is_irreg));
    const impressionRaw = String(data.impression ?? "").trim();
    const normalizedImpression = impressionRaw
      ? IMPRESSION_OPTIONS.find((opt) => opt.value.toLowerCase() === impressionRaw.toLowerCase())?.value
      : undefined;
    setImpression(normalizedImpression ?? "Normal");
    setInscriptionText(typeof data.inscription_txt === "string" ? data.inscription_txt : "");
    setDescription(typeof data.desc === "string" ? data.desc : "");
    setRateValue(formatRateNumber(String(data.rate_val ?? "")));

    const citations = Array.isArray(data.citations) ? data.citations : [];
    const referenceIds: number[] = [];
    const referenceDetails: Record<number, ReferenceDetailInput> = {};
    for (const citation of citations) {
      const id = Number(citation.reference_work);
      if (!Number.isInteger(id) || id <= 0) throw new Error("Invalid Citation Reference Work");
      referenceIds.push(id);
      referenceDetails[id] = parseCitationDetail(
        String(citation.citation_detail ?? ""),
        String(citation.catalog_number ?? ""),
      );
    }
    setPendingReferenceWorkIds(referenceIds);
    setSelectedReferenceWorks([]);
    setReferenceDetailsById(referenceDetails);

    setLetteringId(data.lettering != null ? String(data.lettering) : "");
    const dateFmt = String(data.date_fmt ?? "").trim();
    if (dateFmt) {
      const byCode = dateFormatOptions.find(
        (opt) =>
          String(opt.description ?? "").trim().toLowerCase() === dateFmt.toLowerCase() ||
          String(opt.name).trim().toLowerCase() === dateFmt.toLowerCase(),
      );
      setDateFormatIds(byCode ? [String(byCode.id)] : []);
    } else {
      setDateFormatIds([]);
    }
  }, [dateFormatOptions, shapeOptions, showSubregionCounty]);

  // Load Marking record for edit-marking mode (from /edit/:id).
  //
  // Before loading, dedupe against any existing open draft this user has
  // for the same marking. If one is found, redirect to its resume URL so
  // we never fork a parallel draft. The backend also enforces this in
  // SubmissionSubmitView.post (collapse-on-create) -- this fetch is a
  // UX optimization so the user is not put through "fresh form, then
  // suddenly redirected" once they start typing.
  useEffect(() => {
    if (!isEditMarking || editMarkingId == null) return;
    let cancelled = false;
    setLoadingRecord(true);
    setRecordError(null);

    const loadMarking = () => {
      if (cancelled) return;
      getMarkingByIdRaw(editMarkingId)
      .then((data) => {
        if (cancelled) return;
        if (!data) {
          setRecordError("Record not found");
          return;
        }
        setDateRecord(mapApiMarkingToRecord(data));
        setAddPictureListing(data);

        const existingRows = Array.isArray(data.images)
          ? (data.images as unknown[])
              .map((img) => {
                const o = img as Record<string, unknown>;
                const url = normalizeImageUrl(
                  typeof o.image_url === "string" ? o.image_url : null,
                );
                if (!url) return null;
                const tracing = Boolean(o.is_tracing);
                return { url, tracing };
              })
              .filter((row): row is { url: string; tracing: boolean } => row !== null)
          : [];
        setCurrentMarkingImages(existingRows);
        setGallery([]);
        setNoMarkingImage(false);
        setRemovedExistingImageKeys([]);

        const modifiedDate = typeof data.modified_date === "string" ? data.modified_date : null;
        setMarkingModifiedAtBaseline(modifiedDate);
        setMarkingChangedSinceDraft(false);

        prefillMarkingFields(data);
        if (typeof data.code === "string" && data.code.trim()) {
          setCatalogCode(data.code.trim());
          setCatalogCodeTouched(true);
        }
        setDisplaySubmitterName(Boolean(data.display_submitter_name));
        setCanChangeSubmitterName(data.can_change_submitter_name === true);

        // Prefill ERD/LRD from the marking's current earliest/latest. Baselines
        // let submit send a boundary only when the user actually changes it, so
        // a no-touch edit never re-writes the catalog's MARKING date rows.
        const erdRaw = typeof data.earliest_seen === "string" ? data.earliest_seen : "";
        const lrdRaw = typeof data.latest_seen === "string" ? data.latest_seen : "";
        const erdValue = partialDateInputFromDateSeen({
          date: erdRaw,
          granularity: typeof data.earliest_seen_granularity === "string" ? data.earliest_seen_granularity : "",
        });
        const lrdValue = partialDateInputFromDateSeen({
          date: lrdRaw,
          granularity: typeof data.latest_seen_granularity === "string" ? data.latest_seen_granularity : "",
        });
        setErd(erdValue);
        setLrd(lrdValue);
        setErdBaseline(erdValue);
        setLrdBaseline(lrdValue);
      })
      .catch(() => {
        if (!cancelled) setRecordError("Failed to load record");
      })
      .finally(() => {
        if (!cancelled) setLoadingRecord(false);
      });
    };

    listSubmissions({ status: "draft", ordering: "-created_at" })
      .then(({ items }) => {
        if (cancelled) return;
        const match = items.find((r) => {
          const sd = r.submittedData;
          const epi = sd?.edit_marking_id;
          if (epi == null || epi === "") return false;
          return Number(epi) === Number(editMarkingId);
        });
        if (match && match.id != null) {
          navigate(
            `/contribute?edit=${match.id}`,
            addPictureRequested
              ? { replace: true, state: { [ADD_PICTURE_OPENED_DRAFT_KEY]: true } }
              : { replace: true },
          );
          return;
        }
        loadMarking();
      })
      .catch(() => {
        if (!cancelled) loadMarking();
      });
    return () => {
      cancelled = true;
    };
  }, [isEditMarking, editMarkingId, prefillMarkingFields, navigate, addPictureRequested]);

  // Create Similar (Trello T44): /contribute?copy=<markingId> starts a NEW
  // submission from an existing Marking's fields and citations. Only the
  // ordinary new-submission keys are sent, so approval creates a separate Entry
  // with its own catalog code and review; the source is never touched.
  const copySourceRaw = mode === "new" ? Number(searchParams.get("copy")) : NaN;
  const copySourceId = Number.isInteger(copySourceRaw) && copySourceRaw > 0 ? copySourceRaw : null;
  const [copySource, setCopySource] = useState<Record<string, unknown> | null>(null);
  const [copySourceLabel, setCopySourceLabel] = useState<string | null>(null);
  const [copySourceError, setCopySourceError] = useState<string | null>(null);
  const copyAppliedRef = useRef(false);
  useEffect(() => {
    if (copySourceId == null) return;
    let cancelled = false;
    copyAppliedRef.current = false;
    setCopySourceError(null);
    getMarkingByIdRaw(copySourceId)
      .then((data) => {
        if (cancelled) return;
        if (data) setCopySource(data);
        else setCopySourceError("The Marking to start from was not found. Fill in the form from scratch.");
      })
      .catch(() => {
        if (!cancelled) setCopySourceError("The Marking to start from could not be loaded. Fill in the form from scratch.");
      });
    return () => {
      cancelled = true;
    };
  }, [copySourceId]);
  // Prefill once, after the shape and date-format options have loaded, so the
  // lookups resolve and nothing the Contributor types afterwards is overwritten.
  useEffect(() => {
    if (!copySource || copyAppliedRef.current || loadingShapes || catalogOptionsLoading) return;
    copyAppliedRef.current = true;
    try {
      prefillMarkingFields(copySource);
    } catch {
      setCopySourceError("The Marking to start from could not be loaded. Fill in the form from scratch.");
      return;
    }
    const place = [copySource.town, copySource.state].filter((v) => typeof v === "string" && v).join(", ");
    const inscription = typeof copySource.inscription_txt === "string" ? copySource.inscription_txt.trim() : "";
    setCopySourceLabel(inscription ? `${place} - "${inscription}"` : place || `Marking ${copySourceId}`);
  }, [copySource, copySourceId, loadingShapes, catalogOptionsLoading, prefillMarkingFields]);

  const noAssignedStates = false;

  // Everything the person can enter, as one comparable string, so leaving the
  // page with unsaved input can be caught (see useUnsavedChangesGuard).
  const enteredValuesSnapshot = useMemo(
    () =>
      JSON.stringify({
        state, countyId, countyLabel, countyProposed, town, markingType, rateValue,
        description, displaySubmitterName, contributorComment, noMarkingImage,
        shape, widthMm, heightMm, isManuscript, isIrregular, impression,
        inscriptionText, catalogCode, letteringId, dateFormatIds, erd, lrd,
        newMarkingDates, referenceDetailsById, removedExistingImageKeys,
        // For editors the page fills an empty colour with Black by itself once
        // the colour list loads, so the two count as the same value here.
        color: isStateEditor && color.trim().toLowerCase() === "black" ? "" : color,
        referenceWorkIds: selectedReferenceWorks.map((work) => work.id),
        gallery: gallery.map((item) => [item.key, item.tracing, item.description ?? ""]),
        pendingCoverOn, pendingCoverFields, pendingCoverRemovedKeys,
        pendingCoverFiles: pendingCoverFiles.map((file) => [
          file.name, file.size, pendingCoverFileCaptions.get(file) ?? "",
        ]),
      }),
    [
      state, countyId, countyLabel, countyProposed, town, markingType, rateValue,
      description, displaySubmitterName, contributorComment, noMarkingImage,
      shape, color, isStateEditor, widthMm, heightMm, isManuscript, isIrregular, impression,
      inscriptionText, catalogCode, letteringId, dateFormatIds, erd, lrd,
      newMarkingDates, referenceDetailsById, removedExistingImageKeys,
      selectedReferenceWorks, gallery, pendingCoverOn, pendingCoverFields,
      pendingCoverRemovedKeys, pendingCoverFiles, pendingCoverFileCaptions,
    ],
  );
  // False only while the page is still filling the form by itself: a resumed
  // draft, a Marking being edited, or a Marking being copied. Option lists
  // still loading on a blank form do not count, or input typed during that
  // wait would go unprotected.
  const prefillDone =
    editLoadDone &&
    !loadingRecord &&
    (copySourceId == null || copySourceLabel != null || copySourceError != null);
  const unsavedGuard = useUnsavedChangesGuard({
    snapshot: enteredValuesSnapshot,
    ready: prefillDone,
    description: isPendingEditSubmission
      ? "What you have entered on this form has not been saved and will be lost."
      : addPictureQuiet
        ? ADD_PICTURE_COPY.leaveWarning
        : "What you have entered on this form has not been saved and will be lost. " +
          "To keep it, stay on this page and choose Save as Draft.",
  });

  // Card C8: the contributor's "Add more detail" section. It starts closed on a
  // blank form, and opens by itself when the page fills it (a resumed draft or
  // a copied Marking with optional values) or when the Cover section is turned
  // on from the picture warning, so nothing the person entered is out of sight.
  const [moreDetailOpen, setMoreDetailOpen] = useState(false);
  const foldedFieldsHaveValues =
    countyId !== "" || countyProposed.trim() !== "" ||
    (color.trim() !== "" && color.trim().toLowerCase() !== "black") ||
    description.trim() !== "" || dateFormatIds.length > 0 ||
    widthMm !== "" || heightMm !== "" ||
    selectedReferenceWorks.length > 0 || pendingReferenceWorkIds.length > 0 ||
    letteringId !== "" || (impression !== "" && impression !== "Normal") || isIrregular ||
    pendingCoverOn || displaySubmitterName || contributorComment.trim() !== "";
  const openedForPrefillRef = useRef(false);
  useEffect(() => {
    if (!prefillDone || openedForPrefillRef.current || !foldedFieldsHaveValues) return;
    openedForPrefillRef.current = true;
    setMoreDetailOpen(true);
  }, [prefillDone, foldedFieldsHaveValues]);
  useEffect(() => {
    if (pendingCoverOn) setMoreDetailOpen(true);
  }, [pendingCoverOn]);

  const handleCancelEditing = () => {
    const navState = (location.state || {}) as Record<string, unknown>;
    const fromPath = typeof navState.from === "string" ? navState.from : "";
    if (fromPath) {
      navigate(fromPath);
      return;
    }
    if (window.history.length > 1) {
      navigate(-1);
      return;
    }
    const fallbackMarkingId = editMarkingId ?? resumedEditMarkingId;
    if (fallbackMarkingId != null) {
      navigate(`/record/${fallbackMarkingId}`);
      return;
    }
    navigate(dashboardHref());
  };

  const handleBackFromNewMarking = () => {
    const navState = (location.state || {}) as Record<string, unknown>;
    const fromPath = typeof navState.from === "string" ? navState.from : "";
    if (fromPath) {
      navigate(fromPath);
      return;
    }
    if (window.history.length > 1) {
      navigate(-1);
      return;
    }
    navigate(dashboardHref());
  };

  const townOptions = useMemo(() => {
    const normalizedState = state.trim().toLowerCase();
    if (!normalizedState) return [];
    const seen = new Set<string>();
    const towns: { value: string; label: string }[] = [];
    for (const facility of postOffices) {
      const facilityState = (facility.state || "").trim().toLowerCase();
      const facilityTown = (facility.town || "").trim();
      if (!facilityTown || facilityState !== normalizedState) continue;
      const key = facilityTown.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      towns.push({ value: facilityTown, label: facilityTown });
    }
    towns.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
    return towns;
  }, [postOffices, state]);

  const selectedPostOfficeId = useMemo(() => {
    const normalizedState = state.trim().toLowerCase();
    const normalizedTown = town.trim().toLowerCase();
    if (!normalizedState || !normalizedTown) return null;
    const matched = postOffices.find((facility) => {
      const facilityState = (facility.state || "").trim().toLowerCase();
      const facilityTown = (facility.town || "").trim().toLowerCase();
      return facilityState === normalizedState && facilityTown === normalizedTown;
    });
    return matched?.id ?? null;
  }, [postOffices, state, town]);

  const inscriptionLabel = useMemo(() => {
    const t = normalizeMarkingTypeValue(markingType);
    if (t === "RATEMARK") return "Ratemark Text";
    if (t === "AUXMARK") return "Auxmark Text";
    if (t === "TOWNMARK") return "Townmark Text";
    return "Inscription Text";
  }, [markingType]);

  const normalizedMarkingType = useMemo(() => normalizeMarkingTypeValue(markingType), [markingType]);
  const isTownmark = normalizedMarkingType === "TOWNMARK";
  const isRatemark = normalizedMarkingType === "RATEMARK";
  const isAuxmark = normalizedMarkingType === "AUXMARK";
  const isHandstamped = !isManuscript;
  const showShapeField = isHandstamped;
  const showDateFormatField = isHandstamped && isTownmark;
  const showRateValueField = isRatemark;
  const showAnythingElseSection = isHandstamped && (isTownmark || isRatemark || isAuxmark);

  const selectedDateFormatSummary = useMemo(() => {
    if (dateFormatIds.length === 0) return "Select Date format";
    const selectedCodes = dateFormatOptions
      .filter((opt) => dateFormatIds.includes(String(opt.id)))
      .map((opt) => opt.description || opt.name);
    if (selectedCodes.length <= 2) return selectedCodes.join(", ");
    return `${selectedCodes.slice(0, 2).join(", ")} +${selectedCodes.length - 2} more`;
  }, [dateFormatIds, dateFormatOptions]);

  // The Cover section is for new Markings only: a Marking edit has a published
  // Marking whose Covers are managed from its record page.
  const showPendingCoverSection = !isEditMarking && resumedEditMarkingId == null;
  // Turning the section on seeds its images with the uncropped originals of
  // cropped uploads and with any upload that looks like a whole cover, so the
  // scan the contributor already has becomes the Cover's image without a second
  // pick. Files already listed are not added twice.
  // A seeded file also takes the Marking tile's caption as its starting
  // caption, unless the contributor already typed one for it here.
  const enablePendingCover = () => {
    setPendingCoverOn(true);
    const seeded: Array<[File, string]> = [];
    for (const item of gallery) {
      if (item.kind !== "new") continue;
      const candidate = item.originalFile ?? (coverLikeImageKeys.includes(item.key) ? item.file : null);
      if (candidate) seeded.push([candidate, item.description]);
    }
    setPendingCoverFiles((prev) => {
      const next = [...prev];
      for (const [file] of seeded) {
        if (!next.includes(file)) next.push(file);
      }
      return next;
    });
    setPendingCoverFileCaptions((prev) => {
      const next = new Map(prev);
      for (const [file, caption] of seeded) {
        if (caption.trim() && !next.get(file)?.trim()) next.set(file, caption);
      }
      return next;
    });
  };
  // Trello T92: the Marking being edited, whether opened from its record page
  // (/edit/:id) or resumed as an edit draft. Null on a new-Marking form.
  const draftCoverTargetId = isEditMarking ? editMarkingId : resumedEditMarkingId;
  // Trello T92: turn a whole-cover upload on a Marking edit into a Cover draft
  // for the published Marking. This is the same request the cover editor's
  // Save Draft sends (CoverEdit.tsx submitCoverSubmission), with the file
  // the contributor picked -- the uncropped original when they already cropped.
  // The tile leaves this edit only once the server holds the draft, so a
  // failed request loses nothing; the draft is then the contributor's to
  // finish from the record page or the Dashboard, and nobody else sees it.
  const saveDraftCoverFromUpload = async (key: string) => {
    const item = gallery.find(
      (g): g is Extract<MarkingGalleryItem, { kind: "new" }> => g.kind === "new" && g.key === key,
    );
    if (!item || draftCoverTargetId == null) return;
    const file = item.originalFile ?? item.file;
    setDraftCoverProblem(null);
    try {
      const form = new SubmissionFormData();
      form.append("submission_kind", "cover");
      form.append("save_as_draft", "true");
      // State routes the draft to its Collection. The loaded record usually has
      // it; before it has loaded, ask the server the way CoverEdit.tsx does. A
      // draft without state is still accepted (fallback Collection, routed on
      // submit), so neither path blocks the offer.
      let stateRoute = routingStateFromMarkingRecord(dateRecord);
      if (!stateRoute) {
        try {
          stateRoute = await resolveMarkingRoutingState(draftCoverTargetId);
        } catch {
          stateRoute = "";
        }
      }
      if (stateRoute) form.append("state", stateRoute);
      form.append("parent_marking_id", String(draftCoverTargetId));
      form.append("marking_id", String(draftCoverTargetId));
      form.append("cover_image", file, file.name);
      form.append("cover_image_tags", JSON.stringify(["photograph"]));
      // The tile's caption goes with the image, positional like the Cover
      // form's: e.g. ["Front"]. Omitted when the tile has none.
      if (item.description.trim()) {
        form.append("cover_image_descriptions", JSON.stringify([item.description.trim()]));
      }
      form.append("image_order", JSON.stringify(["__new__"]));
      const result = await createSubmission(form);
      setGallery((prev) => prev.filter((g) => g.key !== key));
      setCoverLikeImageKeys((prev) => prev.filter((k) => k !== key));
      setLowResolutionImageKeys((prev) => prev.filter((k) => k !== key));
      setDraftCoverNotice(
        result.submissionId != null
          ? { draftId: result.submissionId, markingId: draftCoverTargetId }
          : null,
      );
      toast({ title: DRAFT_COVER_FROM_EDIT.savedTitle, description: DRAFT_COVER_FROM_EDIT.savedBody });
    } catch (err: unknown) {
      if (isUncertainWrite(err)) {
        // The draft may exist: a second click would make a second one, and
        // submitting would send the picture as a Marking image as well.
        setDraftCoverProblem({
          title: DRAFT_COVER_FROM_EDIT.uncertainTitle,
          body: DRAFT_COVER_FROM_EDIT.uncertainBody,
        });
        return;
      }
      const reason = err instanceof Error && err.message ? `${err.message} ` : "";
      setDraftCoverProblem({
        title: DRAFT_COVER_FROM_EDIT.failedTitle,
        body: `${reason}${DRAFT_COVER_FROM_EDIT.failedBody}`,
      });
    }
  };
  // One draft at a time, under the same kind of lock as the send buttons.
  const makeDraftCoverFromUpload = (key: string) => runDraftCoverSave(() => saveDraftCoverFromUpload(key));
  // Only counts images still in the gallery, so removing the offending file
  // clears the warning without any extra bookkeeping.
  const coverLikeImageCount = useMemo(
    () => gallery.filter((item) => coverLikeImageKeys.includes(item.key)).length,
    [gallery, coverLikeImageKeys],
  );
  const lowResolutionImageCount = useMemo(
    () => gallery.filter((item) => lowResolutionImageKeys.includes(item.key)).length,
    [gallery, lowResolutionImageKeys],
  );

  const processImageFiles = (files: File[]) => {
    const sorted = sortPickedImageFiles(files);
    const toAdd = sorted.accepted;
    // Named under the picture button, with the reason, and kept there until the
    // next pick (Trello T136): a toast was gone before it could be read.
    const refusal = refusedImagesMessage(sorted);
    refusedPickRef.current += 1;
    setRefusedImages(refusal ? { message: refusal, pick: refusedPickRef.current } : null);
    if (toAdd.length === 0) return;
    setNoMarkingImage(false);
    if (fieldErrors.images) {
      setFieldErrors((prev) => ({ ...prev, images: undefined }));
    }
    // Each new image starts as a "photograph" (tracing=false); the contributor
    // flips the per-image Tracing checkbox to mark it as a tracing diagram. The
    // preview (a data URL) resolves asynchronously, so the item is appended with
    // an empty previewUrl and patched by key once the FileReader finishes.
    const items = toAdd.map((file) => ({
      kind: "new" as const,
      key: `new-${newImageKeyCounter.current++}`,
      file,
      previewUrl: "",
      tracing: false,
      description: "",
    }));
    setGallery((prev) => [...prev, ...items]);
    items.forEach((item) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const previewUrl = reader.result as string;
        setGallery((prev) =>
          prev.map((g) =>
            g.kind === "new" && g.key === item.key ? { ...g, previewUrl } : g,
          ),
        );
      };
      reader.readAsDataURL(item.file);
      // Flag whole-cover scans dropped into the marking form (issue #76).
      // Measurement is best-effort and never gates the upload: an unreadable
      // image simply resolves to null and is left alone.
      void measureImageFile(item.file).then((dimensions) => {
        if (!dimensions || !looksLikeWrongKind(dimensions, "MARKING")) return;
        setCoverLikeImageKeys((prev) =>
          prev.includes(item.key) ? prev : [...prev, item.key],
        );
      });
      void measureImageDpi(item.file).then((dpi) => {
        if (!isBelowPreferredImageDpi(dpi)) return;
        setLowResolutionImageKeys((prev) =>
          prev.includes(item.key) ? prev : [...prev, item.key],
        );
      });
    });
  };

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files?.length) return;
    processImageFiles(Array.from(files));
    e.target.value = "";
  };

  // Reorder + set-default + tracing + remove all act on the single combined
  // gallery, so they work uniformly across already-saved and newly-picked images.
  // Swap a new upload for its crop or rotation, keeping its key, position and
  // Tracing flag. The cover-shape check runs again on the result; the DPI flag
  // is left as measured on the original, because a canvas carries no DPI.
  const replaceGalleryFile = (key: string, file: File) => {
    // Trello T37: the first version of the upload is the whole scan the Cover
    // wants. If the Cover section is already on, add it there now rather than
    // only when the section is turned on.
    const replaced = gallery.find(
      (g): g is Extract<MarkingGalleryItem, { kind: "new" }> => g.kind === "new" && g.key === key,
    );
    const original = replaced ? (replaced.originalFile ?? replaced.file) : null;
    if (original && pendingCoverOn) {
      setPendingCoverFiles((prev) => (prev.includes(original) ? prev : [...prev, original]));
    }
    setGallery((prev) =>
      prev.map((g) =>
        g.kind === "new" && g.key === key
          ? { ...g, file, previewUrl: "", originalFile: g.originalFile ?? g.file }
          : g,
      ),
    );
    const reader = new FileReader();
    reader.onloadend = () => {
      const previewUrl = reader.result as string;
      setGallery((prev) =>
        prev.map((g) =>
          g.kind === "new" && g.key === key && g.file === file ? { ...g, previewUrl } : g,
        ),
      );
    };
    reader.readAsDataURL(file);
    setCoverLikeImageKeys((prev) => prev.filter((k) => k !== key));
    void measureImageFile(file).then((dimensions) => {
      if (!dimensions || !looksLikeWrongKind(dimensions, "MARKING")) return;
      setCoverLikeImageKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
    });
  };

  const removeGalleryAt = (index: number) => {
    setGallery((prev) => {
      const item = prev[index];
      if (!item) return prev;
      if (item.kind === "existing") {
        // Both catalog images and draft previews carry a URL whose tail is the
        // storage_filename; the backend tail-matches removed keys against it.
        setRemovedExistingImageKeys((keys) =>
          keys.includes(item.url) ? keys : [...keys, item.url],
        );
      }
      return prev.filter((_, i) => i !== index);
    });
    if (fieldErrors.images) {
      setFieldErrors((prev) => ({ ...prev, images: undefined }));
    }
    if (markingFileInputRef.current) markingFileInputRef.current.value = "";
  };

  // Ticking "No image is available" removes every picture on the form, so it
  // asks first when there are pictures to lose.
  const setNoMarkingImageChecked = (checked: boolean) => {
    if (checked && gallery.length > 0) {
      focusBeforeRemoveImagesRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setConfirmRemoveImagesOpen(true);
      return;
    }
    applyNoMarkingImage(checked);
  };

  const applyNoMarkingImage = (checked: boolean) => {
    setNoMarkingImage(checked);
    setFieldErrors((prev) => ({ ...prev, images: undefined }));
    if (!checked) return;
    setGallery((prev) => {
      const removed = prev
        .filter(
          (item): item is Extract<MarkingGalleryItem, { kind: "existing" }> =>
            item.kind === "existing",
        )
        .map((item) => item.url);
      if (removed.length > 0) {
        setRemovedExistingImageKeys((keys) => {
          const next = [...keys];
          for (const url of removed) {
            if (!next.includes(url)) next.push(url);
          }
          return next;
        });
      }
      return [];
    });
    if (markingFileInputRef.current) markingFileInputRef.current.value = "";
  };

  const moveGalleryBy = (index: number, offset: -1 | 1) => {
    const target = index + offset;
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
      prev.map((item, i) => (i === index ? { ...item, tracing } : item)),
    );
  };

  const setGalleryDescription = (key: string, description: string) => {
    setGallery((prev) =>
      prev.map((item) => (item.key === key ? { ...item, description } : item)),
    );
  };

  const buildName = () => {
    const stateLabel = state.trim();
    return `${town.trim()}, ${stateLabel} ${shape}`.trim();
  };

  const isCircularType = (raw: string) => isTrueCircleShapeName(raw);

  // approve=true is the editor-only "Submit & Approve" button: create the
  // submission exactly as "Submit for Review" does, then approve it
  // (approveSubmittedEntry). It is ignored when saveAsDraft is true.
  // The error summary's list, from the same maps that put a message beside
  // each field: fix a field and its line leaves the list.
  // The list of Reference Works matters only when this entry cites one: a
  // failed load must not block an entry that has no citation.
  const citationsWaiting = pendingReferenceWorkIds.length > 0;
  const citationsUnchecked =
    selectedReferenceWorks.length > 0 && (!referenceWorksFetched || referenceWorksError != null);
  const citationsProblem =
    citationsWaiting || citationsUnchecked
      ? `Citations are not ready. ${
          citedWorkMissing
            ? CITED_WORK_MISSING_MESSAGE
            : referenceWorksError
              ? `${referenceWorksError} Choose Retry under Reference Works, then save again.`
              : "Wait for the Reference Works to load before saving."
        }`
      : null;
  const oversizedPictureProblem = gallery.some(
    (item) => item.kind === "new" && item.file.size > MAX_IMAGE_SIZE_MB * 1024 * 1024,
  )
    ? `A picture is too large. Please remove or replace pictures over ${MAX_IMAGE_SIZE_MB}MB.`
    : null;

  const summaryProblems = useMemo<FormProblem[]>(() => {
    const list: FormProblem[] = [];
    for (const [key, targetId] of FIELD_ERROR_SCROLL_TARGETS) {
      const message = fieldErrors[key];
      if (message) list.push({ targetId, message });
    }
    if (oversizedPictureProblem) list.push({ targetId: MARKING_IMAGES_TARGET, message: oversizedPictureProblem });
    // The short form (T145) sends no citation, so their state is not its problem.
    if (citationsProblem && !addPictureQuiet) list.push({ targetId: REFERENCE_WORKS_TARGET, message: citationsProblem });
    if (pendingCoverErrors.type) list.push({ targetId: "pending-cover-type", message: pendingCoverErrors.type });
    if (pendingCoverErrors.date) list.push({ targetId: "pending-cover-date-month", message: pendingCoverErrors.date });
    if (pendingCoverErrors.images) {
      list.push({ targetId: PENDING_COVER_IMAGES_TARGET, message: pendingCoverErrors.images });
    }
    for (const work of selectedReferenceWorks) {
      const row = referenceDetailErrorsById[work.id];
      if (!row) continue;
      if (row.catalogNumber) list.push({ targetId: `reference-catalog-number-${work.id}`, message: row.catalogNumber });
      if (row.pageNumber) list.push({ targetId: `reference-page-${work.id}`, message: row.pageNumber });
      if (row.citationUrl) list.push({ targetId: `reference-url-${work.id}`, message: row.citationUrl });
    }
    return [...list, ...formProblems.extra];
  }, [
    fieldErrors, pendingCoverErrors, referenceDetailErrorsById, selectedReferenceWorks, formProblems.extra,
    citationsProblem, oversizedPictureProblem, addPictureQuiet,
  ]);

  // A Cover-section problem leaves the list, and the section, when it is fixed:
  // a type is chosen, a picture is added or "no image" is ticked, the date is
  // changed, or the section is switched off (its fields are then gone).
  const pendingCoverHasPicture =
    pendingCoverFiles.length + pendingCoverSavedImages.length > 0 || pendingCoverFields.noImage;
  const pendingCoverTypeChosen = pendingCoverFields.type.trim() !== "";
  useEffect(() => {
    setPendingCoverErrors((prev) => {
      if (!prev.type && !prev.date && !prev.images) return prev;
      if (!pendingCoverOn) return {};
      const clearType = !!prev.type && pendingCoverTypeChosen;
      const clearImages = !!prev.images && pendingCoverHasPicture;
      if (!clearType && !clearImages) return prev;
      return { ...prev, ...(clearType ? { type: undefined } : {}), ...(clearImages ? { images: undefined } : {}) };
    });
  }, [pendingCoverOn, pendingCoverTypeChosen, pendingCoverHasPicture]);
  const pendingCoverDate = pendingCoverFields.date;
  useEffect(() => {
    // Runs when the date is edited, not when a send sets the error.
    setPendingCoverErrors((prev) => (prev.date ? { ...prev, date: undefined } : prev));
  }, [pendingCoverDate]);

  // What only the server reported cannot be worked out again here, so it is
  // dropped when the thing it was about changes.
  const { clearAbout: clearProblemsAbout } = formProblems;
  useEffect(() => clearProblemsAbout("pictures"), [gallery, clearProblemsAbout]);
  useEffect(
    () => clearProblemsAbout("citations"),
    [selectedReferenceWorks, referenceDetailsById, clearProblemsAbout],
  );

  // A problem in a field folded under "Add more detail" would have its message
  // out of sight: each failed send opens the sections its problems are in.
  const revealedForSendRef = useRef(0);
  useEffect(() => {
    if (!formProblems.shown || revealedForSendRef.current === formProblems.focusKey) return;
    revealedForSendRef.current = formProblems.focusKey;
    for (const problem of summaryProblems) {
      const el = document.getElementById(problem.targetId);
      if (el) revealFoldedElement(el);
    }
  }, [formProblems.shown, formProblems.focusKey, summaryProblems]);

  // The form's values as a send reads them: trimmed, and with the ids that go
  // with the chosen names. One place, so the checks and the request agree.
  const entryValues = () => {
    const stateVal = state.trim();
    const townVal = town.trim();
    // T70: the display name travels with the id so review can print it without a lookup.
    const countyName = countyId
      ? countyOptions.find((c) => String(c.id) === countyId)?.name ?? countyLabel
      : "";
    const isManuscriptSelected = isManuscript;
    const shapeVal = isManuscriptSelected ? "" : shape.trim();
    const typeVal = normalizeMarkingTypeValue(markingType.trim()) || markingType.trim();
    const shapeIdVal = shapeOptions.find(
      (opt) => String(opt.name).trim().toLowerCase() === shapeVal.toLowerCase()
    )?.id;
    const colorVal = color.trim();
    const colorIdVal = colorOptions.find(
      (c) => c.name.trim().toLowerCase() === colorVal.toLowerCase()
    )?.id;
    const isCircular = isCircularType(shapeVal);
    const rateValueToSend = rateValue.trim();
    return {
      stateVal, townVal, countyName, isManuscriptSelected, shapeVal, typeVal,
      shapeIdVal, colorVal, colorIdVal, isCircular, rateValueToSend,
    };
  };

  // Everything in the form's own values that stops a send. It changes nothing
  // on the page, so the picture-only form (T145) can ask the same question
  // before it shows itself: a field it hides must not be what blocks a send.
  const entryProblems = (saveAsDraft: boolean, values = entryValues()) => {
    const { stateVal, townVal, isManuscriptSelected, shapeVal, typeVal, isCircular, rateValueToSend } = values;
    const errors: typeof fieldErrors = {};
    if (!saveAsDraft) {
      if (!typeVal) {
        errors.markingType = "Marking type is required";
      }
      if (!stateVal) {
        errors.state = "State is required";
      }
      if (!townVal) {
        errors.town = "Town/City is required";
      } else if (/[0-9]/.test(townVal)) {
        errors.town = "Town/City must contain only letters and spaces";
      }
      if (!isManuscriptSelected && !shapeVal) {
        errors.shape = "Shape is required when Manuscript is No";
      }
      if (!inscriptionText.trim()) {
        errors.inscriptionText = `${inscriptionLabel} is required`;
      }
      if (isRatemark && !rateValue.trim()) {
        errors.rateValue = "Rate Value is required for Ratemarks";
      } else if (showRateValueField && rateValueToSend && !/^\d+(?:\.\d{1,2})?$/.test(rateValueToSend)) {
        errors.rateValue = rateValueValidationError(brand.rateUnit);
      }

      // At least one image must accompany every new entry. A marking edit
      // keeps the marking's current images, so it may add none.
      if (!isMarkingEditAction && gallery.length === 0 && !noMarkingImage) {
        errors.images = "Add at least one image or confirm no image is available";
      }

      // Dimensions: only validated for handstamped markings. Manuscript markings
      // have no measurable shape, so we skip the check (and the fields are hidden).
      if (!isManuscriptSelected) {
        const effectiveHeight = isCircular ? widthMm : heightMm;
        const mmErr = validateMmPair(widthMm, effectiveHeight);
        if (mmErr.width) errors.widthMm = mmErr.width;
        if (mmErr.height && !isCircular) errors.heightMm = mmErr.height;
      }
    } else {
      // Drafts still require a state so the backend can map them to a
      // Collection, but other fields may be incomplete.
      if (!stateVal) {
        errors.state = "State is required to save a draft";
      }
    }

    // Final editor submissions require each visible boundary date to be known
    // or explicitly unknown. Drafts stay permissive, but typed draft values are
    // still checked for shape.
    const shouldValidateBoundaryDates = !saveAsDraft && showRecordedDateRange;
    const erdChanged = partialDateKey(erd) !== partialDateKey(erdBaseline);
    const lrdChanged = partialDateKey(lrd) !== partialDateKey(lrdBaseline);
    const erdValidation =
      showRecordedDateRange && (shouldValidateBoundaryDates || partialDateHasValue(erd) || erdChanged)
        ? validatePartialDate(erd)
        : null;
    const lrdValidation =
      showRecordedDateRange && (shouldValidateBoundaryDates || partialDateHasValue(lrd) || lrdChanged)
        ? validatePartialDate(lrd)
        : null;
    if (erdValidation?.ok === false) {
      errors.erd = erdValidation.error;
    }
    if (lrdValidation?.ok === false) {
      errors.lrd = lrdValidation.error;
    }
    if (
      erdValidation?.ok === true &&
      lrdValidation?.ok === true &&
      erdValidation.value.legacyDate &&
      lrdValidation.value.legacyDate &&
      erdValidation.value.legacyDate > lrdValidation.value.legacyDate
    ) {
      errors.lrd = "Latest date must be on or after the earliest date";
    }

    const referenceDetailErrors: Record<number, ReferenceDetailFieldErrors> = {};
    for (const work of selectedReferenceWorks) {
      const detail = referenceDetailsById[work.id];
      if (!detail) continue;
      const catalogNum = (detail.catalogNumber ?? "").trim();
      const page = detail.pageNumber.trim();
      const citationUrl = detail.citationUrl.trim();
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

    // Trello T37: the Cover submitted with this marking follows the Cover
    // form's three rules at final submit; a draft may be incomplete.
    const nextPendingCoverErrors: PendingCoverErrors = {};
    if (showPendingCoverSection && pendingCoverOn && !saveAsDraft) {
      if (!pendingCoverFields.type.trim()) {
        nextPendingCoverErrors.type = "Cover type is required";
      }
      const pcDate = pendingCoverFields.date;
      if (!pcDate.unknown) {
        if (!pcDate.year.trim() && !pcDate.month.trim() && !pcDate.day.trim()) {
          nextPendingCoverErrors.date = "Add a cover date or mark it unknown";
        } else {
          const parsed = validatePartialDate(pcDate);
          if (parsed.ok === false) nextPendingCoverErrors.date = parsed.error;
        }
      }
      if (pendingCoverFiles.length + pendingCoverSavedImages.length === 0 && !pendingCoverFields.noImage) {
        nextPendingCoverErrors.images = "Add at least one cover image or confirm no image is available";
      }
    }
    return { errors, referenceDetailErrors, pendingCoverErrors: nextPendingCoverErrors };
  };

  // Trello T145: may the picture-only form be shown? It waits for the Marking,
  // for the option lists whose arrival makes the form fill itself in again, and
  // for the check on the person's waiting submissions. Any "no" shows the whole form.
  const addPictureLoading =
    addPictureQuiet &&
    !recordError &&
    (loadingRecord ||
      loadingShapes ||
      (catalogOptionsLoading && dateFormatOptions.length === 0) ||
      ownWaitingChange.state === "loading");
  const addPictureRestated = readRestatedListingValues(addPictureListing, regionLabel);
  const addPictureDecision = ((): AddPictureFallback | null => {
    if (!addPictureQuiet || addPictureLoading || recordError) return null;
    if (currentMarkingImages.length > 0) return { reason: "has-picture" };
    if (ownWaitingChange.state === "found") return { reason: "waiting-change" };
    if (ownWaitingChange.state !== "clear") return { reason: "check-failed" };
    const missing = [
      ...addPictureRestated.missing,
      // Approval gives a Marking the code its submission carries, or a new one
      // when it carries none (catalog_codes.final_code_for_submission). An
      // editor's send restates the listing's code; with none to restate,
      // approving would assign one, which is more than a picture.
      ...(canEditCatalogCode && addPictureRestated.values?.code === "" ? ["a Catalog Marking code"] : []),
    ];
    if (missing.length > 0) return { reason: "needs-field", detail: `${missing.join("; ")}.` };
    // A send failed on something this short form does not show (the server
    // said so): the whole form has the field the message points at.
    if (formProblems.shown && summaryProblems.some((problem) => problem.targetId !== MARKING_IMAGES_TARGET)) {
      return { reason: "send-problem" };
    }
    return null;
  })();
  const addPictureDecisionReason = addPictureDecision?.reason ?? null;
  const addPictureDecisionDetail = addPictureDecision?.detail;
  useEffect(() => {
    if (addPictureDecisionReason) {
      setAddPictureFallback({ reason: addPictureDecisionReason, detail: addPictureDecisionDetail });
    }
  }, [addPictureDecisionReason, addPictureDecisionDetail]);
  // The reason in effect on this render, before the effect above has kept it.
  const addPictureWholeForm = addPictureRequested ? addPictureFallback ?? addPictureDecision : null;
  // The picture-only form is on screen.
  const addPictureMode = addPictureQuiet && !addPictureLoading && !recordError && addPictureDecision === null;
  const showWholeFormInstead = () => {
    setAddPictureFallback({ reason: "chosen" });
    // "Choose at least one picture" is the short form's rule; an edit on the whole form may add none.
    setFieldErrors((prev) => (prev.images ? { ...prev, images: undefined } : prev));
  };
  // What names the listing on the short form, read from the prefilled fields.
  const addPictureRegion =
    stateOptions.find((opt) => opt.value === state.trim() || opt.abbrev === state.trim())?.label ?? state.trim();
  const addPicturePlace = [town.trim(), addPictureRegion].filter(Boolean).join(", ");
  const addPictureTypeLabel =
    MARKING_TYPE_OPTIONS.find((opt) => opt.value === normalizedMarkingType)?.label ?? "Marking";
  const openedDraftForAddPicture =
    (location.state as Record<string, unknown> | null)?.[ADD_PICTURE_OPENED_DRAFT_KEY] === true;
  // The button that was pressed is gone; the sentence that replaces it takes focus.
  const addPictureChoseWholeForm = addPictureFallback?.reason === "chosen";
  useEffect(() => {
    if (addPictureChoseWholeForm) addPictureNoticeRef.current?.focus();
  }, [addPictureChoseWholeForm]);

  const sendEntry = async (saveAsDraft: boolean, approve: boolean) => {
    formProblems.clear();
    // The short form's request (T145): what the listing holds, restated, and the picture.
    const pictureOnly = addPictureMode && !saveAsDraft ? addPictureRestated.values : null;
    // The short form sends no citation, so the state of the list is not its concern.
    if (citationsProblem && !pictureOnly) {
      // Listed from `citationsProblem` itself, so the line leaves once the works load.
      formProblems.show();
      return;
    }

    if (!user) {
      formProblems.show({
        notice: { title: "Sign in required", description: "Please sign in to submit entries." },
      });
      return;
    }

    const values = entryValues();
    const {
      stateVal, townVal, countyName, isManuscriptSelected, shapeVal, typeVal,
      shapeIdVal, colorVal, colorIdVal, rateValueToSend,
    } = values;
    const {
      errors, referenceDetailErrors, pendingCoverErrors: nextPendingCoverErrors,
    }: ReturnType<typeof entryProblems> = pictureOnly
      // None of the whole form's fields is sent, so none of its rules applies; a picture is the one thing needed.
      ? {
          errors: gallery.length === 0 ? { images: ADD_PICTURE_COPY.pictureRequired } : {},
          referenceDetailErrors: {},
          pendingCoverErrors: {},
        }
      : entryProblems(saveAsDraft, values);
    setReferenceDetailErrorsById(referenceDetailErrors);
    setPendingCoverErrors(nextPendingCoverErrors);
    // Every problem is listed at once, at the top of the form, each one a link
    // to its field (Trello T136). Before, the form stopped at the first group
    // and said the rest only in a toast.
    const referenceDetailsBlock = !saveAsDraft && Object.keys(referenceDetailErrors).length > 0;
    if (
      Object.keys(errors).length > 0 ||
      Object.keys(nextPendingCoverErrors).length > 0 ||
      referenceDetailsBlock
    ) {
      setFieldErrors(errors);
      formProblems.show();
      return;
    }

    const referenceWorkIdsToSend = selectedReferenceWorks.map((work) => work.id);
    const referenceWorkDetailsToSend: ReferenceDetailPayload[] = selectedReferenceWorks.map((work) => {
      const detail = referenceDetailsById[work.id];
      return {
        reference_work_id: work.id,
        ...(detail?.catalogNumber?.trim() ? { catalog_number: detail.catalogNumber.trim() } : {}),
        page_number: detail?.pageNumber?.trim() || undefined,
        url: detail?.citationUrl?.trim() || undefined,
      };
    });
    // Derive the ordered submission arrays from the combined gallery, in display
    // order: new-upload files + their positional tracing tags, plus an
    // image_order token per image ("__new__" for an upload, else the existing
    // image's key). The backend rebuilds the saved metas list in this order so
    // display_order at approval matches the on-screen order (index 0 = default).
    const allImageFiles: File[] = [];
    const orderedNewTags: string[] = [];
    const orderedNewDescriptions: string[] = [];
    const imageOrder: string[] = [];
    for (const item of gallery) {
      if (item.kind === "new") {
        allImageFiles.push(item.file);
        orderedNewTags.push(tracingToTag(item.tracing));
        orderedNewDescriptions.push(item.description.trim());
        imageOrder.push("__new__");
      } else {
        imageOrder.push(item.url);
      }
    }
    // existing_image_tags: {url: "tracing"|"photograph"} over kept existing
    // images. Emitted for every kept image (not just tracings) so unchecking
    // Tracing flips the value back to photograph.
    const existingTagMapEntries = gallery
      .filter((item) => item.kind === "existing")
      .map((item) => [item.url, tracingToTag(item.tracing)] as const);
    // Changed captions of images saved with a resumed draft (T87), by URL.
    const changedSavedCaptions: Record<string, string> = {};
    for (const item of gallery) {
      if (item.kind !== "existing") continue;
      const caption = (item.description ?? "").trim();
      if (caption !== (item.savedDescription ?? "").trim()) changedSavedCaptions[item.url] = caption;
    }
    const sendSavedCaptions = isEditSubmission && Object.keys(changedSavedCaptions).length > 0;
    if (oversizedPictureProblem) {
      // Listed from `oversizedPictureProblem` itself, so the line leaves with the picture.
      formProblems.show();
      return;
    }

    try {
      let body: SubmissionFormData | SubmissionRequest;

      const derivedIsCircular = isCircularType(shapeVal);
      const widthToSend = widthMm.trim();
      const heightToSend = (derivedIsCircular ? widthMm : heightMm).trim();
      // Resolve the active date_fmt code (e.g. "MD", "YMD") from the
      // multi-select state. The picker stores DateFormatOption.id; the
      // backend wants the string code, which lives on .description.
      const dateFmtCode = (() => {
        const id = dateFormatIds[0];
        if (!id) return "";
        const opt = dateFormatOptions.find((o) => String(o.id) === String(id));
        return opt ? String(opt.description ?? "").trim() : "";
      })();
      const inscriptionToSend = inscriptionText.trim();
      let catalogCodeToSend = catalogCode.trim();
      if (canEditCatalogCode && !catalogCodeToSend && !pictureOnly) {
        catalogCodeToSend = await fetchCatalogCodeSuggestion(true);
        if (!catalogCodeToSend) {
          return;
        }
      }

      // ERD/LRD: send a boundary only when it has date information and differs
      // from the value prefilled on edit. The backend sync is additive (never
      // deletes), so an unchanged or cleared field is a no-op and existing
      // catalog dates are preserved.
      const markingDateToSend = (
        value: PartialDateInput,
        baseline: PartialDateInput,
      ): PartialDateValue | null => {
        if (!partialDateHasValue(value)) return null;
        if (partialDateKey(value) === partialDateKey(baseline)) return null;
        const parsed = validatePartialDate(value);
        if (!parsed.ok) return null;
        return parsed.value;
      };
      const erdToSend = showRecordedDateRange ? markingDateToSend(erd, erdBaseline) : null;
      const lrdToSend = showRecordedDateRange ? markingDateToSend(lrd, lrdBaseline) : null;
      const datesToSend = newMarkingDates.map((date) => ({
        date_year: date.dateYear, date_month: date.dateMonth, date_day: date.dateDay,
      }));

      const sendPendingCover = showPendingCoverSection && pendingCoverOn;
      // A send is big enough to report progress only when a picture file is
      // in it; an edit or a Cover section with no new picture is still sent
      // as form data, but there is nothing to wait for.
      const carriesPictures = allImageFiles.length > 0 || (sendPendingCover && pendingCoverFiles.length > 0);
      const dropPendingCover = showPendingCoverSection && !pendingCoverOn && isEditSubmission;
      // The new pictures, with their tags, captions and order, and the note
      // for the editor: the same keys from the short form and the whole one.
      const appendPicturesAndComment = (form: SubmissionFormData) => {
        for (const file of allImageFiles) {
          form.append("marking_image", file, file.name);
        }
        form.append("marking_image_tags", JSON.stringify(orderedNewTags));
        if (orderedNewDescriptions.some(Boolean)) {
          form.append("marking_image_descriptions", JSON.stringify(orderedNewDescriptions));
        }
        if (imageOrder.length > 0) {
          form.append("image_order", JSON.stringify(imageOrder));
        }
        const trimmedComment = contributorComment.trim();
        if (trimmedComment) {
          form.append("contributor_comment", trimmedComment);
          form.append("comment_for_editor", trimmedComment);
        }
      };
      if (pictureOnly && editMarkingId != null) {
        // Trello T145. Approval merges an edit into the Marking: a key the
        // edit never mentions keeps its stored value, and "" clears it
        // (submission_apply._apply_marking_edit). So this names only what the
        // server makes every edit restate, as the listing holds it, and adds
        // the pictures; shape, colour, sizes, rate, date format, impression,
        // description, county, citations and dates are left out and so kept.
        const form = new SubmissionFormData();
        form.append("edit_marking_id", String(editMarkingId));
        form.append("state", pictureOnly.state);
        form.append("town", pictureOnly.town);
        form.append("type", pictureOnly.type);
        form.append("inscription_txt", pictureOnly.inscription_txt);
        form.append("is_manuscript", String(pictureOnly.is_manuscript));
        // An editor's send restates the code too: with none in the edit,
        // approval gives the Marking a new one (final_code_for_submission).
        // The server drops this key from anyone who is not a reviewer.
        if (canEditCatalogCode) form.append("catalog_code", pictureOnly.code);
        appendPicturesAndComment(form);
        body = form;
      } else if (allImageFiles.length > 0 || isEditMarking || sendPendingCover) {
        const form = new SubmissionFormData();
        if (isStateEditor && !isMarkingEditAction) {
          form.append("marking_dates_seen", JSON.stringify(datesToSend));
        }
        if (isEditSubmission && editSubmissionId != null) {
          form.append("edit_submission_id", String(editSubmissionId));
        }
        if (isEditMarking && editMarkingId != null) {
          form.append("edit_marking_id", String(editMarkingId));
        }
        if (saveAsDraft) {
          form.append("save_as_draft", "true");
          if (isEditMarking && markingModifiedAtBaseline) {
            form.append("marking_modified_at_baseline", markingModifiedAtBaseline);
          }
        }
        if (selectedPostOfficeId != null) form.append("post_office_id", String(selectedPostOfficeId));
        form.append("state", stateVal);
        form.append("town", townVal);
        // T70: always present; "" means the submission says nothing about the county.
        form.append("county_id", countyId);
        form.append("county", countyName);
        form.append("county_proposed", countyProposed.trim());
        if (typeVal) form.append("type", typeVal);
        if (!isManuscriptSelected) form.append("shape", shapeVal);
        if (!isManuscriptSelected && shapeIdVal != null) form.append("shape_id", String(shapeIdVal));
        if (colorIdVal != null) form.append("color_id", String(colorIdVal));
        form.append("color", colorVal);
        // Approval merges rather than replaces (RFC 7396), so an omitted key
        // means "leave this alone" -- which makes an omitted key the wrong way
        // to say "the contributor emptied this box". Send these unconditionally
        // and let "" carry the clear.
        form.append("width_mm", widthToSend);
        form.append("height_mm", heightToSend);
        form.append("is_manuscript", String(isManuscriptSelected));
        form.append("impression", isManuscriptSelected ? "" : impression.trim());
        if (!isManuscriptSelected) {
          form.append("is_irreg", String(isIrregular));
        }
        form.append("rate_val", showRateValueField ? rateValueToSend : "");
        form.append("desc", description.trim());
        if (canChangeSubmitterName) {
          form.append("display_submitter_name", String(displaySubmitterName));
        }
        if (canEditCatalogCode && catalogCodeToSend) {
          form.append("catalog_code", catalogCodeToSend);
        }
        if (inscriptionToSend) form.append("inscription_txt", inscriptionToSend);
        appendSubmissionCitations(form, referenceWorkIdsToSend, referenceWorkDetailsToSend);
        // Both spellings carry the same value on purpose: the backend's
        // _resolve_lettering accepts either, and older payloads use the other
        // one. Do not "clean up" to a single key without changing
        // _LETTERING_KEYS in common/submission_apply.py first.
        const letteringToSend = isManuscriptSelected ? "" : letteringId || "";
        form.append("lettering_style_id", letteringToSend);
        form.append("lettering_id", letteringToSend);
        form.append("date_fmt", showDateFormatField ? dateFmtCode : "");
        // ERD/LRD are editor-only (issue #27): never send them from a
        // non-editor, even if stale state lingers. The server also strips them.
        if (isStateEditor && erdToSend) {
          appendMarkingBoundaryDate(form, "marking_erd", erdToSend);
        }
        if (isStateEditor && lrdToSend) {
          appendMarkingBoundaryDate(form, "marking_lrd", lrdToSend);
        }
        appendPicturesAndComment(form);
        if ((isEditMarking || isEditSubmission) && removedExistingImageKeys.length > 0) {
          form.append("removed_existing_image_keys", JSON.stringify(removedExistingImageKeys));
        }
        if (noMarkingImage) {
          form.append("no_marking_image", "true");
        }
        if (sendPendingCover) {
          form.append(
            "pending_cover",
            JSON.stringify({
              type: pendingCoverFields.type.trim().toUpperCase(),
              cover_date_unknown: pendingCoverFields.date.unknown,
              cover_date_year: pendingCoverFields.date.year.trim(),
              cover_date_month: pendingCoverFields.date.month.trim(),
              cover_date_day: pendingCoverFields.date.day.trim(),
              is_institutional: pendingCoverFields.isInstitutional,
              is_backstamp: pendingCoverFields.isBackstamp,
              description: pendingCoverFields.description.trim(),
              no_cover_image: pendingCoverFields.noImage,
            } satisfies PendingCoverSubmission),
          );
          for (const file of pendingCoverFiles) {
            form.append("pending_cover_image", file, file.name);
          }
          // Positional over the pending_cover_image files above, e.g.
          // ["Front", "", "Back"]; omitted when no new cover image has a caption.
          const coverCaptions = pendingCoverFiles.map((file) => (pendingCoverFileCaptions.get(file) ?? "").trim());
          if (coverCaptions.some((c) => c.length > 0)) {
            form.append("pending_cover_image_descriptions", JSON.stringify(coverCaptions));
          }
          // Changed captions of cover images saved with this draft, keyed by
          // storage filename, e.g. {"ny/abc.jpg": "Back"}; "" clears one.
          const changedCoverCaptions: Record<string, string> = {};
          for (const img of pendingCoverSavedImages) {
            const caption = img.description.trim();
            if (caption !== img.savedDescription.trim()) changedCoverCaptions[img.key] = caption;
          }
          if (Object.keys(changedCoverCaptions).length > 0) {
            form.append("pending_cover_existing_image_descriptions", JSON.stringify(changedCoverCaptions));
          }
          if (pendingCoverRemovedKeys.length > 0) {
            form.append("pending_cover_removed_image_keys", JSON.stringify(pendingCoverRemovedKeys));
          }
        } else if (dropPendingCover) {
          form.append("drop_pending_cover", "true");
        }
        if (isEditMarking && existingTagMapEntries.length > 0) {
          const existingTagMap: Record<string, UploadedImageTag> =
            Object.fromEntries(existingTagMapEntries);
          form.append("existing_image_tags", JSON.stringify(existingTagMap));
        }
        if (sendSavedCaptions) {
          form.append("existing_image_descriptions", JSON.stringify(changedSavedCaptions));
        }
        body = form;
        // Do not set Content-Type so browser sets multipart/form-data with boundary
      } else {
        const trimmedComment = contributorComment.trim();
        const existingTagMap: Record<string, UploadedImageTag> =
          Object.fromEntries(existingTagMapEntries);
        body = {
          ...(isStateEditor && !isMarkingEditAction ? { marking_dates_seen: datesToSend } : {}),
          ...(isEditSubmission && editSubmissionId != null
            ? { edit_submission_id: editSubmissionId }
            : {}),
          ...(isEditMarking && editMarkingId != null
            ? { edit_marking_id: editMarkingId }
            : {}),
          post_office_id: selectedPostOfficeId ?? undefined,
          state: stateVal,
          town: townVal,
          county_id: countyId,
          county: countyName,
          county_proposed: countyProposed.trim(),
          type: typeVal || undefined,
          shape: isManuscriptSelected ? null : shapeVal,
          shape_id: isManuscriptSelected ? null : shapeIdVal ?? null,
          color_id: colorIdVal ?? undefined,
          color: colorVal,
          // Approval merges rather than replaces (RFC 7396), so an omitted key
          // means "leave this alone" -- which makes an omitted key the wrong
          // way to say "the contributor emptied this box". These are always
          // present, and "" carries the clear. `undefined` would be dropped by
          // JSON.stringify and read as silence.
          width_mm: widthToSend,
          height_mm: heightToSend,
          is_manuscript: isManuscriptSelected,
          is_irreg: isManuscriptSelected ? null : isIrregular,
          impression: isManuscriptSelected ? null : impression.trim(),
          // "" when the rate field is not shown is deliberate, not an
          // oversight: the field is hidden because this marking type carries
          // no rate, so a rate left over from a previous type should clear.
          rate_val: showRateValueField ? rateValueToSend : "",
          desc: description.trim(),
          ...(canChangeSubmitterName ? { display_submitter_name: displaySubmitterName } : {}),
          ...(canEditCatalogCode && catalogCodeToSend
            ? { catalog_code: catalogCodeToSend }
            : {}),
          inscription_txt: inscriptionToSend || undefined,
          // An empty list is a real instruction ("remove every citation"), so
          // it has to be sent rather than collapsed to undefined.
          reference_work_ids: referenceWorkIdsToSend,
          reference_work_details: referenceWorkDetailsToSend,
          lettering_style_id: isManuscriptSelected || !letteringId ? null : Number(letteringId),
          lettering_id: isManuscriptSelected || !letteringId ? null : Number(letteringId),
          date_fmt: showDateFormatField ? dateFmtCode : "",
          ...(isStateEditor && erdToSend
            ? markingBoundaryDatePayload("marking_erd", erdToSend)
            : {}),
          ...(isStateEditor && lrdToSend
            ? markingBoundaryDatePayload("marking_lrd", lrdToSend)
            : {}),
          marking_image_tags: orderedNewTags,
          ...(noMarkingImage ? { no_marking_image: true } : {}),
          ...(imageOrder.length > 0 ? { image_order: imageOrder } : {}),
          ...(trimmedComment
            ? { contributor_comment: trimmedComment, comment_for_editor: trimmedComment }
            : {}),
          ...((isEditMarking || isEditSubmission) && removedExistingImageKeys.length > 0
            ? { removed_existing_image_keys: removedExistingImageKeys }
            : {}),
          ...(isEditMarking && Object.keys(existingTagMap).length > 0
            ? { existing_image_tags: existingTagMap }
            : {}),
          ...(sendSavedCaptions ? { existing_image_descriptions: changedSavedCaptions } : {}),
          ...(saveAsDraft ? { save_as_draft: true } : {}),
          ...(saveAsDraft && isEditMarking && markingModifiedAtBaseline
            ? { marking_modified_at_baseline: markingModifiedAtBaseline }
            : {}),
          // The section is off (a resumed draft may still hold a cover): clear it.
          ...(dropPendingCover ? { drop_pending_cover: true } : {}),
        };
      }

      const result = await (carriesPictures
        ? createSubmission(body, { onUploadProgress: setUploadPercent })
        : createSubmission(body)
      ).finally(() => setUploadPercent(null));
      // Saved on the server: each navigation below must not ask about unsaved
      // input. Leaving is allowed right before navigating (not here), so the
      // catch below can protect the input again if a later step throws.
      const leaveTo = (to: To, options?: NavigateOptions) => {
        unsavedGuard.allowLeaving();
        navigate(to, options);
      };

      if (approve && !saveAsDraft) {
        // Collapse-on-create may return a different id than the one edited.
        const submittedId = result.submissionId ?? editSubmissionId;
        const outcome = submittedId != null
          ? await approveSubmittedEntry(submittedId)
          : { status: "not_approved" as const, error: "The server did not return a submission id." };
        if (outcome.status === "approved") {
          const markingId = outcome.result.markingId;
          // A Cover sent with a new Marking becomes its own pending
          // submission on approval and still needs its own review
          // (DECISIONS.md "Submit A Marking And Its Cover Together, Approve Each").
          const coverSubmissionId = outcome.result.pendingCoverSubmissionId;
          toast({
            title: "Submitted and approved",
            description: coverSubmissionId != null
              ? "The Marking is published. Its Cover is a separate submission waiting in the review queue."
              : "The Marking is approved and published to the site.",
            action: coverSubmissionId != null ? (
              <ToastAction
                altText="Review the Cover submission created with this marking"
                onClick={() => navigate(`/submission/${coverSubmissionId}`)}
              >
                Review the Cover
              </ToastAction>
            ) : undefined,
          });
          // Land on the published record. Without a marking id, fall through
          // to the same navigation "Submit for Review" uses.
          if (markingId != null) {
            leaveTo(`/record/${markingId}`);
            return;
          }
        } else {
          // The submission exists and is pending; say so and navigate as a
          // plain submit would, so the editor can approve it from the queue.
          toast(
            outcome.uncertain
              ? { ...APPROVAL_UNCERTAIN_NOTICE, variant: "destructive" }
              : {
                  title: "Submitted, but not approved",
                  description: `It is waiting in the review queue. ${outcome.error}`,
                  variant: "destructive",
                },
          );
        }
      } else if (saveAsDraft || isStateEditor) {
        // Editors and admins keep the toast and the navigation below (issues.md
        // #175: an edit started from the catalog returns there after review).
        toast({
          title: saveAsDraft ? "Draft saved" : copy.toastTitle,
          description: saveAsDraft
            ? "Your draft has been saved. You can find it under My Submissions on your dashboard."
            : copy.toastBody,
        });
      } else {
        // Card C6 (contributors only): a page that says what was sent, what
        // happens next and where to follow it, in place of a toast and a trip
        // back to the start page. Replace, so Back leads to where the person
        // came from, not to the emptied form.
        const typeLabel = MARKING_TYPE_OPTIONS.find((opt) => opt.value === typeVal)?.label ?? "Marking";
        const regionName =
          stateOptions.find((opt) => opt.value === stateVal || opt.abbrev === stateVal)?.label ?? stateVal;
        const sent: SubmissionSentSummary = {
          subject: "marking",
          change: isMarkingEditAction ? "edit" : isEditSubmission && !isResumingDraft ? "resubmit" : "new",
          what: [
            inscriptionText.trim() ? `${typeLabel} "${inscriptionText.trim()}"` : typeLabel,
            townVal,
            regionName,
          ].filter(Boolean).join(", "),
          regionName,
          pictureCount: gallery.length,
          withCover: showPendingCoverSection && pendingCoverOn,
          submissionId: result.submissionId ?? editSubmissionId,
          ...(isMarkingEditAction && (editMarkingId ?? resumedEditMarkingId) != null
            ? { nextHref: `/record/${editMarkingId ?? resumedEditMarkingId}`, nextLabel: "Back to this Marking" }
            : { nextHref: "/contribute", nextLabel: "Submit another Marking" }),
        };
        leaveTo("/contribute", { replace: true, state: { [SENT_STATE_KEY]: sent } });
        return;
      }

      if (saveAsDraft) {
        leaveTo(dashboardHrefForTab("submissions"));
        return;
      }

      if (isEditSubmission) {
        const returnedId = result.submissionId ?? editSubmissionId;
        if (returnedId != null) {
          leaveTo(`/submission/${returnedId}`, { state: { fromDashboard: true } });
          return;
        }
      }

      if (isEditMarking) {
        const fromDashboard = (location.state as Record<string, unknown> | null)?.fromDashboard;
        const fromDashboardDirect = (location.state as Record<string, unknown> | null)?.fromDashboardDirect;
        const fromDashboardViaDetail = (location.state as Record<string, unknown> | null)?.fromDashboardViaDetail;
        const fromSearch = (location.state as Record<string, unknown> | null)?.fromSearch;
        if (result.submissionId != null) {
          // issues.md 175: an edit started from the catalog returns there after
          // the editor's decision. `?from=` is what the review screen reads.
          const path = `/submission/${result.submissionId}`;
          leaveTo(fromSearch ? withReturnTo(path, catalogHref()) : path, {
            state: { fromDashboard: true },
          });
        } else if (fromDashboardDirect || fromDashboard || fromDashboardViaDetail) {
          // Issue #87: back to the dashboard view they left, filters intact.
          leaveTo(dashboardHref());
        } else if (fromSearch) {
          // Same as the dashboard branch above, for the catalog: restore the
          // filtered view they were browsing rather than a bare catalog.
          leaveTo(catalogHref());
        } else {
          leaveTo(dashboardHref());
        }
        return;
      }

      // New-marking submit: return the user to wherever they came from
      // (Dashboard, Search, Index, etc.) so the post-submit landing is the
      // page that launched the contribute flow rather than an empty form.
      // Fall back to /dashboard when there is no prior history entry
      // (e.g. user opened /contribute directly).
      const navState = (location.state || {}) as Record<string, unknown>;
      const fromPath = typeof navState.from === "string" ? (navState.from as string) : "";
      if (fromPath) {
        leaveTo(fromPath);
      } else if (window.history.length > 1) {
        unsavedGuard.allowLeaving();
        navigate(-1);
      } else {
        leaveTo(dashboardHref());
      }
      return;
    } catch (err: unknown) {
      // Nothing navigated: protect the input again.
      unsavedGuard.blockLeaving();
      if ((err as { status?: number })?.status === 413) {
        formProblems.show({
          extra: [{
            targetId: MARKING_IMAGES_TARGET,
            about: "pictures",
            message: `A picture is too large for the server to accept. Please use pictures under ${MAX_IMAGE_SIZE_MB}MB; if yours already is, try a smaller file.`,
          }],
        });
        return;
      }
      if (isUncertainWrite(err)) {
        formProblems.show({ notice: SEND_UNCERTAIN_NOTICE });
        return;
      }
      // What the server said about a field goes beside that field and into the
      // list; anything else is one sentence at the top.
      const { mapped, unknown } = sortServerFieldErrors(err, MARKING_SERVER_FIELDS);
      const { referenceWorks: citationsMessage, ...fieldMessages } = mapped;
      const hasFieldErrors = Object.keys(fieldMessages).length > 0;
      if (hasFieldErrors) setFieldErrors((prev) => ({ ...prev, ...fieldMessages }));
      const extra: FormProblem[] = citationsMessage
        ? [{ targetId: REFERENCE_WORKS_TARGET, about: "citations", message: `Reference Works: ${citationsMessage}` }]
        : [];
      const placed = hasFieldErrors || extra.length > 0;
      formProblems.show({
        extra,
        // Something about a field this form does not have, or about no field at all.
        ...(placed && unknown.length === 0
          ? {}
          : {
              notice: {
                title: saveAsDraft ? "The draft was not saved" : "The submission was not sent",
                description:
                  unknown.length > 0
                    ? unknown.join(" ")
                    : err instanceof Error
                      ? err.message
                      : "Could not submit. Try again.",
              },
            }),
      });
    }
  };

  // Every send button comes through here, so a second click or a second key
  // press while one send is going does nothing.
  const handleSubmit = (
    e: FormEvent<HTMLFormElement> | MouseEvent<HTMLButtonElement>,
    saveAsDraft: boolean,
    approve = false,
  ) => {
    e.preventDefault();
    if (sendIsRunning()) return;
    setSendAction(sendActionFor(saveAsDraft, approve));
    void runSend(() => sendEntry(saveAsDraft, approve));
  };

  // Discarding or deleting the draft being edited writes to that same draft,
  // so both take the send lock: neither can start while a save or submit is
  // going, and no save or submit can start while one of them is. The question
  // comes first and the lock is taken on "yes", so the buttons are not shown
  // as busy while the person is still deciding.
  const discardDraftAndStartFresh = async () => {
    if (editSubmissionId == null || resumedEditMarkingId == null || sendIsRunning()) return;
    const ok = await askFirst({
      title: "Discard this draft and start over?",
      description:
        "Your saved draft is deleted, and the form starts again from the Marking as it is in the catalog. " +
        "This cannot be undone.",
      confirmLabel: "Discard draft",
      cancelLabel: "Keep draft",
    });
    if (!ok) return;
    await runSend(async () => {
      setDiscardingDraft(true);
      try {
        await createSubmission({
          edit_submission_id: editSubmissionId,
          abandon_draft: true,
        });
        unsavedGuard.allowLeaving();
        navigate(`/edit/${resumedEditMarkingId}`, { replace: true });
      } catch (err: unknown) {
        formProblems.show({
          notice: {
            title: "Could not discard draft",
            description: err instanceof Error ? err.message : "Try again.",
          },
        });
      } finally {
        setDiscardingDraft(false);
      }
    });
  };

  const deleteDraft = async () => {
    if (editSubmissionId == null || sendIsRunning()) return;
    const ok = await askFirst({
      title: "Delete this draft?",
      description: "The draft and everything entered in it are removed. This cannot be undone.",
      confirmLabel: "Delete draft",
      cancelLabel: "Keep draft",
    });
    if (!ok) return;
    await runSend(async () => {
      setDeletingDraft(true);
      try {
        await deleteOwnSubmission(editSubmissionId);
        toast({ title: "Draft deleted" });
        unsavedGuard.allowLeaving();
        navigate(dashboardHref());
      } catch (err: unknown) {
        formProblems.show({
          notice: {
            title: "Could not delete draft",
            description: err instanceof Error ? err.message : "Try again.",
          },
        });
        setDeletingDraft(false);
      }
    });
  };

  const effectiveShapeLabel = String(shape ?? "").trim();
  const isCircularShape = isCircularType(effectiveShapeLabel);

  // A keystroke or paste in a size box. Text that cannot be read without
  // guessing (two commas, or a comma with a point) leaves the box as it was
  // and says how to write it; anything else clears both size errors.
  const enterMm = (raw: string, setValue: (next: string) => void, field: "widthMm" | "heightMm") => {
    const next = sanitizeMmInput(raw);
    if (next == null) {
      setFieldErrors((prev) => ({ ...prev, [field]: MM_DECIMAL_MARK_MESSAGE }));
      return;
    }
    setValue(next);
    if (fieldErrors.widthMm || fieldErrors.heightMm) {
      setFieldErrors((prev) => ({ ...prev, widthMm: undefined, heightMm: undefined }));
    }
  };

  const renderImageUploader = (label: string, helperText: string, required = false) => {
    const inputRef = markingFileInputRef;
    const hasAnyImage = gallery.length > 0;
    const cropTarget = gallery.find(
      (g): g is Extract<MarkingGalleryItem, { kind: "new" }> =>
        g.kind === "new" && g.key === cropTargetKey,
    );
    const rotateTarget = gallery.find(
      (g): g is Extract<MarkingGalleryItem, { kind: "new" }> =>
        g.kind === "new" && g.key === rotateTargetKey,
    );
    const firstCoverLikeUploadKey = gallery.find(
      (g) => g.kind === "new" && coverLikeImageKeys.includes(g.key),
    )?.key;
    // On a marking edit the current images stay first, so a new upload can
    // never become the catalog Default from here.
    const currentImagesLead = isMarkingEditAction && currentMarkingImages.length > 0;
    const markingEditTargetId = isEditMarking ? editMarkingId : resumedEditMarkingId;
    // The button that opens the file picker speaks for the whole picture
    // field: its label, the accepted files, and any error.
    const pickerButtonAria = {
      "aria-invalid": (required && fieldErrors.images) || fieldErrors.imageTags ? (true as const) : undefined,
      "aria-describedby": [
        "marking-images-label",
        "marking-images-hint",
        required && fieldErrors.images && fieldErrorId("marking-images"),
        fieldErrors.imageTags && fieldErrorId("marking-image-tags"),
      ].filter(Boolean).join(" "),
    };
    return (
      <div className="space-y-2">
        {currentImagesLead && (
          <div className="space-y-2" data-testid="current-marking-images">
            <Label>Already on this marking</Label>
            <div className="flex flex-wrap gap-2">
              {currentMarkingImages.map((img, i) => (
                <figure key={img.url} className="w-24 rounded border bg-muted/30 overflow-hidden">
                  <img
                    src={img.url}
                    alt={`Current marking image ${i + 1}`}
                    className="w-full aspect-square object-contain"
                  />
                  <figcaption className="px-1 py-0.5 text-xs text-muted-foreground truncate">
                    {i === 0 ? "Default" : img.tracing ? "Tracing" : "Photograph"}
                  </figcaption>
                </figure>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">
              These stay as they are. New images you add below are placed after them.{" "}
              {isStateEditor && markingEditTargetId != null ? (
                <>
                  To remove, reorder or crop them, use the{" "}
                  <Link to={`/record/${markingEditTargetId}`} className="underline">
                    marking page
                  </Link>
                  .
                </>
              ) : (
                "To change one, ask a state editor."
              )}
            </p>
          </div>
        )}
        <Label id="marking-images-label">
          {label}
          {required ? <span className="text-destructive" aria-hidden="true"> *</span> : null}
          {required ? <span className="sr-only"> (required)</span> : null}
        </Label>
        <FieldError fieldId="marking-images" message={required ? fieldErrors.images : undefined} />
        <FieldError fieldId="marking-image-tags" message={fieldErrors.imageTags} />
        {refusedImages && (
          <p key={refusedImages.pick} role="alert" className="text-sm text-destructive">
            {refusedImages.message}
          </p>
        )}
        <input
          ref={inputRef}
          id="marking-images-input"
          type="file"
          accept={ALLOWED_IMAGE_TYPES.join(",")}
          multiple
          className="hidden"
          onChange={handleImageChange}
        />
        {/* The box only takes dropped files. It used to be one big button
            holding the captions, tick-boxes and picture buttons, so a click in
            any gap opened the file picker; the picker now opens from the real
            button inside it (WCAG 4.1.2: no control nested in a control). */}
        <div
          id="marking-images-zone"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const dropped = Array.from(e.dataTransfer.files);
            if (dropped.length) processImageFiles(dropped);
          }}
          className="border-2 border-dashed border-border rounded-lg p-3 sm:p-6 text-center"
        >
          {hasAnyImage ? (
            <div className="space-y-4">
              {/*
                One combined gallery: already-saved images and newly-uploaded
                files in a single ordered list. Move left / Move right reorder and
                "Use as main picture" moves one to the front; index 0 becomes the
                catalog Default (display_order=0 -- the Catalog Search thumbnail
                and the leading slide on the Record Detail gallery). The order is
                sent as image_order and applied at approval.
              */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {gallery.map((item, i) => {
                  const isCatalogDefault = i === 0 && !currentImagesLead;
                  const src = item.kind === "existing" ? item.url : item.previewUrl;
                  const caption =
                    item.kind === "existing"
                      ? isMarkingEditAction ? "Saved with draft" : "Current image"
                      : item.file.name || "New image";
                  return (
                    <div
                      key={item.key}
                      className="relative rounded border bg-muted/30 overflow-hidden"
                    >
                      {src ? (
                        <img
                          src={src}
                          alt={`${label} image ${i + 1}`}
                          className="w-full aspect-square object-contain max-h-32"
                        />
                      ) : (
                        <div className="w-full aspect-square max-h-32 flex items-center justify-center text-xs text-muted-foreground">
                          Loading...
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2 px-2 py-1">
                        <span className="text-xs text-muted-foreground truncate">{caption}</span>
                        {isCatalogDefault && (
                          <span className="text-xs uppercase font-semibold text-primary whitespace-nowrap">
                            Main picture
                          </span>
                        )}
                      </div>
                      <div className="px-2 pb-1">
                        <OpenFullSizeLink
                          file={item.kind === "new" ? item.file : undefined}
                          href={item.kind === "existing" ? item.url : undefined}
                        />
                      </div>
                      <ImageCaptionInput
                        id={`gallery-caption-${item.key}`}
                        value={item.description ?? ""}
                        onChange={(value) => setGalleryDescription(item.key, value)}
                      />
                      <div className="flex items-center gap-2 px-2 pb-2">
                        <input
                          id={`gallery-tracing-${item.key}`}
                          type="checkbox"
                          className="h-4 w-4 accent-primary cursor-pointer"
                          checked={item.tracing}
                          onChange={(e) => setGalleryTracingAt(i, e.target.checked)}
                        />
                        <Label
                          htmlFor={`gallery-tracing-${item.key}`}
                          className="text-xs cursor-pointer"
                        >
                          Tracing
                        </Label>
                      </div>
                      <div className="px-2 pb-2">
                        <PictureTileActions
                          position={i + 1}
                          isFirst={i === 0}
                          isLast={i === gallery.length - 1}
                          isMain={isCatalogDefault}
                          onMove={(offset) => moveGalleryBy(i, offset)}
                          onSetMain={currentImagesLead ? undefined : () => setGalleryDefault(i)}
                          onCrop={item.kind === "new" ? () => setCropTargetKey(item.key) : undefined}
                          onTurn={item.kind === "new" ? () => setRotateTargetKey(item.key) : undefined}
                          onRemove={() => removeGalleryAt(i)}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="text-sm text-muted-foreground">
                {currentImagesLead
                  ? "Use Move left and Move right to order your new images; "
                  : "The first picture in this list is the main picture, shown in Catalog Search. Use Move left, Move right or Use as main picture to change the order; "}
                check Tracing on hand-traced or computer-traced diagrams
                (everything else is treated as a photograph).
              </p>
              <Button
                id="marking-images-button"
                type="button"
                variant="outline"
                className="min-h-11"
                {...pickerButtonAria}
                onClick={() => inputRef.current?.click()}
              >
                Add more pictures
              </Button>
              <p id="marking-images-hint" className="text-sm text-muted-foreground">{PICTURE_PICKER_HINT}</p>
            </div>
          ) : (
            <>
              <Upload className="mx-auto h-10 w-10 text-muted-foreground mb-3" aria-hidden="true" />
              <Button
                id="marking-images-button"
                type="button"
                variant="outline"
                className="min-h-11 mb-2"
                {...pickerButtonAria}
                onClick={() => inputRef.current?.click()}
              >
                Choose pictures
              </Button>
              <p id="marking-images-hint" className="text-sm text-muted-foreground mb-2">{PICTURE_PICKER_HINT}</p>
              <p className="text-sm text-muted-foreground">{helperText}</p>
            </>
          )}
        </div>
        {!isMarkingEditAction && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={noMarkingImage}
              onCheckedChange={(v) => setNoMarkingImageChecked(v === true)}
              disabled={submitting}
            />
            No image is available to upload
          </label>
        )}
        <WrongImageKindWarning
          expected="MARKING"
          count={coverLikeImageCount}
          editing={isMarkingEditAction}
          action={firstCoverLikeUploadKey ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-auto min-h-11 whitespace-normal"
                onClick={() => setCropTargetKey(firstCoverLikeUploadKey)}
              >
                <Crop className="mr-1 h-3.5 w-3.5" />
                Crop to the marking
              </Button>
              {showPendingCoverSection && !pendingCoverOn && (
                <Button type="button" variant="outline" size="sm" onClick={enablePendingCover}>
                  {PENDING_COVER_SECTION.warningAction}
                </Button>
              )}
              {isMarkingEditAction && draftCoverTargetId != null && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={draftCoverSaving || submitting}
                  aria-busy={draftCoverSaving}
                  onClick={() => void makeDraftCoverFromUpload(firstCoverLikeUploadKey)}
                >
                  {draftCoverSaving && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
                  {DRAFT_COVER_FROM_EDIT.action}
                </Button>
              )}
            </div>
          ) : null}
        />
        {draftCoverProblem && (
          // Beside the pictures it concerns, and it stays until dismissed.
          <Alert className="mt-3" variant="destructive" role="alert" data-testid="draft-cover-problem">
            <AlertTitle>{draftCoverProblem.title}</AlertTitle>
            <AlertDescription>
              <p>{draftCoverProblem.body}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => setDraftCoverProblem(null)}
              >
                Dismiss
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {draftCoverNotice && (
          <Alert className="mt-3" role="status" data-testid="draft-cover-notice">
            <AlertTitle>{DRAFT_COVER_FROM_EDIT.savedTitle}</AlertTitle>
            <AlertDescription>
              <p>{DRAFT_COVER_FROM_EDIT.savedBody}</p>
              <Link
                className="mt-2 inline-block underline"
                to={`/record/${draftCoverNotice.markingId}/cover/new?edit=${draftCoverNotice.draftId}`}
                state={{ from: location.pathname + location.search }}
              >
                {DRAFT_COVER_FROM_EDIT.finish}
              </Link>
            </AlertDescription>
          </Alert>
        )}
        <LocalCropImageDialog
          open={cropTarget != null}
          onOpenChange={(open) => {
            if (!open) setCropTargetKey(null);
          }}
          file={cropTarget?.file ?? null}
          onCropped={(file) => {
            if (cropTarget) replaceGalleryFile(cropTarget.key, file);
          }}
        />
        <LocalRotateImageDialog
          open={rotateTarget != null}
          onOpenChange={(open) => {
            if (!open) setRotateTargetKey(null);
          }}
          file={rotateTarget?.file ?? null}
          onRotated={(file) => {
            if (rotateTarget) replaceGalleryFile(rotateTarget.key, file);
          }}
        />
        <LowResolutionImageWarning count={lowResolutionImageCount} />
      </div>
    );
  };

  const renderBoundaryDateFields = (
    title: string,
    baseId: string,
    value: PartialDateInput,
    setValue: (next: PartialDateInput) => void,
    error: string | undefined,
  ) => (
    <div id={baseId} className="space-y-2">
      {/* Names the three boxes below: two dates on one form are otherwise six
          boxes called only Month, Day and Year. */}
      <Label id={`${baseId}-label`} className="text-sm font-normal">{title}</Label>
      <PartialDateFields
        idPrefix={baseId}
        labelledBy={`${baseId}-label`}
        value={value}
        onChange={(next) => {
          setValue(next);
          setFieldErrors((prev) => ({ ...prev, erd: undefined, lrd: undefined }));
        }}
        disabled={submitting}
        error={error}
        showUnknown
      />
    </div>
  );


  // Card C7: a returned submission shows the editor's note above the first field.
  const reviewBanner = isEditSubmission ? (
    <CoverReviewBanner subject="marking" status={loadedSubmissionStatus} notes={loadedReviewNotes} />
  ) : null;

  // The form's fields, one value each, so the two layouts below (editors: the
  // full form; contributors: required fields first, the rest folded) share
  // one definition of every field.
  const markingTypeField = (
    <div className="space-y-2">
      <div className="flex items-center gap-1">
        <Label htmlFor="marking-type">
          Marking Type <span className="text-destructive" aria-hidden="true">*</span>
        </Label>
        <FieldHelp label="Marking Type">{MARKING_TYPE_HELP}</FieldHelp>
      </div>
      <Select
        value={markingType}
        onValueChange={(value) => {
          setMarkingType(value);
          if (fieldErrors.markingType) {
            setFieldErrors((prev) => ({ ...prev, markingType: undefined }));
          }
        }}
      >
        <SelectTrigger
          id="marking-type"
          aria-required="true"
          className={fieldErrors.markingType ? "border-destructive" : ""}
          {...fieldErrorProps("marking-type", fieldErrors.markingType)}
        >
          <SelectValue placeholder="Select type" />
        </SelectTrigger>
        <SelectContent>
          {MARKING_TYPE_OPTIONS.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldError fieldId="marking-type" message={fieldErrors.markingType} />
    </div>
  );

  const manuscriptField = (
    <div className="flex items-center gap-2">
      <input
        id="manuscript"
        type="checkbox"
        className="h-4 w-4 accent-primary"
        checked={isManuscript}
        onChange={(e) => {
          const next = e.target.checked;
          setIsManuscript(next);
          if (!next && clearedByManuscriptRef.current) {
            const cleared = clearedByManuscriptRef.current;
            clearedByManuscriptRef.current = null;
            setShape(cleared.shape);
            setLetteringId(cleared.letteringId);
            setImpression(cleared.impression);
            setIsIrregular(cleared.isIrregular);
            setWidthMm(cleared.widthMm);
            setHeightMm(cleared.heightMm);
          }
          if (next) {
            clearedByManuscriptRef.current = {
              shape, letteringId, impression, isIrregular, widthMm, heightMm,
            };
            setShape("");
            setLetteringId("");
            setImpression("");
            setIsIrregular(false);
            setWidthMm("");
            setHeightMm("");
            setFieldErrors((p) => ({
              ...p,
              shape: undefined,
              widthMm: undefined,
              heightMm: undefined,
            }));
          }
        }}
      />
      <Label htmlFor="manuscript">Manuscript</Label>
      <FieldHelp label="Manuscript">{MANUSCRIPT_HELP}</FieldHelp>
    </div>
  );

  const stateField = (
    <div className="space-y-2">
      <div className="flex items-center gap-1">
        <Label htmlFor="state">
          {regionLabel} <span className="text-destructive" aria-hidden="true">*</span>
        </Label>
        <FieldHelp label={regionLabel}>{STATE_HELP}</FieldHelp>
      </div>
      <SearchableSelect
        id="state"
        value={state}
        onValueChange={(value) => {
          setState(value);
          // A subregion county belongs to one primary Region: when a chosen
          // Region is replaced by another, clear the subregion county pick.
          if (state && value !== state) {
            setCountyId("");
            setCountyLabel("");
            setCountyProposed("");
          }
          if (fieldErrors.state) {
            setFieldErrors((prev) => ({ ...prev, state: undefined }));
          }
        }}
        placeholder={`Select ${regionLower}...`}
        options={stateOptions}
        loading={loadingTowns}
        error={!!townOptionsError}
        errorMessage={townOptionsError ?? `Failed to load ${regionPluralLower}`}
        searchPlaceholder={`Search ${regionPluralLower}...`}
        emptyMessage={`No ${regionLower} found.`}
        aria-label={regionLabel}
        aria-required
        triggerClassName={fieldErrors.state ? "border-destructive" : ""}
        {...fieldErrorProps("state", fieldErrors.state)}
      />
      <FieldError fieldId="state" message={fieldErrors.state} />
    </div>
  );

  const countyField = (
    <>
      {showSubregionCounty && (
        <div className="space-y-2">
          <div className="flex items-center gap-1">
            <Label htmlFor="county">County</Label>
            <FieldHelp label="County">{COUNTY_HELP}</FieldHelp>
          </div>
          <SearchableSelect
            id="county"
            value={countyId}
            onValueChange={(value) => {
              setCountyId(value);
              setCountyLabel(countyOptions.find((c) => String(c.id) === value)?.name ?? "");
              // A pick from the list supersedes a typed county.
              if (value) setCountyProposed("");
            }}
            placeholder="Select county"
            options={countyOptions.map((c) => ({ value: String(c.id), label: c.name }))}
            disabled={stateRegionId == null}
            loading={loadingCounties}
            searchPlaceholder="Search counties..."
            emptyMessage="No county found."
            aria-label="County"
          />
          <div className="space-y-1">
            <Label htmlFor="county-proposed" className="text-sm text-muted-foreground">
              County not listed
            </Label>
            <Input
              id="county-proposed"
              value={countyProposed}
              onChange={(e) => setCountyProposed(e.target.value)}
              maxLength={200}
              disabled={stateRegionId == null || countyId !== ""}
              placeholder="Type the county's name if it is missing from the list"
              aria-label="County not listed"
            />
            <p className="text-sm text-muted-foreground">
              An Editor will add a county that is missing from the list before approving.
            </p>
          </div>
        </div>
      )}
    </>
  );

  const townField = (
    <div className="space-y-2">
      <div className="flex items-center gap-1">
        <Label htmlFor="town">
          Town/City <span className="text-destructive" aria-hidden="true">*</span>
        </Label>
        <FieldHelp label="Town/City">{TOWN_HELP}</FieldHelp>
      </div>
      {/* A native <datalist> gives the suggestions with the keyboard and screen
          readers for free, and still accepts a town that is not in the list
          (WCAG 2.1.1, 4.1.2). The browser filters the list as the person types. */}
      <Input
        id="town"
        type="text"
        list="town-suggestions"
        autoComplete="off"
        value={town}
        onFocus={() => setTownDropped([])}
        onChange={(e) => {
          const edit = applyTownEdit(town, e.target.value);
          setTown(edit.value);
          if (edit.dropped.length > 0) {
            setTownDropped((prev) => [...prev, ...edit.dropped.filter((char) => !prev.includes(char))]);
          }
          if (fieldErrors.town) {
            setFieldErrors((prev) => ({ ...prev, town: undefined }));
          }
        }}
        placeholder={state ? "Type a town or pick a suggestion" : `Select ${regionLower} first`}
        aria-required="true"
        // Only name the hint while it is on the page: a town-list error replaces it.
        {...fieldErrorProps(
          "town",
          fieldErrors.town,
          townOptionsError && state ? "town-list-error" : "town-hint",
          townDropped.length > 0 && "town-dropped",
        )}
        disabled={!state}
        className={fieldErrors.town ? "border-destructive" : ""}
      />
      <datalist id="town-suggestions">
        {state && townOptions.map((opt) => <option key={opt.value} value={opt.value} />)}
      </datalist>
      {loadingTowns && state ? (
        <p className="text-sm text-muted-foreground">Loading town suggestions...</p>
      ) : null}
      {townOptionsError && state ? (
        <p id="town-list-error" className="text-sm text-destructive">{townOptionsError}</p>
      ) : (
        <p id="town-hint" className="text-sm text-muted-foreground">
          Start typing to see suggestions for the selected state. Unrecognized names are accepted as new towns.
        </p>
      )}
      {/* Always on the page, so a screen reader hears the line when it fills. */}
      <p
        id="town-dropped"
        aria-live="polite"
        aria-atomic="true"
        className={townDropped.length > 0 ? "text-sm text-foreground" : "sr-only"}
      >
        {townDroppedMessage(townDropped)}
      </p>
      <FieldError fieldId="town" message={fieldErrors.town} />
    </div>
  );

  const inscriptionField = (
    <div className="space-y-2">
      <div className="flex items-center gap-1">
        <Label htmlFor="inscription-text">
          {inscriptionLabel} <span className="text-destructive" aria-hidden="true">*</span>
        </Label>
        <FieldHelp label={inscriptionLabel}>{INSCRIPTION_DEFINITION_HELP}</FieldHelp>
      </div>
      <Textarea
        id="inscription-text"
        placeholder="Exact text inscribed on the marking device (abbreviations/annotations)."
        value={inscriptionText}
        onChange={(e) => {
          setInscriptionText(e.target.value);
          if (fieldErrors.inscriptionText) {
            setFieldErrors((prev) => ({ ...prev, inscriptionText: undefined }));
          }
        }}
        rows={3}
        aria-required="true"
        className={fieldErrors.inscriptionText ? "border-destructive" : ""}
        {...fieldErrorProps("inscription-text", fieldErrors.inscriptionText, "inscription-text-hint")}
      />
      <p id="inscription-text-hint" className="text-sm text-muted-foreground">{INSCRIPTION_TEXT_HELP}</p>
      <FieldError fieldId="inscription-text" message={fieldErrors.inscriptionText} />
    </div>
  );

  const shapeField = (
    <>
      {showShapeField && <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor="shape">
            Shape
            {!isManuscript ? (
              <span className="text-destructive" aria-hidden="true">*</span>
            ) : null}
          </Label>
          <FieldHelp label="Shape">{SHAPE_HELP}</FieldHelp>
        </div>
        <SearchableSelect
          id="shape"
          value={shape}
          onValueChange={(value) => {
            setShape(value);
            if (fieldErrors.shape) {
              setFieldErrors((prev) => ({ ...prev, shape: undefined }));
            }
          }}
          placeholder="Select shape..."
          options={shapeOptions.map((t) => ({ value: t.name, label: t.name }))}
          loading={loadingShapes}
          error={!!shapeOptionsError}
          errorMessage={shapeOptionsError ?? "Failed to load marking shapes"}
          searchPlaceholder="Search shapes..."
          emptyMessage="No shape found."
          aria-label="Marking shape"
          aria-required={!isManuscript}
          triggerClassName={fieldErrors.shape ? "border-destructive" : ""}
          {...fieldErrorProps("shape", fieldErrors.shape)}
        />
        <FieldError fieldId="shape" message={fieldErrors.shape} />
      </div>}
    </>
  );

  const colorField = (
    <div className="space-y-2">
      <div className="flex items-center gap-1">
        <Label htmlFor="color">Color</Label>
        <FieldHelp label="Color">{COLOR_HELP}</FieldHelp>
      </div>
      <Select
        value={color}
        onValueChange={(value) => {
          setColor(value === NO_COLOR_VALUE ? "" : value);
          if (fieldErrors.color) {
            setFieldErrors((prev) => ({ ...prev, color: undefined }));
          }
        }}
      >
        <SelectTrigger
          id="color"
          className={fieldErrors.color ? "border-destructive" : ""}
          {...fieldErrorProps("color", fieldErrors.color)}
        >
          <SelectValue placeholder={isStateEditor ? "Select color..." : "Not specified"} />
        </SelectTrigger>
        <SelectContent>
          {/* Contributors can take a chosen colour back; nothing is sent then. */}
          {!isStateEditor && <SelectItem value={NO_COLOR_VALUE}>Not specified</SelectItem>}
          {colorOptions.map((c) => (
            <SelectItem key={c.id} value={c.name}>
              {c.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldError fieldId="color" message={fieldErrors.color} />
    </div>
  );

  const similarMarkingsPanel = (
    <SimilarEntriesPanel
      noun="Markings"
      rows={similarRows}
      totalCount={similar.matchCount + similar.relatedCount}
      loading={similar.loading}
      hint={similarHint}
    />
  );

  const dateFormatField = (
    <>
      {showDateFormatField && <div className="space-y-2">
        <Label>Date format</Label>
        <p id="date-format-hint" className="text-sm text-muted-foreground">{DATE_FORMAT_HELP}</p>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              id="date-format"
              type="button"
              variant="outline"
              {...fieldErrorProps("date-format", fieldErrors.dateFormat, "date-format-hint")}
              className={`h-auto min-h-10 w-full justify-between whitespace-normal text-left ${fieldErrors.dateFormat ? "border-destructive" : ""}`}
              disabled={catalogOptionsLoading}
            >
              {catalogOptionsLoading ? "Loading..." : selectedDateFormatSummary}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-[var(--radix-dropdown-menu-trigger-width)] max-h-64 overflow-auto">
            <DropdownMenuRadioGroup
              value={dateFormatIds[0] ?? ""}
              onValueChange={(value) => {
                setDateFormatIds(value ? [value] : []);
                setFieldErrors((prev) => ({ ...prev, dateFormat: undefined }));
              }}
            >
              {dateFormatOptions.map((opt) => {
                const value = String(opt.id);
                // opt.description is the code (e.g. "MD"); opt.name
                // is its meaning (e.g. "Month / Day"). Show both so
                // MD/MDD/YMDD are self-explanatory at the point of choice.
                const code = opt.description || opt.name;
                const meaning =
                  opt.name && opt.name !== opt.description ? opt.name : "";
                return (
                  <DropdownMenuRadioItem key={opt.id} value={value}>
                    {meaning ? `${code} - ${meaning}` : code}
                  </DropdownMenuRadioItem>
                );
              })}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <FieldError fieldId="date-format" message={fieldErrors.dateFormat} />
      </div>}
    </>
  );

  const datesSeenFields = (
    <>
      {/* Setting a marking's date is editor-only (issue #27); the
          field is hidden for non-editors and the server strips
          ERD/LRD from a non-editor's submission. */}
      {isMarkingEditAction && dateRecord?.canEditDates && (
        <DatesSeenCard
          markingId={dateRecord.id}
          datesSeen={dateRecord.datesSeen}
          onChanged={async () => {
            const data = await getMarkingByIdRaw(dateRecord.id);
            if (!data) throw new Error("Could not reload the Marking dates.");
            const refreshed = mapApiMarkingToRecord(data);
            setDateRecord(refreshed);
            const earliest = partialDateInputFromDateSeen({
              date: refreshed.earliestSeen,
              granularity: refreshed.earliestSeenGranularity,
            });
            const latest = partialDateInputFromDateSeen({
              date: refreshed.latestSeen,
              granularity: refreshed.latestSeenGranularity,
            });
            setErd((value) => partialDateKey(value) === partialDateKey(erdBaseline) ? earliest : value);
            setLrd((value) => partialDateKey(value) === partialDateKey(lrdBaseline) ? latest : value);
            setErdBaseline(earliest);
            setLrdBaseline(latest);
          }}
        />
      )}
      {isStateEditor && editMarkingId == null && resumedEditMarkingId == null && (
        <DatesSeenCard datesSeen={newMarkingDates} onDatesChange={setNewMarkingDates} />
      )}
    </>
  );

  const recordedDateRangeField = (
    <>
      {showRecordedDateRange && <div className="space-y-2">
        <Label>Recorded date range</Label>
        <p className="text-sm text-muted-foreground">
          Enter the earliest (ERD) and latest (LRD) recorded date status. Use
          date components when known, or select Date unknown.
        </p>
        {isMarkingEditAction && (
          <p className="text-sm text-muted-foreground">
            Saving adds these as observations; it does not replace existing dates.
            {dateRecord?.canEditDates && " Use Dates seen above to correct or remove individual dates."}
          </p>
        )}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {renderBoundaryDateFields(
            "Earliest (ERD)",
            "marking-erd",
            erd,
            setErd,
            fieldErrors.erd,
          )}
          {renderBoundaryDateFields(
            "Latest (LRD)",
            "marking-lrd",
            lrd,
            setLrd,
            fieldErrors.lrd,
          )}
        </div>
      </div>}
    </>
  );

  const descriptionField = (
    <div className="space-y-2">
      <div className="flex items-center gap-1">
        <Label htmlFor="description">Description</Label>
        <FieldHelp label="Description">{DESCRIPTION_HELP}</FieldHelp>
      </div>
      <Textarea
        id="description"
        placeholder="Details about the marking..."
        rows={4}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
    </div>
  );

  const rateValueField = (
    <>
      {showRateValueField && <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor="rate-value">
            {rateValueLabel(brand.rateUnit)} <span className="text-destructive" aria-hidden="true">*</span>
          </Label>
          <FieldHelp label="Rate Value">{rateValueHelp(brand.rateUnit)}</FieldHelp>
        </div>
        <Input
          id="rate-value"
          type="text"
          placeholder="e.g. 3 or 3.5"
          aria-required="true"
          value={rateValue}
          onChange={(e) => {
            setRateValue(e.target.value);
            if (fieldErrors.rateValue) {
              setFieldErrors((prev) => ({ ...prev, rateValue: undefined }));
            }
          }}
          className={fieldErrors.rateValue ? "border-destructive" : ""}
          {...fieldErrorProps("rate-value", fieldErrors.rateValue)}
        />
        <FieldError fieldId="rate-value" message={fieldErrors.rateValue} />
      </div>}
    </>
  );

  const catalogCodeField = (
    <>
      {canEditCatalogCode && (
        <div className="space-y-2">
          <div className="flex items-center gap-1">
            <Label htmlFor="catalog-code">Catalog Marking code</Label>
            <FieldHelp label="Catalog Marking code">{CATALOG_CODE_HELP}</FieldHelp>
          </div>
          <Input
            id="catalog-code"
            value={catalogCode}
            onChange={(e) => {
              setCatalogCode(e.target.value);
              setCatalogCodeTouched(true);
              if (catalogCodeError) setCatalogCodeError(null);
            }}
            onBlur={() => {
              if (!catalogCode.trim()) {
                setCatalogCodeTouched(false);
                void fetchCatalogCodeSuggestion(true);
              }
            }}
            placeholder={catalogCodeLoading ? "Generating..." : "e.g. APMC-VA-M0001"}
            disabled={submitting || catalogCodeLoading}
            {...fieldErrorProps("catalog-code", catalogCodeError)}
          />
          <FieldError fieldId="catalog-code" message={catalogCodeError} />
        </div>
      )}
    </>
  );

  const sizeFields = (
    <>
      {isHandstamped && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-1">
                <Label htmlFor="width-mm">
                  {isCircularShape ? "Diameter (mm)" : "Width (mm)"}
                </Label>
                <FieldHelp label={isCircularShape ? "Diameter" : "Width"}>{DIMENSIONS_HELP}</FieldHelp>
              </div>
              <Input
                id="width-mm"
                type="text"
                inputMode="decimal"
                placeholder="e.g. 34"
                value={widthMm}
                onChange={(e) => enterMm(e.target.value, setWidthMm, "widthMm")}
                className={fieldErrors.widthMm ? "border-destructive" : ""}
                aria-label={isCircularShape ? "Diameter in millimetres" : "Width in millimetres"}
                {...fieldErrorProps("width-mm", fieldErrors.widthMm, !isCircularShape && "size-hint")}
              />
              <FieldError fieldId="width-mm" message={fieldErrors.widthMm} />
            </div>
            {!isCircularShape && (
              <div className="space-y-2">
                <Label htmlFor="height-mm">Height (mm)</Label>
                <Input
                  id="height-mm"
                  type="text"
                  inputMode="decimal"
                  placeholder="e.g. 28"
                  value={heightMm}
                  onChange={(e) => enterMm(e.target.value, setHeightMm, "heightMm")}
                  className={fieldErrors.heightMm ? "border-destructive" : ""}
                  aria-label="Height in millimetres"
                  {...fieldErrorProps("height-mm", fieldErrors.heightMm, "size-hint")}
                />
                <FieldError fieldId="height-mm" message={fieldErrors.heightMm} />
              </div>
            )}
          </div>
          {!isCircularShape && (
            <p id="size-hint" className="text-sm text-muted-foreground -mt-2">
              Optional. If you enter one, enter both. Stored on the catalog as width x height (mm).
            </p>
          )}
        </>
      )}
    </>
  );

  const referenceWorksField = (
    <div className="space-y-3">
      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label>Reference Works</Label>
          <FieldHelp label="Reference Works">{REFERENCE_WORKS_HELP}</FieldHelp>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              ref={referenceWorksTriggerRef}
              id={REFERENCE_WORKS_TARGET}
              type="button"
              variant="outline"
              // Wraps rather than overflowing a 320 px screen with text spacing raised (WCAG 1.4.10, 1.4.12).
              className="h-auto min-h-10 w-full justify-between whitespace-normal text-left"
              disabled={referenceWorksLoading}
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
              <div className="px-2 py-1.5 text-sm text-destructive">
                {referenceWorksError}
              </div>
            ) : referenceWorks.length === 0 ? (
              <div className="px-2 py-1.5 text-sm text-muted-foreground">
                No reference works found.
              </div>
            ) : (
              referenceWorks.map((work) => {
                const checked = selectedReferenceWorks.some((w) => w.id === work.id);
                return (
                  <DropdownMenuCheckboxItem
                    key={work.id}
                    checked={checked}
                    onCheckedChange={(next) => {
                      setPendingReferenceWorkIds([]);
                      if (next) {
                        setSelectedReferenceWorks((prev) =>
                          prev.some((w) => w.id === work.id) ? prev : [...prev, work],
                        );
                        setReferenceDetailsById((prev) => ({
                          ...prev,
                          [work.id]: prev[work.id] ?? { pageNumber: "", citationUrl: "" },
                        }));
                        setReferenceDetailErrorsById((prev) => ({
                          ...prev,
                          [work.id]: prev[work.id] ?? {},
                        }));
                        return;
                      }
                      setSelectedReferenceWorks((prev) => prev.filter((w) => w.id !== work.id));
                      setReferenceDetailsById((prev) => {
                        const updated = { ...prev };
                        delete updated[work.id];
                        return updated;
                      });
                      setReferenceDetailErrorsById((prev) => {
                        const updated = { ...prev };
                        delete updated[work.id];
                        return updated;
                      });
                    }}
                  >
                    {formatReferenceWorkLabel(work)}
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
                  {pendingReferenceWorkIds.length > 0 || selectedReferenceWorks.length > 0
                    ? "This entry cannot be saved until its Reference Works have loaded."
                    : "You can still save an entry that cites no Reference Work."}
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
            <div
              key={work.id}
              className="rounded-md border border-border px-3 py-2 space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground truncate">
                    {formatReferenceWorkLabel(work, "Untitled")}
                  </p>
                  <p className="text-xs text-muted-foreground truncate">
                    {compactReferenceWorkLine(work)}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setPendingReferenceWorkIds([]);
                    setSelectedReferenceWorks((prev) =>
                      prev.filter((w) => w.id !== work.id),
                    );
                    setReferenceDetailsById((prev) => {
                      const next = { ...prev };
                      delete next[work.id];
                      return next;
                    });
                    setReferenceDetailErrorsById((prev) => {
                      const next = { ...prev };
                      delete next[work.id];
                      return next;
                    });
                  }}
                >
                  Remove
                </Button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Label htmlFor={`reference-catalog-number-${work.id}`} className="text-xs">
                    Catalog number
                  </Label>
                  <Input
                    id={`reference-catalog-number-${work.id}`}
                    placeholder="e.g. AB35, RU 1"
                    value={referenceDetailsById[work.id]?.catalogNumber ?? ""}
                    className={referenceDetailErrorsById[work.id]?.catalogNumber ? "border-destructive" : ""}
                    {...fieldErrorProps(`reference-catalog-number-${work.id}`, referenceDetailErrorsById[work.id]?.catalogNumber)}
                    onChange={(e) => {
                      setReferenceDetailsById((prev) => ({
                        ...prev,
                        [work.id]: {
                          catalogNumber: e.target.value,
                          pageNumber: prev[work.id]?.pageNumber ?? "",
                          citationUrl: prev[work.id]?.citationUrl ?? "",
                        },
                      }));
                      setReferenceDetailErrorsById((prev) => ({
                        ...prev,
                        [work.id]: {
                          ...prev[work.id],
                          catalogNumber: undefined,
                        },
                      }));
                    }}
                  />
                  <FieldError
                    fieldId={`reference-catalog-number-${work.id}`}
                    message={referenceDetailErrorsById[work.id]?.catalogNumber}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`reference-page-${work.id}`} className="text-xs">
                    Page number
                  </Label>
                  <Input
                    id={`reference-page-${work.id}`}
                    placeholder="e.g. 42, plate 3"
                    value={referenceDetailsById[work.id]?.pageNumber ?? ""}
                    className={referenceDetailErrorsById[work.id]?.pageNumber ? "border-destructive" : ""}
                    {...fieldErrorProps(`reference-page-${work.id}`, referenceDetailErrorsById[work.id]?.pageNumber)}
                    onChange={(e) =>
                      {
                        setReferenceDetailsById((prev) => ({
                          ...prev,
                          [work.id]: {
                            catalogNumber: prev[work.id]?.catalogNumber ?? "",
                            pageNumber: e.target.value,
                            citationUrl: prev[work.id]?.citationUrl ?? "",
                          },
                        }));
                        setReferenceDetailErrorsById((prev) => ({
                          ...prev,
                          [work.id]: {
                            ...prev[work.id],
                            pageNumber: undefined,
                          },
                        }));
                      }
                    }
                  />
                  <FieldError
                    fieldId={`reference-page-${work.id}`}
                    message={referenceDetailErrorsById[work.id]?.pageNumber}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`reference-url-${work.id}`} className="text-xs">
                    Citation URL
                  </Label>
                  <Input
                    id={`reference-url-${work.id}`}
                    type="url"
                    placeholder="https://..."
                    value={referenceDetailsById[work.id]?.citationUrl ?? ""}
                    className={referenceDetailErrorsById[work.id]?.citationUrl ? "border-destructive" : ""}
                    {...fieldErrorProps(`reference-url-${work.id}`, referenceDetailErrorsById[work.id]?.citationUrl)}
                    onChange={(e) =>
                      {
                        setReferenceDetailsById((prev) => ({
                          ...prev,
                          [work.id]: {
                            catalogNumber: prev[work.id]?.catalogNumber ?? "",
                            pageNumber: prev[work.id]?.pageNumber ?? "",
                            citationUrl: e.target.value,
                          },
                        }));
                        setReferenceDetailErrorsById((prev) => ({
                          ...prev,
                          [work.id]: {
                            ...prev[work.id],
                            citationUrl: undefined,
                          },
                        }));
                      }
                    }
                  />
                  <FieldError
                    fieldId={`reference-url-${work.id}`}
                    message={referenceDetailErrorsById[work.id]?.citationUrl}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        Optional. Select one or more established reference works to associate with this submission.
      </p>
    </div>
  );

  const handstampDetailFields = (
    <>
      {showAnythingElseSection && <div className="space-y-3">
        {/* <Label>Anything else?</Label> */}
        <div className="space-y-2">
          <div className="flex items-center gap-1">
            <Label htmlFor="lettering">Lettering style</Label>
            <FieldHelp label="Lettering style">{LETTERING_HELP}</FieldHelp>
          </div>
          <Select value={letteringId} onValueChange={(v) => { setLetteringId(v); setFieldErrors((prev) => ({ ...prev, lettering: undefined })); }} disabled={catalogOptionsLoading}>
            <SelectTrigger
              id="lettering"
              className={fieldErrors.lettering ? "border-destructive" : ""}
              {...fieldErrorProps("lettering", fieldErrors.lettering, "lettering-hint")}
            >
              <SelectValue placeholder={catalogOptionsLoading ? "Loading..." : "Select lettering style"} />
            </SelectTrigger>
            <SelectContent>
              {letteringOptions
                .filter((opt) => LETTERING_SEED_NAMES.has(opt.name))
                .map((opt) => (
                  <SelectItem key={opt.id} value={String(opt.id)}>{opt.name}</SelectItem>
                ))}
              {(() => {
                const selected = letteringOptions.find((opt) => String(opt.id) === letteringId);
                if (!selected || LETTERING_SEED_NAMES.has(selected.name)) return null;
                return (
                  <SelectItem key={`legacy-${selected.id}`} value={String(selected.id)}>
                    {selected.name} (legacy)
                  </SelectItem>
                );
              })()}
            </SelectContent>
          </Select>
          <p id="lettering-hint" className="text-sm text-muted-foreground">{LETTERING_HELP}</p>
          <FieldError fieldId="lettering" message={fieldErrors.lettering} />
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-1">
            <Label htmlFor="impression">Impression</Label>
            <FieldHelp label="Impression">{IMPRESSION_HELP}</FieldHelp>
          </div>
          <Select value={impression} onValueChange={setImpression}>
            <SelectTrigger id="impression">
              <SelectValue placeholder="Select impression..." />
            </SelectTrigger>
            <SelectContent>
              {IMPRESSION_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex items-center gap-2">
          <input
            id="is-irregular"
            type="checkbox"
            className="h-4 w-4 accent-primary"
            checked={isIrregular}
            onChange={(e) => setIsIrregular(e.target.checked)}
          />
          <Label htmlFor="is-irregular">Is Irregular</Label>
          <FieldHelp label="Is Irregular">{IRREGULAR_HELP}</FieldHelp>
        </div>
      </div>}
    </>
  );

  const pictureField = (
    <>
      {renderImageUploader(
        addPictureMode
          ? ADD_PICTURE_COPY.pictureLabel
          : isMarkingEditAction ? "Add Marking Images" : "Marking Images",
        `PNG or JPG up to ${MAX_IMAGE_SIZE_MB}MB each`,
        !isMarkingEditAction || addPictureMode,
      )}
    </>
  );

  const pendingCoverField = (
    <>
      {showPendingCoverSection && (
        <PendingCoverSection
          enabled={pendingCoverOn}
          onEnabledChange={(on) => (on ? enablePendingCover() : setPendingCoverOn(false))}
          fields={pendingCoverFields}
          onFieldsChange={setPendingCoverFields}
          files={pendingCoverFiles}
          onAddFiles={(picked) => setPendingCoverFiles((prev) => [...prev, ...picked])}
          onRemoveFile={(index) => setPendingCoverFiles((prev) => prev.filter((_, i) => i !== index))}
          fileCaption={(file) => pendingCoverFileCaptions.get(file) ?? ""}
          onFileCaptionChange={(file, caption) =>
            setPendingCoverFileCaptions((prev) => new Map(prev).set(file, caption))
          }
          onSavedImageCaptionChange={(key, caption) =>
            setPendingCoverSavedImages((prev) =>
              prev.map((img) => (img.key === key ? { ...img, description: caption } : img)),
            )
          }
          savedImages={pendingCoverSavedImages}
          onRemoveSavedImage={(key) => {
            setPendingCoverSavedImages((prev) => prev.filter((img) => img.key !== key));
            setPendingCoverRemovedKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
          }}
          errors={pendingCoverErrors}
          disabled={submitting}
          highlight={coverLikeImageCount > 0}
        />
      )}
    </>
  );

  const submitterNameField = (
    <>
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
    </>
  );

  const commentField = (
    <div className="space-y-2">
      <Label htmlFor="contributor-comment">Comment for editor</Label>
      <Textarea
        id="contributor-comment"
        placeholder="Optional. Anything else you want the reviewing editor to know."
        rows={3}
        value={contributorComment}
        onChange={(e) => setContributorComment(e.target.value)}
      />
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col">
      <Navigation />
      {unsavedGuard.dialog}
      {confirmDialog}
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
              {gallery.length === 1 ? "Remove the picture from this form?" : `Remove the ${gallery.length} pictures from this form?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              "No image is available to upload" means this Marking is sent without a picture, so
              {gallery.length === 1 ? " the picture on this form is" : " the pictures on this form are"} taken off.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{gallery.length === 1 ? "Keep the picture" : "Keep the pictures"}</AlertDialogCancel>
            <AlertDialogAction onClick={() => applyNoMarkingImage(true)}>
              {gallery.length === 1 ? "Remove the picture" : "Remove the pictures"}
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
          {mode === "new" && (
            <div className="mb-6 flex flex-wrap items-center gap-3">
              <Button variant="ghost" onClick={handleBackFromNewMarking} className="-ml-4">
                <ArrowLeft className="mr-2 h-4 w-4" />
                Back
              </Button>
            </div>
          )}

          <div className="mb-8">
            <h1 className="font-heading text-3xl md:text-4xl font-bold text-foreground mb-2">
              {addPictureMode
                ? ADD_PICTURE_COPY.heading(addPicturePlace)
                : addPictureLoading ? ADD_PICTURE_COPY.action : copy.h1}
            </h1>
            <p className="text-muted-foreground">
              {addPictureMode || addPictureLoading ? ADD_PICTURE_COPY.intro : copy.intro}
            </p>
          </div>

          {((isEditSubmission && !editLoadDone) || (isEditMarking && (loadingRecord || addPictureLoading))) && (
            <div className="flex items-center justify-center py-12 gap-2 text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin" />
              <span>Loading record...</span>
            </div>
          )}

          {((isEditSubmission && editLoadDone && editLoadError) ||
            (isEditMarking && !loadingRecord && recordError)) && (
            <Card className="border-destructive/50">
              <CardContent className="pt-6">
                <p className="text-destructive mb-4">{editLoadError ?? recordError}</p>
                <Button variant="outline" onClick={() => navigate(-1)}>
                  Go back
                </Button>
              </CardContent>
            </Card>
          )}

          {(mode === "new" ||
            (isEditSubmission && editLoadDone && !editLoadError) ||
            (isEditMarking && !loadingRecord && !recordError && !addPictureLoading)) && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            {/* grid-cols-1 and min-w-0: a grid column otherwise grows to its widest
                unbreakable child, which pushed the form past a 320 px screen
                (WCAG 1.4.10, a 1280 px Windows screen at 400 % zoom). */}
            <div className="min-w-0 lg:col-span-2">
              <Card className="shadow-archival-lg">
                <CardHeader className="p-4 sm:p-6">
                  {/* h2, not CardTitle (an h3): the level under the page's h1. */}
                  <h2 className="font-heading text-xl font-semibold leading-snug">
                    {addPictureMode ? ADD_PICTURE_COPY.listingHeading : copy.card}
                  </h2>
                </CardHeader>
                <CardContent className="space-y-6 p-4 pt-0 sm:p-6 sm:pt-0">
                  {copySourceId != null && (
                    copySourceError ? (
                      <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
                        {copySourceError}
                      </div>
                    ) : (
                      <div className="rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
                        {copySourceLabel
                          ? `Started from ${copySourceLabel}. Change what differs; images, dates and the catalog code are not copied.`
                          : "Loading the Marking to start from..."}
                      </div>
                    )
                  )}
                  {noAssignedStates && (
                    <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
                      You are signed in but do not have any states assigned to your account. Please contact an
                      administrator to be assigned to one or more states before submitting catalog entries.
                    </div>
                  )}
                  {!user && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30 p-4 text-sm text-amber-800 dark:text-amber-200">
                      Sign in to add your name to the submission.{" "}
                      <Button variant="link" className="p-0 h-auto text-amber-700 dark:text-amber-300" onClick={() => navigate("/auth", { state: { from: location } })}>
                        Sign in
                      </Button>
                    </div>
                  )}

                  {markingChangedSinceDraft && resumedEditMarkingId != null && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30 p-4 text-sm text-amber-800 dark:text-amber-200 space-y-3">
                      <p className="leading-relaxed">
                        This marking has been updated since you saved this draft.
                        Review your changes before submitting -- your edits will overwrite the current values.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="border-amber-300 text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-200 dark:hover:bg-amber-900/40"
                          onClick={() => {
                            window.open(`/record/${resumedEditMarkingId}`, "_blank", "noopener,noreferrer");
                          }}
                        >
                          View current marking
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="border-amber-300 text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-200 dark:hover:bg-amber-900/40"
                          {...workingButtonProps(discardingDraft, submitting || editSubmissionId == null)}
                          onClick={() => void discardDraftAndStartFresh()}
                        >
                          {discardingDraft ? "Discarding draft..." : "Discard this draft and start fresh"}
                        </Button>
                      </div>
                    </div>
                  )}

                  {addPictureWholeForm && (
                    // Trello T145: why the whole form is here when the short one was
                    // asked for. Information, not an error; it takes focus only when
                    // the person chose the whole form, because their button is gone.
                    <div
                      ref={addPictureNoticeRef}
                      tabIndex={-1}
                      data-testid="add-picture-notice"
                      className="rounded-lg border border-border bg-muted/40 p-4 text-sm text-foreground"
                    >
                      <p>{addPictureFallbackSentence(addPictureWholeForm)}</p>
                      {addPictureWholeForm.reason === "waiting-change" && ownWaitingChange.state === "found" && (
                        <Link
                          className="mt-2 inline-block underline"
                          to={`/contribute?edit=${ownWaitingChange.submissionId}`}
                        >
                          {ADD_PICTURE_COPY.openWaitingChange}
                        </Link>
                      )}
                    </div>
                  )}
                  {isEditSubmission && openedDraftForAddPicture && (
                    <div
                      data-testid="add-picture-notice"
                      className="rounded-lg border border-border bg-muted/40 p-4 text-sm text-foreground"
                    >
                      <p>{ADD_PICTURE_COPY.openedDraft}</p>
                    </div>
                  )}
                  {addPictureMode && (
                    <div className="space-y-2" data-testid="add-picture-listing">
                      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-base">
                        <dt className="text-muted-foreground">Place</dt>
                        <dd className="min-w-0 break-words font-medium text-foreground">{addPicturePlace}</dd>
                        <dt className="text-muted-foreground">Type</dt>
                        <dd className="min-w-0 break-words font-medium text-foreground">
                          {addPictureTypeLabel}{isManuscript ? ", manuscript" : ""}
                        </dd>
                        <dt className="text-muted-foreground">{inscriptionLabel}</dt>
                        <dd className="min-w-0 whitespace-pre-line break-words font-medium text-foreground">
                          {inscriptionText.trim()}
                        </dd>
                      </dl>
                      <p className="text-sm text-muted-foreground">
                        {ADD_PICTURE_COPY.wholeFormQuestion}{" "}
                        <Button
                          type="button"
                          variant="link"
                          className="h-auto min-h-11 p-0 text-sm"
                          disabled={submitting}
                          onClick={showWholeFormInstead}
                        >
                          {ADD_PICTURE_COPY.wholeFormAction}
                        </Button>
                      </p>
                    </div>
                  )}

                    <form
                      onSubmit={(e) => {
                        handleSubmit(e, false);
                      }}
                      onKeyDownCapture={keepEnterFromSubmitting}
                      className="space-y-6"
                      noValidate
                    >
                    <FormErrorSummary
                      shown={formProblems.shown}
                      focusKey={formProblems.focusKey}
                      notice={formProblems.notice}
                      problems={summaryProblems}
                      onGoTo={(targetId) => scrollAndFocusElement(document.getElementById(targetId))}
                      onDismiss={formProblems.clear}
                    />
                    {reviewBanner}
                    {addPictureMode ? (
                      // Trello T145: the picture, then a note. No other field is shown, and
                      // none is sent: see the short form's request in sendEntry.
                      <>
                        {pictureField}
                        {commentField}
                      </>
                    ) : isStateEditor ? (
                      // Editors see the full form in its long-standing order.
                      <>
                        <p id="required-fields-note" className="text-sm text-muted-foreground">
                          Fields marked <span className="text-destructive" aria-hidden="true">*</span>
                          <span className="sr-only">with a star</span> are required.
                        </p>
                        {markingTypeField}
                        {manuscriptField}
                        {stateField}
                        {countyField}
                        {townField}
                        {inscriptionField}
                        {shapeField}
                        {colorField}
                        {similarMarkingsPanel}
                        {dateFormatField}
                        {datesSeenFields}
                        {recordedDateRangeField}
                        {descriptionField}
                        {rateValueField}
                        {catalogCodeField}
                        {sizeFields}
                        {referenceWorksField}
                        {handstampDetailFields}
                        {pictureField}
                        {pendingCoverField}
                        {submitterNameField}
                        {commentField}
                      </>
                    ) : (
                      // Contributors (card C8): the picture first, then only the fields a
                      // submission needs; everything optional is folded under "Add more
                      // detail". A required field is never folded.
                      <>
                        <p id="required-fields-note" className="text-sm text-muted-foreground">
                          Fields marked <span className="text-destructive" aria-hidden="true">*</span>
                          <span className="sr-only">with a star</span> are required: a picture (or tick &ldquo;No image
                          is available to upload&rdquo;), Marking Type, {regionLabel}, Town/City, the marking&apos;s text,
                          Shape unless the marking is a manuscript, and the rate value for a Ratemark. Everything under
                          &ldquo;Add more detail&rdquo; is optional.
                        </p>
                        {pictureField}
                        {markingTypeField}
                        {manuscriptField}
                        {stateField}
                        {townField}
                        {inscriptionField}
                        {shapeField}
                        {rateValueField}
                        {similarMarkingsPanel}
                        <details
                          id="more-detail"
                          open={moreDetailOpen}
                          onToggle={(event) => setMoreDetailOpen(event.currentTarget.open)}
                          className="rounded-lg border border-border"
                        >
                          <summary className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-3 py-2 sm:px-4 font-medium text-foreground hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            <ChevronDown
                              className={`h-4 w-4 shrink-0 transition-transform ${moreDetailOpen ? "" : "-rotate-90"}`}
                              aria-hidden="true"
                            />
                            Add more detail
                            <span className="text-sm font-normal text-muted-foreground">(optional)</span>
                          </summary>
                          <div className="space-y-6 border-t border-border px-3 py-4 sm:px-4">
                            <p className="text-sm text-muted-foreground">
                              Color, county, description, size, date format, lettering, reference works, the cover this
                              marking is on, and a note for the editor.
                            </p>
                            {countyField}
                            {colorField}
                            {descriptionField}
                            {dateFormatField}
                            {datesSeenFields}
                            {recordedDateRangeField}
                            {catalogCodeField}
                            {sizeFields}
                            {referenceWorksField}
                            {handstampDetailFields}
                            {pendingCoverField}
                            {submitterNameField}
                            {commentField}
                          </div>
                        </details>
                      </>
                    )}

                    <UploadProgress percent={uploadPercent} />
                    <div className="flex flex-col sm:flex-row gap-3">
                      {!isPendingEditSubmission && !addPictureMode && (
                        <Button
                          type="button"
                          variant="outline"
                          className="w-full sm:flex-1"
                          {...workingButtonProps(busyWith === "draft", submitting || noAssignedStates)}
                          onClick={(e) => {
                            handleSubmit(e, true);
                          }}
                        >
                          {busyWith === "draft" ? SEND_BUSY_LABEL.draft : "Save as Draft"}
                        </Button>
                      )}
                      <Button
                        type="submit"
                        className="w-full sm:flex-1"
                        {...workingButtonProps(busyWith === "submit", submitting || noAssignedStates)}
                      >
                        {busyWith === "submit"
                          ? SEND_BUSY_LABEL.submit
                          : showSubmitAndApprove
                            ? SUBMISSION_LABELS.action.submitForReview
                            : addPictureMode
                              ? ADD_PICTURE_COPY.submit
                              : copy.button}
                      </Button>
                      {showSubmitAndApprove && (
                        <Button
                          type="button"
                          className="w-full sm:flex-1 bg-green-800 text-white hover:bg-green-900 active:bg-green-950"
                          {...workingButtonProps(busyWith === "approve", submitting || noAssignedStates)}
                          onClick={(e) => {
                            handleSubmit(e, false, true);
                          }}
                        >
                          {busyWith === "approve" ? SEND_BUSY_LABEL.approve : SUBMISSION_LABELS.action.submitAndApprove}
                        </Button>
                      )}
                      {isMarkingEditAction && (
                        <Button
                          type="button"
                          variant="outline"
                          className="w-full sm:flex-1"
                          disabled={submitting}
                          onClick={handleCancelEditing}
                        >
                          Cancel Editing
                        </Button>
                      )}
                    </div>
                    {isResumingDraft && editSubmissionId != null && (
                      <div className="pt-2 flex justify-end">
                        <Button
                          type="button"
                          variant="destructive"
                          className="w-full sm:w-auto"
                          {...workingButtonProps(deletingDraft, submitting)}
                          onClick={() => void deleteDraft()}
                        >
                          <Trash2 className="mr-1.5 h-4 w-4" />
                          {deletingDraft ? "Deleting..." : "Delete Draft"}
                        </Button>
                      </div>
                    )}
                    {/* Said once when an action starts; the pressed button keeps focus. Not a
                        role="status": the similar-entries panel is this form's one status region. */}
                    <span aria-live="polite" className="sr-only">
                      {busyWith
                        ? SEND_BUSY_LABEL[busyWith]
                        : deletingDraft
                          ? "Deleting draft..."
                          : discardingDraft
                            ? "Discarding draft..."
                            : ""}
                    </span>
                  </form>

                  {isStateEditor && !addPictureMode && (
                    <p className="text-sm text-muted-foreground">
                      Required: Marking Type, Manuscript, State, Town/City, Inscription Text, Shape (when not Manuscript), and at least one image.
                    </p>
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="min-w-0 space-y-6">
              <Card className="shadow-archival-md">
                <CardHeader>
                  <h2 className="font-heading text-lg font-semibold leading-snug">Submission Guidelines</h2>
                </CardHeader>
                <CardContent className="space-y-3 text-sm text-muted-foreground">
                  {MARKING_SUBMISSION_GUIDELINES.map((g) => (
                    <p key={g.label} className="leading-relaxed">
                      <strong className="text-foreground">{g.label}:</strong> {g.body}
                    </p>
                  ))}
                </CardContent>
              </Card>

              {/* My Submissions list intentionally lives on the separate /dashboard page.
                  Keep this card reserved or remove entirely as needed. */}
            </div>
          </div>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
};

/**
 * The /contribute and /edit/:id route element. After a Submit the form
 * replaces its own history entry with one that carries what was sent, and this
 * shows the "Sent" confirmation (card C6) in its place. Leaving it and coming
 * back mounts a fresh, empty form.
 */
const ContributePage = () => {
  const sent = readSentSummary(useLocation().state);
  return sent ? <SubmissionSent summary={sent} /> : <Contribute />;
};

export default ContributePage;
