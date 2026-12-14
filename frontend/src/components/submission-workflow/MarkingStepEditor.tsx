import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Crop,
  Loader2,
  Pencil,
  RotateCw,
  Sparkles,
  Star,
  Trash2,
  Upload,
} from "lucide-react";

import { CropSelectionDialog } from "@/components/CropSelectionDialog";
import { DatesSeenCard } from "@/components/DatesSeenCard";
import { FieldHelp } from "@/components/FieldHelp";
import { ImageCaptionInput } from "@/components/ImageCaptionInput";
import { LocalCropImageDialog } from "@/components/LocalCropImageDialog";
import { LocalRotateImageDialog } from "@/components/LocalRotateImageDialog";
import { LowResolutionImageWarning } from "@/components/LowResolutionImageWarning";
import { OpenFullSizeLink } from "@/components/OpenFullSizeLink";
import { PartialDateFields } from "@/components/PartialDateFields";
import { SimilarEntriesPanel } from "@/components/SimilarEntriesPanel";
import { WrongImageKindWarning } from "@/components/WrongImageKindWarning";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { DateFormatOption } from "@/constants/markingEnums";
import { useSimilarMarkings } from "@/hooks/useSimilarMarkings";
import { useSiteInfo } from "@/hooks/useSiteInfo";
import { ENTRY_LABELS } from "@/labels/entry";
import {
  CATALOG_CODE_HELP,
  COLOR_HELP,
  COUNTY_HELP,
  DATE_FORMAT_HELP,
  DESCRIPTION_HELP,
  DIMENSIONS_HELP,
  IMPRESSION_HELP,
  INSCRIPTION_DEFINITION_HELP,
  INSCRIPTION_TEXT_HELP,
  IRREGULAR_HELP,
  LETTERING_HELP,
  MANUSCRIPT_HELP,
  MARKING_TYPE_HELP,
  SHAPE_HELP,
  STATE_HELP,
  TOWN_HELP,
  rateValueHelp,
} from "@/labels/guidelines";
import { cropImageFile } from "@/lib/cropImageFile";
import { sanitizeMmInput } from "@/lib/dimensionsMm";
import { isBelowPreferredImageDpi, measureImageDpi } from "@/lib/imageResolution";
import { looksLikeWrongKind, measureImageFile } from "@/lib/imageShape";
import {
  partialDateInputFromDateSeen,
  type DateSeenGranularity,
  type PartialDateInput,
} from "@/lib/partialDate";
import { rateValueLabel } from "@/lib/rateDisplay";
import { isTrueCircleShapeName, shapeCodeFromName } from "@/lib/shapeDisplay";
import { describeSimilarMarking } from "@/lib/similarEntries";
import type { ReferenceDetailInput } from "@/lib/submissionCitations";
import {
  ALLOWED_IMAGE_TYPES,
  MAX_IMAGE_SIZE_MB,
  type MarkingFieldErrors,
  type WorkflowGalleryItem,
  type WorkflowMarkingDateRow,
  type WorkflowMarkingItem,
} from "@/lib/submissionWorkflow";
import { cn } from "@/lib/utils";
import type { LetteringOption } from "@/services/letterings";
import {
  getMarkingByIdRaw,
  mapApiMarkingToRecord,
  normalizeImageUrl,
  type AssociatedDateSeen,
} from "@/services/markings";
import { getPostOffices, type PostOfficeOption } from "@/services/postOffices";
import type { ReferenceWorkRecord } from "@/services/referenceWorks";
import { getCountyRegions, type CountyOption } from "@/services/regions";
import {
  hasSubregionCounty,
  pluralizeLabel,
  regionFieldLabel,
  resolveSiteBrand,
} from "@/services/site";
import { getDirectCatalogCodeSuggestion } from "@/services/submissions";

import { ReferenceWorksSelector } from "./ReferenceWorksSelector";

export interface LinkedCoverImageOption {
  coverKey: string;
  coverLabel: string;
  imageUrl: string;
  filename: string;
}

export interface MarkingStepEditorProps {
  marking: WorkflowMarkingItem;
  markingIndex: number;
  errors: MarkingFieldErrors;
  isEditor: boolean;
  regionOptions: Array<{ value: string; label: string; id?: number; abbrev?: string }>;
  shapeOptions: Array<{ id: number; name: string }>;
  colorOptions: Array<{ id: number; name: string }>;
  letteringOptions: LetteringOption[];
  dateFormatOptions: DateFormatOption[];
  referenceWorks: ReferenceWorkRecord[];
  referenceWorksLoading: boolean;
  referenceWorksError: string | null;
  linkedCoverImages: LinkedCoverImageOption[];
  disabled?: boolean;
  onChange: (updater: (prev: WorkflowMarkingItem) => WorkflowMarkingItem) => void;
  onSwitchToEdit?: () => void;
  onMoveImageToCover?: (file: File, description: string) => void;
}

const MARKING_TYPE_OPTIONS = [
  { value: "TOWNMARK", label: ENTRY_LABELS.markingType.TOWNMARK },
  { value: "RATEMARK", label: ENTRY_LABELS.markingType.RATEMARK },
  { value: "AUXMARK", label: ENTRY_LABELS.markingType.AUXMARK },
];

const IMPRESSION_OPTIONS = [
  { value: "Normal", label: "Normal" },
  { value: "Stencil", label: "Stencil" },
  { value: "Negative", label: "Negative" },
];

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

function normalizeMarkingType(raw: string): "TOWNMARK" | "RATEMARK" | "AUXMARK" | "" {
  const v = String(raw || "").trim().toUpperCase().replace(/[\s/_-]+/g, "");
  if (v === "TOWNMARK") return "TOWNMARK";
  if (v === "RATEMARK") return "RATEMARK";
  if (v === "AUXMARK" || v.includes("AUX")) return "AUXMARK";
  return "";
}

function sanitizeTown(value: string): string {
  return value.replace(/[^a-zA-Z\s\-']/g, "");
}

function partialDateKey(value: PartialDateInput): string {
  return JSON.stringify({
    unknown: value.unknown,
    year: value.year.trim(),
    month: value.month.trim(),
    day: value.day.trim(),
  });
}

const VALID_DATE_GRANULARITIES: ReadonlySet<DateSeenGranularity> = new Set([
  "YEAR",
  "MONTH",
  "DAY",
  "MONTH_ONLY",
  "DAY_ONLY",
  "YEAR_DAY",
  "MONTH_DAY",
]);

function resolveDateGranularity(row: WorkflowMarkingDateRow): DateSeenGranularity {
  const raw = String(row.granularity ?? "").trim().toUpperCase() as DateSeenGranularity;
  if (VALID_DATE_GRANULARITIES.has(raw)) return raw;
  const hasY = row.dateYear != null;
  const hasM = row.dateMonth != null;
  const hasD = row.dateDay != null;
  if (hasY && hasM && hasD) return "DAY";
  if (hasY && hasM) return "MONTH";
  if (hasY && hasD) return "YEAR_DAY";
  if (hasM && hasD) return "MONTH_DAY";
  if (hasM) return "MONTH_ONLY";
  if (hasD) return "DAY_ONLY";
  return "YEAR";
}

function makeUploadKey(markingKey: string, file: File, seq: number): string {
  return `${markingKey}-upload-${seq}-${file.name}-${file.size}-${file.lastModified}`;
}

function formatMarkingSizeSummary(marking: WorkflowMarkingItem): string {
  if (marking.isManuscript) return "";
  const w = marking.widthMm.trim();
  const h = marking.heightMm.trim();
  if (!w && !h) return "";
  if (isTrueCircleShapeName(marking.shape)) {
    return `${w || h} mm diameter`;
  }
  if (w && h) return `${w} x ${h} mm`;
  return `${w || h} mm`;
}

export function MarkingStepEditor({
  marking,
  markingIndex,
  errors,
  isEditor,
  regionOptions,
  shapeOptions,
  colorOptions,
  letteringOptions,
  dateFormatOptions,
  referenceWorks,
  referenceWorksLoading,
  referenceWorksError,
  linkedCoverImages,
  disabled = false,
  onChange,
  onSwitchToEdit,
  onMoveImageToCover,
}: MarkingStepEditorProps) {
  const siteInfo = useSiteInfo();
  const brand = resolveSiteBrand(siteInfo);
  const primaryRegionLabel = regionFieldLabel(brand);
  const showSubregionCounty = hasSubregionCounty(brand);
  const regionLower = brand.regionLabel.toLowerCase();
  const regionPluralLower = pluralizeLabel(brand.regionLabel).toLowerCase();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadSeqRef = useRef(0);

  const [postOffices, setPostOffices] = useState<PostOfficeOption[]>([]);
  const [loadingTowns, setLoadingTowns] = useState(false);
  const [townOptionsError, setTownOptionsError] = useState<string | null>(null);
  const [townFocused, setTownFocused] = useState(false);

  const [countyOptions, setCountyOptions] = useState<CountyOption[]>([]);
  const [loadingCounties, setLoadingCounties] = useState(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [catalogCodeLoading, setCatalogCodeLoading] = useState(false);
  const [catalogCodeError, setCatalogCodeError] = useState<string | null>(null);

  const [dropActive, setDropActive] = useState(false);
  const [coverLikeImageKeys, setCoverLikeImageKeys] = useState<string[]>([]);
  const [lowResolutionImageKeys, setLowResolutionImageKeys] = useState<string[]>([]);
  const [cropTargetKey, setCropTargetKey] = useState<string | null>(null);
  const [rotateTargetKey, setRotateTargetKey] = useState<string | null>(null);

  const [selectedCoverCropIndex, setSelectedCoverCropIndex] = useState(0);
  const [coverCropDialogOpen, setCoverCropDialogOpen] = useState(false);

  useEffect(() => {
    setCropTargetKey(null);
    setRotateTargetKey(null);
    setCoverCropDialogOpen(false);
    setCatalogCodeError(null);
    setDropActive(false);
    setTownFocused(false);
  }, [marking.key]);

  useEffect(() => {
    let cancelled = false;
    setLoadingTowns(true);
    setTownOptionsError(null);
    getPostOffices()
      .then((rows) => {
        if (!cancelled) setPostOffices(rows);
      })
      .catch((err) => {
        if (!cancelled) {
          setTownOptionsError(err instanceof Error ? err.message : "Failed to load towns");
          setPostOffices([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingTowns(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const matchedRegion = useMemo(() => {
    const wanted = marking.state.trim().toLowerCase();
    if (!wanted) return null;
    return (
      regionOptions.find(
        (opt) =>
          opt.value.toLowerCase() === wanted ||
          opt.label.toLowerCase() === wanted ||
          (opt.abbrev ?? "").toLowerCase() === wanted,
      ) ?? null
    );
  }, [marking.state, regionOptions]);

  const stateRegionId = matchedRegion?.id ?? null;

  useEffect(() => {
    if (!showSubregionCounty || stateRegionId == null) {
      setCountyOptions([]);
      return;
    }
    let cancelled = false;
    setLoadingCounties(true);
    getCountyRegions(stateRegionId)
      .then((rows) => {
        if (!cancelled) setCountyOptions(rows);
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
    if (!marking.countyId || marking.countyName.trim() || countyOptions.length === 0) return;
    const matched = countyOptions.find((c) => String(c.id) === marking.countyId);
    if (!matched) return;
    onChangeRef.current((prev) =>
      prev.countyId === marking.countyId && !prev.countyName.trim()
        ? { ...prev, countyName: matched.name }
        : prev,
    );
  }, [marking.countyId, marking.countyName, countyOptions]);

  const townOptions = useMemo(() => {
    const candidates = new Set<string>();
    const rawState = marking.state.trim().toLowerCase();
    if (rawState) candidates.add(rawState);
    if (matchedRegion?.value) candidates.add(matchedRegion.value.trim().toLowerCase());
    if (matchedRegion?.label) candidates.add(matchedRegion.label.trim().toLowerCase());
    if (matchedRegion?.abbrev) candidates.add(matchedRegion.abbrev.trim().toLowerCase());
    if (candidates.size === 0) return [];

    const seen = new Set<string>();
    const towns: Array<{ value: string; label: string; id: number }> = [];
    for (const facility of postOffices) {
      const facilityState = (facility.state || "").trim().toLowerCase();
      const facilityTown = (facility.town || "").trim();
      if (!facilityTown || !candidates.has(facilityState)) continue;
      const key = facilityTown.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      towns.push({ value: facilityTown, label: facilityTown, id: facility.id });
    }
    towns.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: "base" }));
    return towns;
  }, [postOffices, marking.state, matchedRegion]);

  const normalizedType = normalizeMarkingType(marking.type);
  const isTownmark = normalizedType === "TOWNMARK";
  const isRatemark = normalizedType === "RATEMARK";
  const isHandstamped = !marking.isManuscript;
  const isCircularShape = isTrueCircleShapeName(marking.shape);

  const similar = useSimilarMarkings({
    state: marking.mode === "existing" ? "" : marking.state,
    town: marking.mode === "existing" ? "" : marking.town,
    type: marking.mode === "existing" ? "" : marking.type,
    inscription: marking.mode === "existing" ? "" : marking.inscriptionTxt,
    shapeId: marking.shapeId ?? shapeOptions.find((opt) => opt.name === marking.shape)?.id ?? null,
    color: marking.color,
    isManuscript: marking.isManuscript,
    widthMm: marking.widthMm,
    heightMm: marking.heightMm,
    excludeId: marking.markingId,
  });

  const similarRows = useMemo(
    () => similar.rows.map(describeSimilarMarking),
    [similar.rows],
  );
  const similarHint =
    !marking.shape.trim() || !marking.color.trim()
      ? "Choose a shape and color to narrow this list."
      : null;

  const datesSeenForCard: AssociatedDateSeen[] = useMemo(
    () =>
      marking.markingDatesSeen.map((d, idx) => ({
        id: d.id ?? -(idx + 1),
        date: d.date ?? null,
        granularity: resolveDateGranularity(d),
        dateYear: d.dateYear,
        dateMonth: d.dateMonth,
        dateDay: d.dateDay,
      })),
    [marking.markingDatesSeen],
  );

  const selectedDateFormatOption = useMemo(() => {
    const code = marking.dateFmt.trim().toLowerCase();
    if (!code) return null;
    return (
      dateFormatOptions.find(
        (opt) =>
          String(opt.description ?? "").trim().toLowerCase() === code ||
          String(opt.name ?? "").trim().toLowerCase() === code,
      ) ?? null
    );
  }, [marking.dateFmt, dateFormatOptions]);

  const coverLikeImageCount = useMemo(
    () => marking.gallery.filter((item) => coverLikeImageKeys.includes(item.key)).length,
    [marking.gallery, coverLikeImageKeys],
  );

  const lowResolutionImageCount = useMemo(
    () => marking.gallery.filter((item) => lowResolutionImageKeys.includes(item.key)).length,
    [marking.gallery, lowResolutionImageKeys],
  );

  const firstCoverLikeUpload = useMemo(
    () =>
      marking.gallery.find(
        (item): item is Extract<WorkflowGalleryItem, { kind: "pending" }> =>
          item.kind === "pending" && coverLikeImageKeys.includes(item.key),
      ) ?? null,
    [marking.gallery, coverLikeImageKeys],
  );

  const cropTarget = useMemo(
    () =>
      marking.gallery.find(
        (item): item is Extract<WorkflowGalleryItem, { kind: "pending" }> =>
          item.kind === "pending" && item.key === cropTargetKey,
      ) ?? null,
    [marking.gallery, cropTargetKey],
  );

  const rotateTarget = useMemo(
    () =>
      marking.gallery.find(
        (item): item is Extract<WorkflowGalleryItem, { kind: "pending" }> =>
          item.kind === "pending" && item.key === rotateTargetKey,
      ) ?? null,
    [marking.gallery, rotateTargetKey],
  );

  const clampedCoverCropIndex =
    linkedCoverImages.length > 0
      ? Math.min(selectedCoverCropIndex, linkedCoverImages.length - 1)
      : 0;
  const activeCoverImageForCrop = linkedCoverImages[clampedCoverCropIndex] ?? null;

  if (marking.mode === "existing") {
    const thumbUrl =
      (marking.existingRecord?.mainImage?.imageUrl
        ? normalizeImageUrl(marking.existingRecord.mainImage.imageUrl)
        : null) ||
      (marking.currentCatalogImages[0]
        ? normalizeImageUrl(marking.currentCatalogImages[0].imageUrl)
        : null);
    const codeLabel =
      marking.catalogCode ||
      marking.existingRecord?.code ||
      (marking.markingId != null ? `Marking #${marking.markingId}` : `Marking ${markingIndex + 1}`);
    const locationText = [marking.town, marking.state].filter(Boolean).join(", ");
    const typeLabel =
      (normalizedType && ENTRY_LABELS.markingType[normalizedType]) || marking.type || "Marking";
    const sizeText = formatMarkingSizeSummary(marking);
    const details = [
      marking.isManuscript ? "Manuscript" : marking.shape,
      marking.color,
      sizeText,
    ]
      .filter((part) => Boolean(part && part.trim()))
      .join(" | ");

    return (
      <div className="space-y-4" data-testid="marking-existing-summary">
        <div className="flex flex-col sm:flex-row gap-4 rounded-lg border border-border bg-muted/20 p-4">
          <div className="h-32 w-32 shrink-0 rounded border border-border bg-muted flex items-center justify-center overflow-hidden">
            {thumbUrl ? (
              <img src={thumbUrl} alt={codeLabel} className="max-h-full max-w-full object-contain" />
            ) : (
              <span className="text-xs text-muted-foreground text-center px-2">No image</span>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-foreground">{codeLabel}</h3>
              <Badge variant="secondary">Existing Marking</Badge>
              <Badge variant="outline">{typeLabel}</Badge>
            </div>
            {locationText && (
              <p className="text-sm font-medium text-foreground">{locationText}</p>
            )}
            {marking.inscriptionTxt.trim() && (
              <p className="text-sm text-foreground">
                <span className="text-muted-foreground">Inscription: </span>
                &quot;{marking.inscriptionTxt.trim()}&quot;
              </p>
            )}
            {details && <p className="text-sm text-muted-foreground">{details}</p>}
            {onSwitchToEdit && (
              <div className="pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={onSwitchToEdit}
                >
                  <Pencil className="mr-1.5 h-3.5 w-3.5" />
                  Propose edit to this Marking
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const isEditMode = marking.mode === "edit";
  const currentImagesLead = isEditMode && marking.currentCatalogImages.length > 0;
  const showRecordedDateRange = isEditor && marking.markingDatesSeen.length > 0;
  const normalizedReviewStatus = String(marking.reviewStatus ?? "").trim().toLowerCase();

  const inscriptionLabel =
    normalizedType === "RATEMARK"
      ? "Ratemark Text"
      : normalizedType === "AUXMARK"
        ? "Auxmark Text"
        : normalizedType === "TOWNMARK"
          ? "Townmark Text"
          : "Inscription Text";

  const lookupPostOfficeId = (townValue: string): number | null => {
    const cleanTown = townValue.trim().toLowerCase();
    if (!cleanTown) return null;
    const match = townOptions.find((opt) => opt.value.toLowerCase() === cleanTown);
    return match?.id ?? null;
  };

  const handleMarkingTypeChange = (value: string) => {
    const nextType = normalizeMarkingType(value);
    onChange((prev) => {
      let nextShape = prev.shape;
      let nextShapeId = prev.shapeId;
      if (
        prev.mode === "new" &&
        !prev.isManuscript &&
        !prev.shape.trim() &&
        (nextType === "RATEMARK" || nextType === "AUXMARK")
      ) {
        const circleOpt =
          shapeOptions.find((opt) => shapeCodeFromName(opt.name) === "C") ??
          shapeOptions.find((opt) => opt.name.trim().toUpperCase() === "CIRCLE");
        if (circleOpt) {
          nextShape = circleOpt.name;
          nextShapeId = circleOpt.id;
        }
      }
      return {
        ...prev,
        type: value,
        shape: nextShape,
        shapeId: nextShapeId,
      };
    });
  };

  const handleSuggestCatalogCode = async () => {
    const stateVal = marking.state.trim();
    if (!stateVal) {
      setCatalogCodeError(`Select a ${regionLower} before suggesting a Catalog Marking code.`);
      return;
    }
    setCatalogCodeLoading(true);
    setCatalogCodeError(null);
    try {
      const suggestion = await getDirectCatalogCodeSuggestion({
        subjectType: "MARKING",
        state: stateVal,
        referenceWorkIds: marking.referenceWorkIds,
        excludeId: marking.markingId,
      });
      onChange((prev) => ({ ...prev, catalogCode: suggestion.catalogCode }));
    } catch (err) {
      setCatalogCodeError(
        err instanceof Error ? err.message : "Could not generate Catalog Marking code.",
      );
    } finally {
      setCatalogCodeLoading(false);
    }
  };

  const handleLiveDatesChanged = async () => {
    if (marking.markingId == null) return;
    const data = await getMarkingByIdRaw(marking.markingId);
    if (!data) throw new Error("Could not reload the Marking dates.");
    const refreshed = mapApiMarkingToRecord(data);
    const earliest = partialDateInputFromDateSeen({
      date: refreshed.earliestSeen,
      granularity: refreshed.earliestSeenGranularity,
    });
    const latest = partialDateInputFromDateSeen({
      date: refreshed.latestSeen,
      granularity: refreshed.latestSeenGranularity,
    });
    const nextDates: WorkflowMarkingDateRow[] = refreshed.datesSeen.map((d) => ({
      id: d.id,
      dateYear: d.dateYear,
      dateMonth: d.dateMonth,
      dateDay: d.dateDay,
      date: d.date,
      granularity: d.granularity,
    }));
    onChange((prev) => ({
      ...prev,
      markingDatesSeen: nextDates,
      erd: partialDateKey(prev.erd) === partialDateKey(prev.erdBaseline) ? earliest : prev.erd,
      lrd: partialDateKey(prev.lrd) === partialDateKey(prev.lrdBaseline) ? latest : prev.lrd,
      erdBaseline: earliest,
      lrdBaseline: latest,
    }));
  };

  const handleDraftDatesChange = (rows: AssociatedDateSeen[]) => {
    const nextDates: WorkflowMarkingDateRow[] = rows.map((d) => ({
      id: d.id,
      dateYear: d.dateYear,
      dateMonth: d.dateMonth,
      dateDay: d.dateDay,
      date: d.date,
      granularity: d.granularity,
    }));
    onChange((prev) => ({ ...prev, markingDatesSeen: nextDates }));
  };

  const appendPendingFiles = (files: FileList | File[] | null, opts?: { skipWrongKindCheck?: boolean }) => {
    if (!files || (Array.isArray(files) && files.length === 0)) return;
    const list = Array.isArray(files) ? files : Array.from(files);
    const additions: WorkflowGalleryItem[] = [];
    for (const file of list) {
      const mime = (file.type || "").toLowerCase();
      if (!ALLOWED_IMAGE_TYPES.includes(mime)) continue;
      if (file.size > MAX_IMAGE_SIZE_MB * 1024 * 1024) continue;
      uploadSeqRef.current += 1;
      const key = makeUploadKey(marking.key, file, uploadSeqRef.current);
      additions.push({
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
    if (additions.length === 0) return;

    onChange((prev) => ({
      ...prev,
      noMarkingImage: false,
      gallery: [...prev.gallery, ...additions],
    }));

    if (fileInputRef.current) fileInputRef.current.value = "";

    for (const item of additions) {
      if (item.kind !== "pending") continue;
      const { key, upload } = item;
      if (!opts?.skipWrongKindCheck) {
        void measureImageFile(upload.file).then((dimensions) => {
          if (!dimensions || !looksLikeWrongKind(dimensions, "MARKING")) return;
          setCoverLikeImageKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
        });
      }
      void measureImageDpi(upload.file).then((dpi) => {
        if (!isBelowPreferredImageDpi(dpi)) return;
        setLowResolutionImageKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
      });
    }
  };

  const replacePendingUpload = (key: string, file: File, remeasureShape: boolean) => {
    const target = marking.gallery.find((item) => item.kind === "pending" && item.key === key);
    if (target?.kind !== "pending") return;
    URL.revokeObjectURL(target.upload.previewUrl);
    const previewUrl = URL.createObjectURL(file);
    onChange((prev) => ({
      ...prev,
      gallery: prev.gallery.map((item) =>
        item.kind === "pending" && item.key === key
          ? { ...item, upload: { ...item.upload, file, previewUrl } }
          : item,
      ),
    }));
    if (remeasureShape) {
      setCoverLikeImageKeys((prev) => prev.filter((k) => k !== key));
      void measureImageFile(file).then((dimensions) => {
        if (!dimensions || !looksLikeWrongKind(dimensions, "MARKING")) return;
        setCoverLikeImageKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
      });
    }
  };

  const removeGalleryAt = (index: number) => {
    const target = marking.gallery[index];
    if (!target) return;
    if (target.kind === "pending") {
      URL.revokeObjectURL(target.upload.previewUrl);
    }
    const existingUrlKey =
      target.kind === "existing" ? normalizeImageUrl(target.img.imageUrl) || target.key : null;
    setCoverLikeImageKeys((prev) => prev.filter((k) => k !== target.key));
    setLowResolutionImageKeys((prev) => prev.filter((k) => k !== target.key));
    onChange((prev) => ({
      ...prev,
      gallery: prev.gallery.filter((_, i) => i !== index),
      removedExistingImageKeys:
        !isEditMode && existingUrlKey && !prev.removedExistingImageKeys.includes(existingUrlKey)
          ? [...prev.removedExistingImageKeys, existingUrlKey]
          : prev.removedExistingImageKeys,
    }));
  };

  const handleMoveWholeCoverUpload = () => {
    if (!firstCoverLikeUpload || !onMoveImageToCover) return;
    const { key, upload } = firstCoverLikeUpload;
    onMoveImageToCover(upload.file, upload.description);
    URL.revokeObjectURL(upload.previewUrl);
    setCoverLikeImageKeys((prev) => prev.filter((k) => k !== key));
    setLowResolutionImageKeys((prev) => prev.filter((k) => k !== key));
    onChange((prev) => ({
      ...prev,
      gallery: prev.gallery.filter((item) => item.key !== key),
    }));
  };

  const setNoMarkingImageChecked = (checked: boolean) => {
    if (!checked) {
      onChange((prev) => ({ ...prev, noMarkingImage: false }));
      return;
    }
    const removedKeys: string[] = [];
    for (const item of marking.gallery) {
      if (item.kind === "pending") {
        URL.revokeObjectURL(item.upload.previewUrl);
      } else {
        const urlKey = normalizeImageUrl(item.img.imageUrl) || item.key;
        if (urlKey) removedKeys.push(urlKey);
      }
    }
    setCoverLikeImageKeys([]);
    setLowResolutionImageKeys([]);
    onChange((prev) => {
      const nextRemoved = [...prev.removedExistingImageKeys];
      for (const k of removedKeys) {
        if (!nextRemoved.includes(k)) nextRemoved.push(k);
      }
      return {
        ...prev,
        noMarkingImage: true,
        gallery: [],
        removedExistingImageKeys: nextRemoved,
      };
    });
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const moveGalleryBy = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    onChange((prev) => {
      if (target < 0 || target >= prev.gallery.length) return prev;
      const next = prev.gallery.slice();
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, gallery: next };
    });
  };

  const setGalleryDefault = (index: number) => {
    if (index <= 0 || currentImagesLead) return;
    onChange((prev) => {
      if (index >= prev.gallery.length) return prev;
      const next = prev.gallery.slice();
      const [picked] = next.splice(index, 1);
      next.unshift(picked);
      return { ...prev, gallery: next };
    });
  };

  const setGalleryTracingAt = (index: number, tracing: boolean) => {
    onChange((prev) => ({
      ...prev,
      gallery: prev.gallery.map((item, i) => {
        if (i !== index) return item;
        return item.kind === "pending"
          ? { ...item, upload: { ...item.upload, tracing } }
          : { ...item, img: { ...item.img, isTracing: tracing } };
      }),
    }));
  };

  const handleReferenceWorkIdsChange = (ids: number[]) => {
    onChange((prev) => {
      const nextDetails: Record<number, ReferenceDetailInput> = {};
      for (const id of ids) {
        nextDetails[id] = prev.referenceDetailsById[id] ?? { pageNumber: "", citationUrl: "" };
      }
      return {
        ...prev,
        referenceWorkIds: ids,
        referenceDetailsById: nextDetails,
      };
    });
  };

  const handleReferenceDetailChange = (workId: number, detail: ReferenceDetailInput) => {
    onChange((prev) => ({
      ...prev,
      referenceDetailsById: {
        ...prev.referenceDetailsById,
        [workId]: detail,
      },
    }));
  };

  const renderBoundaryDateFields = (
    title: string,
    baseId: string,
    value: PartialDateInput,
    onChangeValue: (next: PartialDateInput) => void,
    error: string | undefined,
  ) => (
    <div id={baseId} className="space-y-2">
      <Label className="text-sm font-normal">{title}</Label>
      <PartialDateFields
        idPrefix={baseId}
        value={value}
        onChange={onChangeValue}
        disabled={disabled}
        error={error}
        showUnknown
      />
    </div>
  );

  const selectedDateFormatSummary = selectedDateFormatOption
    ? selectedDateFormatOption.description || selectedDateFormatOption.name
    : marking.dateFmt.trim() || "Select Date format";

  return (
    <div className="space-y-6">
      {normalizedReviewStatus === "needs_revision" && (
        <div className="text-sm rounded-md border border-orange-500/30 bg-orange-500/5 px-3 py-2 space-y-1">
          <p className="font-medium text-foreground">Editor requested changes</p>
          {marking.reviewNotes?.trim() ? (
            <p className="text-muted-foreground whitespace-pre-wrap">{marking.reviewNotes.trim()}</p>
          ) : (
            <p className="text-muted-foreground">
              Update this marking below, then submit to send it back for review.
            </p>
          )}
        </div>
      )}
      {normalizedReviewStatus === "rejected" && (
        <div className="text-sm rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 space-y-1">
          <p className="font-medium text-destructive">Marking submission was rejected</p>
          {marking.reviewNotes?.trim() ? (
            <p className="text-muted-foreground whitespace-pre-wrap">{marking.reviewNotes.trim()}</p>
          ) : (
            <p className="text-muted-foreground">
              Update this marking below, then submit to send it for review again.
            </p>
          )}
        </div>
      )}

      {marking.copySourceLabel && (
        <div className="rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
          {marking.copySourceLabel}. Change what differs; images, dates, and the catalog code are not copied.
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor="marking-type">
            Marking Type <span className="text-destructive" aria-hidden="true">*</span>
          </Label>
          <FieldHelp label="Marking Type">{MARKING_TYPE_HELP}</FieldHelp>
        </div>
        <Select
          value={marking.type || undefined}
          disabled={disabled}
          onValueChange={handleMarkingTypeChange}
        >
          <SelectTrigger
            id="marking-type"
            className={cn(errors.type && "border-destructive")}
          >
            <SelectValue placeholder="Select marking type..." />
          </SelectTrigger>
          <SelectContent>
            {MARKING_TYPE_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {errors.type && <p className="text-sm text-destructive">{errors.type}</p>}
      </div>

      <div className="flex items-center gap-2">
        <input
          id="manuscript"
          type="checkbox"
          className="h-4 w-4 accent-primary"
          checked={marking.isManuscript}
          disabled={disabled}
          onChange={(e) => {
            const next = e.target.checked;
            onChange((prev) =>
              next
                ? {
                    ...prev,
                    isManuscript: true,
                    shape: "",
                    shapeId: null,
                    widthMm: "",
                    heightMm: "",
                    letteringId: "",
                    impression: "",
                    isIrreg: false,
                  }
                : {
                    ...prev,
                    isManuscript: false,
                    impression: prev.impression || "Normal",
                  },
            );
          }}
        />
        <Label htmlFor="manuscript">Manuscript</Label>
        <FieldHelp label="Manuscript">{MANUSCRIPT_HELP}</FieldHelp>
      </div>

      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor="state">
            {primaryRegionLabel} <span className="text-destructive" aria-hidden="true">*</span>
          </Label>
          <FieldHelp label={primaryRegionLabel}>{STATE_HELP}</FieldHelp>
        </div>
        <SearchableSelect
          id="state"
          value={marking.state}
          disabled={disabled}
          onValueChange={(value) => {
            onChange((prev) => {
              const changed = prev.state !== value;
              return {
                ...prev,
                state: value,
                ...(changed
                  ? {
                      countyId: "",
                      countyName: "",
                      countyProposed: "",
                      postOfficeId: null,
                    }
                  : {}),
              };
            });
          }}
          placeholder={`Select ${regionLower}...`}
          options={regionOptions.map((opt) => ({ value: opt.value, label: opt.label }))}
          searchPlaceholder={`Search ${regionPluralLower}...`}
          emptyMessage={`No ${regionLower} found.`}
          aria-label={primaryRegionLabel}
          triggerClassName={errors.state ? "border-destructive" : ""}
        />
        {errors.state && <p className="text-sm text-destructive">{errors.state}</p>}
      </div>

      {showSubregionCounty && (
        <div className="space-y-2">
          <div className="flex items-center gap-1">
            <Label htmlFor="county">County</Label>
            <FieldHelp label="County">{COUNTY_HELP}</FieldHelp>
          </div>
          <SearchableSelect
            id="county"
            value={marking.countyId}
            onValueChange={(value) => {
              const matchedCounty = countyOptions.find((c) => String(c.id) === value);
              onChange((prev) => ({
                ...prev,
                countyId: value,
                countyName: matchedCounty?.name ?? "",
                countyProposed: value ? "" : prev.countyProposed,
              }));
            }}
            placeholder="Select county (optional)..."
            options={countyOptions.map((c) => ({ value: String(c.id), label: c.name }))}
            disabled={disabled || stateRegionId == null}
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
              value={marking.countyProposed}
              onChange={(e) =>
                onChange((prev) => ({ ...prev, countyProposed: e.target.value }))
              }
              maxLength={200}
              disabled={disabled || stateRegionId == null || marking.countyId !== ""}
              placeholder="Type the county's name if it is missing from the list"
              aria-label="County not listed"
            />
            <p className="text-xs text-muted-foreground">
              An Editor will add a county that is missing from the list before approving.
            </p>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor="town">
            Town/City {!isEditMode && <span className="text-destructive" aria-hidden="true">*</span>}
          </Label>
          <FieldHelp label="Town/City">{TOWN_HELP}</FieldHelp>
        </div>
        <div className="relative">
          <Input
            id="town"
            type="text"
            autoComplete="off"
            value={marking.town}
            onChange={(e) => {
              const cleaned = sanitizeTown(e.target.value);
              const poId = lookupPostOfficeId(cleaned);
              onChange((prev) => ({ ...prev, town: cleaned, postOfficeId: poId }));
            }}
            onFocus={() => setTownFocused(true)}
            onBlur={() => {
              window.setTimeout(() => setTownFocused(false), 120);
            }}
            placeholder={
              marking.state ? "Type a town or pick a suggestion" : `Select ${regionLower} first`
            }
            aria-label="Town or city"
            aria-autocomplete="list"
            aria-expanded={townFocused && Boolean(marking.state)}
            disabled={disabled || !marking.state}
            className={cn(errors.town && "border-destructive")}
          />
          {townFocused &&
            marking.state &&
            (() => {
              const needle = marking.town.trim().toLowerCase();
              const matches = needle
                ? townOptions.filter((opt) => opt.label.toLowerCase().includes(needle))
                : townOptions;
              const limited = matches.slice(0, 25);
              if (limited.length === 0) return null;
              return (
                <ul
                  role="listbox"
                  className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-md border border-border bg-popover py-1 shadow-md"
                >
                  {limited.map((opt) => (
                    <li
                      key={opt.value}
                      role="option"
                      aria-selected={opt.value === marking.town}
                      className="cursor-pointer px-3 py-1.5 text-sm hover:bg-accent hover:text-accent-foreground"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        const cleaned = sanitizeTown(opt.value);
                        onChange((prev) => ({
                          ...prev,
                          town: cleaned,
                          postOfficeId: opt.id,
                        }));
                        setTownFocused(false);
                      }}
                    >
                      {opt.label}
                    </li>
                  ))}
                </ul>
              );
            })()}
        </div>
        {loadingTowns && marking.state ? (
          <p className="text-xs text-muted-foreground">Loading town suggestions...</p>
        ) : townOptionsError && marking.state ? (
          <p className="text-xs text-destructive">{townOptionsError}</p>
        ) : (
          <p className="text-xs text-muted-foreground">
            Start typing to see suggestions for the selected {regionLower}. Unrecognized names are accepted as new towns.
          </p>
        )}
        {errors.town && <p className="text-sm text-destructive">{errors.town}</p>}
      </div>

      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor="inscription-text">
            {inscriptionLabel}{" "}
            {!isEditMode && <span className="text-destructive" aria-hidden="true">*</span>}
          </Label>
          <FieldHelp label={inscriptionLabel}>{INSCRIPTION_DEFINITION_HELP}</FieldHelp>
        </div>
        <Textarea
          id="inscription-text"
          placeholder="Exact text inscribed on the marking device (abbreviations/annotations)."
          value={marking.inscriptionTxt}
          onChange={(e) => onChange((prev) => ({ ...prev, inscriptionTxt: e.target.value }))}
          rows={3}
          disabled={disabled}
          className={cn(errors.inscriptionTxt && "border-destructive")}
        />
        <p className="text-sm text-muted-foreground">{INSCRIPTION_TEXT_HELP}</p>
        {errors.inscriptionTxt && (
          <p className="text-sm text-destructive">{errors.inscriptionTxt}</p>
        )}
      </div>

      {isHandstamped && (
        <div className="space-y-2">
          <div className="flex items-center gap-1">
            <Label htmlFor="shape">Shape</Label>
            <FieldHelp label="Shape">{SHAPE_HELP}</FieldHelp>
          </div>
          <SearchableSelect
            id="shape"
            value={marking.shape}
            disabled={disabled}
            onValueChange={(value) => {
              const matched = shapeOptions.find((opt) => opt.name === value);
              onChange((prev) => ({
                ...prev,
                shape: value,
                shapeId: matched?.id ?? null,
              }));
            }}
            placeholder="Select shape..."
            options={shapeOptions.map((s) => ({ value: s.name, label: s.name }))}
            searchPlaceholder="Search shapes..."
            emptyMessage="No shape found."
            aria-label="Marking shape"
          />
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor="color">Color</Label>
          <FieldHelp label="Color">{COLOR_HELP}</FieldHelp>
        </div>
        <Select
          value={marking.color || undefined}
          disabled={disabled}
          onValueChange={(value) => {
            const matched = colorOptions.find((c) => c.name === value);
            onChange((prev) => ({
              ...prev,
              color: value,
              colorId: matched?.id ?? null,
            }));
          }}
        >
          <SelectTrigger id="color">
            <SelectValue placeholder="Select color..." />
          </SelectTrigger>
          <SelectContent>
            {colorOptions.map((c) => (
              <SelectItem key={c.id} value={c.name}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <SimilarEntriesPanel
        noun="Markings"
        rows={similarRows}
        totalCount={similar.matchCount + similar.relatedCount}
        loading={similar.loading}
        hint={similarHint}
      />

      {isHandstamped && isTownmark && (
        <div className="space-y-2" id="date-format">
          <Label>Date format</Label>
          <p className="text-sm text-muted-foreground">{DATE_FORMAT_HELP}</p>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                className="w-full justify-between"
                disabled={disabled}
              >
                {selectedDateFormatSummary}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="w-[var(--radix-dropdown-menu-trigger-width)] max-h-64 overflow-auto">
              <DropdownMenuRadioGroup
                value={selectedDateFormatOption ? String(selectedDateFormatOption.id) : ""}
                onValueChange={(value) => {
                  if (!value) {
                    onChange((prev) => ({ ...prev, dateFmt: "" }));
                    return;
                  }
                  const opt = dateFormatOptions.find((o) => String(o.id) === value);
                  const code = opt ? opt.description || opt.name : "";
                  onChange((prev) => ({ ...prev, dateFmt: code }));
                }}
              >
                <DropdownMenuRadioItem value="">None</DropdownMenuRadioItem>
                {dateFormatOptions.map((opt) => {
                  const code = opt.description || opt.name;
                  const meaning = opt.name && opt.name !== opt.description ? opt.name : "";
                  return (
                    <DropdownMenuRadioItem key={opt.id} value={String(opt.id)}>
                      {meaning ? `${code} - ${meaning}` : code}
                    </DropdownMenuRadioItem>
                  );
                })}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}

      {isEditor && (
        <div className="space-y-4 rounded-lg border border-border bg-muted/15 p-4">
          <div className="space-y-2">
            <div className="flex items-center gap-1">
              <Label htmlFor="catalog-code">Catalog Marking code</Label>
              <FieldHelp label="Catalog Marking code">{CATALOG_CODE_HELP}</FieldHelp>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                id="catalog-code"
                value={marking.catalogCode}
                onChange={(e) => {
                  const value = e.target.value;
                  onChange((prev) => ({ ...prev, catalogCode: value }));
                  if (catalogCodeError) setCatalogCodeError(null);
                }}
                placeholder={catalogCodeLoading ? "Generating..." : "e.g. APMC-VA-M0001"}
                disabled={disabled || catalogCodeLoading}
                className="flex-1"
              />
              <Button
                type="button"
                variant="outline"
                disabled={disabled || catalogCodeLoading}
                onClick={() => void handleSuggestCatalogCode()}
              >
                {catalogCodeLoading ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="mr-1.5 h-4 w-4" />
                )}
                Suggest code
              </Button>
            </div>
            {catalogCodeError && (
              <p className="text-sm text-destructive">{catalogCodeError}</p>
            )}
          </div>

          {isEditMode && marking.canEditDates && marking.markingId != null && (
            <DatesSeenCard
              markingId={marking.markingId}
              datesSeen={datesSeenForCard}
              onChanged={handleLiveDatesChanged}
            />
          )}
          {!isEditMode && (
            <DatesSeenCard
              datesSeen={datesSeenForCard}
              onDatesChange={handleDraftDatesChange}
            />
          )}

          {showRecordedDateRange && (
            <div className="space-y-2 pt-2 border-t border-border">
              <Label>Recorded date range</Label>
              <p className="text-sm text-muted-foreground">
                Enter the earliest (ERD) and latest (LRD) recorded date status. Use date
                components when known, or select Date unknown.
              </p>
              {isEditMode && (
                <p className="text-sm text-muted-foreground">
                  Saving adds these as observations; it does not replace existing dates.
                  {marking.canEditDates && " Use Dates seen above to correct or remove individual dates."}
                </p>
              )}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {renderBoundaryDateFields(
                  "Earliest (ERD)",
                  "marking-erd",
                  marking.erd,
                  (next) => onChange((prev) => ({ ...prev, erd: next })),
                  errors.erd,
                )}
                {renderBoundaryDateFields(
                  "Latest (LRD)",
                  "marking-lrd",
                  marking.lrd,
                  (next) => onChange((prev) => ({ ...prev, lrd: next })),
                  errors.lrd,
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor="description">Description</Label>
          <FieldHelp label="Description">{DESCRIPTION_HELP}</FieldHelp>
        </div>
        <Textarea
          id="description"
          placeholder="Details about the marking..."
          rows={4}
          value={marking.description}
          onChange={(e) => onChange((prev) => ({ ...prev, description: e.target.value }))}
          disabled={disabled}
        />
      </div>

      {isRatemark && (
        <div className="space-y-2">
          <div className="flex items-center gap-1">
            <Label htmlFor="rate-value">{rateValueLabel(brand.rateUnit)}</Label>
            <FieldHelp label="Rate Value">{rateValueHelp(brand.rateUnit)}</FieldHelp>
          </div>
          <Input
            id="rate-value"
            type="text"
            placeholder="e.g. 3 or 3.5"
            value={marking.rateVal}
            onChange={(e) => onChange((prev) => ({ ...prev, rateVal: e.target.value }))}
            disabled={disabled}
            className={cn(errors.rateVal && "border-destructive")}
          />
          {errors.rateVal && <p className="text-sm text-destructive">{errors.rateVal}</p>}
        </div>
      )}

      {isHandstamped && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-1">
                <Label htmlFor="width-mm">
                  {isCircularShape ? "Diameter (mm)" : "Width (mm)"}
                </Label>
                <FieldHelp label={isCircularShape ? "Diameter" : "Width"}>
                  {DIMENSIONS_HELP}
                </FieldHelp>
              </div>
              <Input
                id="width-mm"
                type="text"
                inputMode="decimal"
                placeholder="e.g. 34"
                value={marking.widthMm}
                onChange={(e) =>
                  onChange((prev) => ({ ...prev, widthMm: sanitizeMmInput(e.target.value) }))
                }
                disabled={disabled}
                className={cn(errors.widthMm && "border-destructive")}
                aria-label={isCircularShape ? "Diameter in millimeters" : "Width in millimeters"}
              />
              {errors.widthMm && <p className="text-sm text-destructive">{errors.widthMm}</p>}
            </div>
            {!isCircularShape && (
              <div className="space-y-2">
                <Label htmlFor="height-mm">Height (mm)</Label>
                <Input
                  id="height-mm"
                  type="text"
                  inputMode="decimal"
                  placeholder="e.g. 28"
                  value={marking.heightMm}
                  onChange={(e) =>
                    onChange((prev) => ({ ...prev, heightMm: sanitizeMmInput(e.target.value) }))
                  }
                  disabled={disabled}
                  className={cn(errors.heightMm && "border-destructive")}
                  aria-label="Height in millimeters"
                />
                {errors.heightMm && <p className="text-sm text-destructive">{errors.heightMm}</p>}
              </div>
            )}
          </div>
          {!isCircularShape && (
            <p className="text-xs text-muted-foreground -mt-2">
              Optional. If you enter one, enter both. Stored on the catalog as width x height (mm).
            </p>
          )}
        </>
      )}

      <ReferenceWorksSelector
        idPrefix="marking"
        referenceWorks={referenceWorks}
        loading={referenceWorksLoading}
        error={referenceWorksError}
        selectedIds={marking.referenceWorkIds}
        detailsById={marking.referenceDetailsById}
        detailErrorsById={errors.referenceDetailErrors}
        fieldError={errors.referenceWorks}
        disabled={disabled}
        onChangeSelectedIds={handleReferenceWorkIdsChange}
        onChangeDetail={handleReferenceDetailChange}
      />

      {isHandstamped && (
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center gap-1">
              <Label htmlFor="lettering">Lettering style</Label>
              <FieldHelp label="Lettering style">{LETTERING_HELP}</FieldHelp>
            </div>
            <Select
              value={marking.letteringId || undefined}
              disabled={disabled}
              onValueChange={(value) => onChange((prev) => ({ ...prev, letteringId: value }))}
            >
              <SelectTrigger id="lettering">
                <SelectValue placeholder="Select lettering style" />
              </SelectTrigger>
              <SelectContent>
                {letteringOptions
                  .filter((opt) => LETTERING_SEED_NAMES.has(opt.name))
                  .map((opt) => (
                    <SelectItem key={opt.id} value={String(opt.id)}>
                      {opt.name}
                    </SelectItem>
                  ))}
                {(() => {
                  const selected = letteringOptions.find(
                    (opt) => String(opt.id) === marking.letteringId,
                  );
                  if (!selected || LETTERING_SEED_NAMES.has(selected.name)) return null;
                  return (
                    <SelectItem key={`legacy-${selected.id}`} value={String(selected.id)}>
                      {selected.name} (legacy)
                    </SelectItem>
                  );
                })()}
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground">{LETTERING_HELP}</p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-1">
              <Label htmlFor="impression">Impression</Label>
              <FieldHelp label="Impression">{IMPRESSION_HELP}</FieldHelp>
            </div>
            <Select
              value={marking.impression || undefined}
              disabled={disabled}
              onValueChange={(value) => onChange((prev) => ({ ...prev, impression: value }))}
            >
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
              checked={marking.isIrreg}
              disabled={disabled}
              onChange={(e) => onChange((prev) => ({ ...prev, isIrreg: e.target.checked }))}
            />
            <Label htmlFor="is-irregular">Is Irregular</Label>
            <FieldHelp label="Is Irregular">{IRREGULAR_HELP}</FieldHelp>
          </div>
        </div>
      )}

      <div className="space-y-3">
        {currentImagesLead && (
          <div className="space-y-2" data-testid="current-marking-images">
            <Label>Already on this marking</Label>
            <div className="flex flex-wrap gap-2">
              {marking.currentCatalogImages.map((img, idx) => {
                const imgUrl = normalizeImageUrl(img.imageUrl);
                return (
                  <figure
                    key={imgUrl || `current-img-${idx}`}
                    className="w-24 rounded border bg-muted/30 overflow-hidden"
                  >
                    <img
                      src={imgUrl}
                      alt={`Current marking image ${idx + 1}`}
                      className="w-full aspect-square object-contain"
                    />
                    <figcaption className="px-1 py-0.5 text-[10px] text-muted-foreground truncate">
                      {idx === 0 ? "Default" : img.isTracing ? "Tracing" : "Photograph"}
                    </figcaption>
                  </figure>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">
              These stay as they are. New images you add below are placed after them.{" "}
              {isEditor && marking.markingId != null ? (
                <>
                  To remove, reorder, or crop them, use the{" "}
                  <Link to={`/record/${marking.markingId}`} className="underline">
                    marking page
                  </Link>
                  .
                </>
              ) : (
                "To change one, ask an Editor."
              )}
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label>
            {isEditMode ? "Add Marking Images" : "Marking Images"}
            {!isEditMode && <span className="text-destructive" aria-hidden="true"> *</span>}
          </Label>

          {linkedCoverImages.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {linkedCoverImages.length >= 2 && (
                <Select
                  value={String(clampedCoverCropIndex)}
                  disabled={disabled}
                  onValueChange={(v) => setSelectedCoverCropIndex(Number(v) || 0)}
                >
                  <SelectTrigger className="h-8 w-52 text-xs" aria-label="Select Cover image to crop from">
                    <SelectValue placeholder="Choose cover image..." />
                  </SelectTrigger>
                  <SelectContent>
                    {linkedCoverImages.map((img, idx) => (
                      <SelectItem key={`${img.coverKey}-${idx}`} value={String(idx)}>
                        {img.coverLabel} - {img.filename}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled || !activeCoverImageForCrop}
                onClick={() => setCoverCropDialogOpen(true)}
              >
                <Crop className="mr-1.5 h-3.5 w-3.5" />
                Crop from Cover image
              </Button>
            </div>
          )}
        </div>

        {errors.images && <p className="text-sm text-destructive">{errors.images}</p>}

        <input
          ref={fileInputRef}
          id="marking-images-input"
          type="file"
          accept={ALLOWED_IMAGE_TYPES.join(",")}
          multiple
          className="hidden"
          disabled={disabled}
          onChange={(e) => appendPendingFiles(e.target.files)}
        />
        <div
          id="marking-images-zone"
          role="presentation"
          tabIndex={disabled ? -1 : 0}
          onClick={() => {
            if (!disabled) fileInputRef.current?.click();
          }}
          onKeyDown={(e) => {
            if (disabled) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onDragEnter={(e) => {
            e.preventDefault();
            if (!disabled) setDropActive(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (!disabled) setDropActive(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            setDropActive(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDropActive(false);
            if (!disabled) appendPendingFiles(e.dataTransfer.files);
          }}
          className={cn(
            "border-2 border-dashed border-border rounded-lg p-6 text-center hover:border-primary/50 transition-colors cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring",
            dropActive && "border-primary bg-muted/40",
            errors.images && "border-destructive",
            disabled && "opacity-60 cursor-not-allowed",
          )}
        >
          {marking.gallery.length > 0 ? (
            <div className="space-y-4" onClick={(e) => e.stopPropagation()}>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {marking.gallery.map((item, idx) => {
                  const isCatalogDefault = idx === 0 && !currentImagesLead;
                  const src =
                    item.kind === "existing"
                      ? normalizeImageUrl(item.img.imageUrl)
                      : item.upload.previewUrl;
                  const captionLabel =
                    item.kind === "existing"
                      ? isEditMode
                        ? "Saved with draft"
                        : "Current image"
                      : item.upload.file.name || "New image";
                  const tracing =
                    item.kind === "existing"
                      ? item.img.isTracing === true
                      : item.upload.tracing;
                  const captionValue =
                    item.kind === "pending"
                      ? item.upload.description
                      : marking.savedCaptionEdits[item.key] ?? item.img.imageDescription;

                  return (
                    <div
                      key={item.key}
                      className="relative rounded border border-border bg-muted/30 overflow-hidden text-left"
                    >
                      {src ? (
                        <img
                          src={src}
                          alt={`Marking image ${idx + 1}`}
                          className="w-full aspect-square object-contain max-h-32 bg-background/50"
                        />
                      ) : (
                        <div className="w-full aspect-square max-h-32 flex items-center justify-center text-xs text-muted-foreground">
                          No preview
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2 px-2 py-1">
                        <span className="text-xs text-muted-foreground truncate">
                          {captionLabel}
                        </span>
                        {isCatalogDefault && (
                          <span className="text-[10px] uppercase font-semibold text-primary whitespace-nowrap">
                            Default
                          </span>
                        )}
                      </div>
                      <div className="px-2 pb-1">
                        <OpenFullSizeLink
                          file={item.kind === "pending" ? item.upload.file : undefined}
                          href={item.kind === "existing" ? src : undefined}
                        />
                      </div>
                      <ImageCaptionInput
                        id={`marking-caption-${markingIndex}-${idx}`}
                        value={captionValue}
                        onChange={(value) => {
                          if (item.kind === "pending") {
                            onChange((prev) => ({
                              ...prev,
                              gallery: prev.gallery.map((g) =>
                                g.key === item.key && g.kind === "pending"
                                  ? { ...g, upload: { ...g.upload, description: value } }
                                  : g,
                              ),
                            }));
                          } else {
                            onChange((prev) => ({
                              ...prev,
                              savedCaptionEdits: {
                                ...prev.savedCaptionEdits,
                                [item.key]: value,
                              },
                            }));
                          }
                        }}
                      />
                      <div className="flex items-center gap-2 px-2 pb-2">
                        <input
                          id={`marking-tracing-${markingIndex}-${idx}`}
                          type="checkbox"
                          className="h-4 w-4 accent-primary cursor-pointer"
                          checked={tracing}
                          disabled={disabled}
                          onChange={(e) => setGalleryTracingAt(idx, e.target.checked)}
                        />
                        <Label
                          htmlFor={`marking-tracing-${markingIndex}-${idx}`}
                          className="text-xs cursor-pointer"
                        >
                          Tracing
                        </Label>
                      </div>
                      <div className="flex items-center justify-between gap-1 px-2 pb-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          aria-label="Move image left"
                          disabled={idx === 0 || disabled}
                          onClick={() => moveGalleryBy(idx, -1)}
                        >
                          <ArrowLeft className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          aria-label="Move image right"
                          disabled={idx === marking.gallery.length - 1 || disabled}
                          onClick={() => moveGalleryBy(idx, 1)}
                        >
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                        {item.kind === "pending" && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            aria-label="Crop image"
                            title="Crop the marking out of this image"
                            disabled={disabled}
                            onClick={() => setCropTargetKey(item.key)}
                          >
                            <Crop className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {item.kind === "pending" && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            aria-label="Rotate image"
                            title="Rotate this image"
                            disabled={disabled}
                            onClick={() => setRotateTargetKey(item.key)}
                          >
                            <RotateCw className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {!currentImagesLead && (
                          <Button
                            type="button"
                            variant={isCatalogDefault ? "secondary" : "ghost"}
                            size="icon"
                            className="h-7 w-7"
                            aria-label="Set as default catalog thumbnail"
                            title="Set as default catalog thumbnail"
                            disabled={isCatalogDefault || disabled}
                            onClick={() => setGalleryDefault(idx)}
                          >
                            <Star className={cn("h-3.5 w-3.5", isCatalogDefault && "fill-current")} />
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="destructive"
                          size="icon"
                          className="h-7 w-7"
                          aria-label="Remove image"
                          disabled={disabled}
                          onClick={() => removeGalleryAt(idx)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">
                {currentImagesLead
                  ? "Use the arrows to order your new images; "
                  : "The first image in this list becomes the Catalog Search thumbnail. Use the arrows or the star button to change the order; "}
                check Tracing on hand-traced or computer-traced diagrams.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={() => fileInputRef.current?.click()}
              >
                Add more images
              </Button>
            </div>
          ) : (
            <div className="pointer-events-none">
              <Upload className="mx-auto h-10 w-10 text-muted-foreground mb-3" />
              <p className="text-sm text-muted-foreground mb-2">
                Click to upload or drag and drop (multiple allowed)
              </p>
              <p className="text-xs text-muted-foreground">
                PNG or JPG up to {MAX_IMAGE_SIZE_MB}MB each
              </p>
            </div>
          )}
        </div>

        {!isEditMode && (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={marking.noMarkingImage}
              onCheckedChange={(v) => setNoMarkingImageChecked(v === true)}
              disabled={disabled}
            />
            No image is available to upload
          </label>
        )}

        <WrongImageKindWarning
          expected="MARKING"
          count={coverLikeImageCount}
          editing={isEditMode}
          action={
            firstCoverLikeUpload ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={() => setCropTargetKey(firstCoverLikeUpload.key)}
                >
                  <Crop className="mr-1 h-3.5 w-3.5" />
                  Crop to the marking
                </Button>
                {onMoveImageToCover && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled}
                    onClick={handleMoveWholeCoverUpload}
                  >
                    Move image to Step 1 (Covers)
                  </Button>
                )}
              </div>
            ) : null
          }
        />

        <LowResolutionImageWarning count={lowResolutionImageCount} />

        <LocalCropImageDialog
          open={cropTarget != null}
          onOpenChange={(open) => {
            if (!open) setCropTargetKey(null);
          }}
          file={cropTarget?.upload.file ?? null}
          onCropped={(file) => {
            if (cropTarget) replacePendingUpload(cropTarget.key, file, true);
          }}
        />

        <LocalRotateImageDialog
          open={rotateTarget != null}
          onOpenChange={(open) => {
            if (!open) setRotateTargetKey(null);
          }}
          file={rotateTarget?.upload.file ?? null}
          onRotated={(file) => {
            if (rotateTarget) replacePendingUpload(rotateTarget.key, file, false);
          }}
        />

        <CropSelectionDialog
          open={coverCropDialogOpen && activeCoverImageForCrop != null}
          onOpenChange={setCoverCropDialogOpen}
          imageUrl={activeCoverImageForCrop?.imageUrl ?? null}
          title="Crop Marking from Cover image"
          description="Drag a box around the marking on this cover scan. A cropped copy is added to this marking without changing the cover image."
          saveLabel="Add cropped Marking image"
          onSave={async (rect, image, angle) => {
            if (!activeCoverImageForCrop) return "Cover image unavailable.";
            try {
              const sourceStub = new File(
                [],
                activeCoverImageForCrop.filename || "cover-image.png",
                { type: "image/png" },
              );
              const croppedFile = await cropImageFile(image, rect, sourceStub, angle);
              appendPendingFiles([croppedFile], { skipWrongKindCheck: true });
              return null;
            } catch (err) {
              return err instanceof Error ? err.message : "Could not crop this cover image.";
            }
          }}
        />
      </div>

      <div className="space-y-1">
        {marking.canChangeSubmitterName ? (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={marking.displaySubmitterName}
              onCheckedChange={(v) =>
                onChange((prev) => ({ ...prev, displaySubmitterName: v === true }))
              }
              disabled={disabled}
            />
            Would you like your name to display as the submitter?
          </label>
        ) : (
          <p className="text-xs text-muted-foreground">
            The original Contributor's public-name preference will stay unchanged.
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="marking-contributor-comment">Comment for editor</Label>
        <Textarea
          id="marking-contributor-comment"
          placeholder="Optional. Anything else you want the reviewing editor to know."
          rows={3}
          value={marking.contributorComment}
          onChange={(e) => onChange((prev) => ({ ...prev, contributorComment: e.target.value }))}
          disabled={disabled}
        />
      </div>
    </div>
  );
}

export default MarkingStepEditor;
