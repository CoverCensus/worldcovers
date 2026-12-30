import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Pencil,
  RotateCw,
  Star,
  Trash2,
  Upload,
} from "lucide-react";

import { CoverReviewBanner } from "@/components/CoverReviewBanner";
import { FieldHelp } from "@/components/FieldHelp";
import { ImageCaptionInput } from "@/components/ImageCaptionInput";
import { LocalRotateImageDialog } from "@/components/LocalRotateImageDialog";
import { LowResolutionImageWarning } from "@/components/LowResolutionImageWarning";
import { OpenFullSizeLink } from "@/components/OpenFullSizeLink";
import { PartialDateFields } from "@/components/PartialDateFields";
import { SimilarEntriesPanel } from "@/components/SimilarEntriesPanel";
import { WrongImageKindWarning } from "@/components/WrongImageKindWarning";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  COVER_DATE_HELP,
  COVER_DESCRIPTION_HELP,
  COVER_TYPE_HELP,
  INSTITUTIONAL_HELP,
  NO_COVER_IMAGE_HELP,
} from "@/labels/guidelines";
import { CARRIED_OVER_LABEL } from "@/lib/coverFromImageHandoff";
import { COVER_TYPE_OPTIONS, coverTypeLabel } from "@/lib/coverTypes";
import { isBelowPreferredImageDpi, measureImageDpi } from "@/lib/imageResolution";
import { looksLikeWrongKind, measureImageFile } from "@/lib/imageShape";
import { formatPartialDateInput } from "@/lib/partialDate";
import { findSimilarCovers } from "@/lib/similarEntries";
import type { ReferenceDetailInput } from "@/lib/submissionCitations";
import { isDraftSubmissionImage } from "@/lib/submissionImages";
import {
  ALLOWED_IMAGE_TYPES,
  MAX_IMAGE_SIZE_MB,
  type CoverFieldErrors,
  type WorkflowCoverItem,
  type WorkflowGalleryItem,
} from "@/lib/submissionWorkflow";
import { cn } from "@/lib/utils";
import { normalizeImageUrl, type AssociatedCover } from "@/services/markings";
import type { ReferenceWorkRecord } from "@/services/referenceWorks";

import { ReferenceWorksSelector } from "./ReferenceWorksSelector";
import { SubmitterNameField } from "./SubmitterNameField";

export interface CoverStepEditorProps {
  cover: WorkflowCoverItem;
  coverIndex: number;
  errors: CoverFieldErrors;
  referenceWorks: ReferenceWorkRecord[];
  referenceWorksLoading: boolean;
  referenceWorksError: string | null;
  siblingCovers?: AssociatedCover[];
  siblingMarkingId?: number | null;
  linkedMarkingCount: number;
  readOnlyLocation?: string | null;
  regionLabel?: string;
  disabled?: boolean;
  onChange: (updater: (prev: WorkflowCoverItem) => WorkflowCoverItem) => void;
  onSwitchToEdit?: () => void;
}

function makeUploadKey(coverKey: string, file: File, seq: number): string {
  return `${coverKey}-upload-${seq}-${file.name}-${file.size}-${file.lastModified}`;
}

export function CoverStepEditor({
  cover,
  coverIndex,
  errors,
  referenceWorks,
  referenceWorksLoading,
  referenceWorksError,
  siblingCovers,
  siblingMarkingId,
  linkedMarkingCount,
  readOnlyLocation,
  regionLabel = "State",
  disabled = false,
  onChange,
  onSwitchToEdit,
}: CoverStepEditorProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadSeqRef = useRef(0);
  const [dropActive, setDropActive] = useState(false);
  const [markingLikeImageKeys, setMarkingLikeImageKeys] = useState<string[]>([]);
  const [lowResolutionImageKeys, setLowResolutionImageKeys] = useState<string[]>([]);
  const [rotateTargetKey, setRotateTargetKey] = useState<string | null>(null);

  useEffect(() => {
    setRotateTargetKey(null);
    setDropActive(false);
  }, [cover.key]);

  const markingLikeImageCount = useMemo(
    () => cover.gallery.filter((item) => markingLikeImageKeys.includes(item.key)).length,
    [cover.gallery, markingLikeImageKeys],
  );

  const lowResolutionImageCount = useMemo(
    () => cover.gallery.filter((item) => lowResolutionImageKeys.includes(item.key)).length,
    [cover.gallery, lowResolutionImageKeys],
  );

  const rotateTarget = useMemo(
    () =>
      cover.gallery.find(
        (item): item is Extract<WorkflowGalleryItem, { kind: "pending" }> =>
          item.kind === "pending" && item.key === rotateTargetKey,
      ) ?? null,
    [cover.gallery, rotateTargetKey],
  );

  const similarCoverRows = useMemo(() => {
    if (!siblingCovers || siblingCovers.length === 0) return [];
    const targetMarkingId =
      siblingMarkingId != null && Number.isFinite(siblingMarkingId) && siblingMarkingId > 0
        ? siblingMarkingId
        : 0;
    const rows = findSimilarCovers(
      siblingCovers,
      { type: cover.type, coverDate: cover.coverDate },
      targetMarkingId,
      cover.coverId,
    );
    if (targetMarkingId > 0) return rows;
    return rows.map((row) => ({ ...row, href: `/covers/${row.id}` }));
  }, [siblingCovers, siblingMarkingId, cover.type, cover.coverDate, cover.coverId]);

  if (cover.mode === "existing") {
    const firstGalleryUrl =
      cover.gallery[0]?.kind === "existing"
        ? normalizeImageUrl(cover.gallery[0].img.imageUrl)
        : cover.gallery[0]?.kind === "pending"
          ? cover.gallery[0].upload.previewUrl
          : "";
    const thumbUrl = cover.existingSummary?.thumbnailUrl || firstGalleryUrl || null;
    const dateLabel =
      cover.existingSummary?.dateLabel || formatPartialDateInput(cover.coverDate) || "Date unknown";
    const typeText = coverTypeLabel(cover.type) || "Type unknown";
    const codeLabel =
      cover.catalogCode || (cover.coverId != null ? `Cover #${cover.coverId}` : `Cover ${coverIndex + 1}`);

    return (
      <div className="space-y-4" data-testid="cover-existing-summary">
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
              <Badge variant="secondary">Existing Cover</Badge>
              {cover.isInstitutional && <Badge variant="outline">Institutionally Owned</Badge>}
            </div>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <div>
                <dt className="inline text-muted-foreground">Type: </dt>
                <dd className="inline text-foreground">{typeText}</dd>
              </div>
              <div>
                <dt className="inline text-muted-foreground">Date: </dt>
                <dd className="inline text-foreground">{dateLabel}</dd>
              </div>
            </dl>
            {cover.existingSummary?.markingsSummary && (
              <p className="text-sm text-muted-foreground">
                <span className="font-medium text-foreground">Markings: </span>
                {cover.existingSummary.markingsSummary}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Linked to {linkedMarkingCount} {linkedMarkingCount === 1 ? "Marking" : "Markings"} in this submission.
            </p>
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
                  Edit this Cover
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const normalizedReviewStatus = String(cover.reviewStatus ?? "").trim().toLowerCase();

  const mergePickedFiles = (files: FileList | File[] | null) => {
    if (!files || (Array.isArray(files) && files.length === 0)) return;
    const list = Array.isArray(files) ? files : Array.from(files);
    const additions: WorkflowGalleryItem[] = [];
    for (const file of list) {
      const mime = (file.type || "").toLowerCase();
      if (!ALLOWED_IMAGE_TYPES.includes(mime)) continue;
      if (file.size > MAX_IMAGE_SIZE_MB * 1024 * 1024) continue;
      uploadSeqRef.current += 1;
      const key = makeUploadKey(cover.key, file, uploadSeqRef.current);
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
      noCoverImage: false,
      gallery: [...prev.gallery, ...additions],
    }));

    if (fileInputRef.current) fileInputRef.current.value = "";

    for (const item of additions) {
      if (item.kind !== "pending") continue;
      const { key, upload } = item;
      void measureImageFile(upload.file).then((dimensions) => {
        if (!dimensions || !looksLikeWrongKind(dimensions, "COVER")) return;
        setMarkingLikeImageKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
      });
      void measureImageDpi(upload.file).then((dpi) => {
        if (!isBelowPreferredImageDpi(dpi)) return;
        setLowResolutionImageKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
      });
    }
  };

  const replacePendingUpload = (key: string, file: File) => {
    const target = cover.gallery.find((item) => item.kind === "pending" && item.key === key);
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
  };

  const removeGalleryAt = (index: number) => {
    const target = cover.gallery[index];
    if (!target) return;
    if (target.kind === "pending") {
      URL.revokeObjectURL(target.upload.previewUrl);
    }
    const existingUrlKey =
      target.kind === "existing" ? normalizeImageUrl(target.img.imageUrl) || target.key : null;
    onChange((prev) => ({
      ...prev,
      gallery: prev.gallery.filter((_, i) => i !== index),
      removedExistingImageKeys:
        existingUrlKey && !prev.removedExistingImageKeys.includes(existingUrlKey)
          ? [...prev.removedExistingImageKeys, existingUrlKey]
          : prev.removedExistingImageKeys,
    }));
  };

  const setNoCoverImageChecked = (checked: boolean) => {
    if (!checked) {
      onChange((prev) => ({ ...prev, noCoverImage: false }));
      return;
    }
    const removedKeys: string[] = [];
    for (const item of cover.gallery) {
      if (item.kind === "pending") {
        URL.revokeObjectURL(item.upload.previewUrl);
      } else {
        const urlKey = normalizeImageUrl(item.img.imageUrl) || item.key;
        if (urlKey) removedKeys.push(urlKey);
      }
    }
    onChange((prev) => {
      const nextRemoved = [...prev.removedExistingImageKeys];
      for (const k of removedKeys) {
        if (!nextRemoved.includes(k)) nextRemoved.push(k);
      }
      return {
        ...prev,
        noCoverImage: true,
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
    if (index <= 0) return;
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

  const setPendingDescription = (key: string, description: string) => {
    onChange((prev) => ({
      ...prev,
      gallery: prev.gallery.map((item) =>
        item.key === key && item.kind === "pending"
          ? { ...item, upload: { ...item.upload, description } }
          : item,
      ),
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

  return (
    <div className="space-y-6">
      {(normalizedReviewStatus === "needs_revision" || normalizedReviewStatus === "pending") && (
        <CoverReviewBanner status={cover.reviewStatus} notes={cover.reviewNotes} />
      )}
      {normalizedReviewStatus === "rejected" && (
        <div className="text-sm rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 space-y-1">
          <p className="font-medium text-destructive">Cover submission was rejected</p>
          {cover.reviewNotes?.trim() ? (
            <p className="text-muted-foreground whitespace-pre-wrap">{cover.reviewNotes.trim()}</p>
          ) : (
            <p className="text-muted-foreground">
              Update the cover below, then submit to send it for review again.
            </p>
          )}
        </div>
      )}

      {cover.copySourceLabel && (
        <div className="rounded-lg border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
          {cover.copySourceLabel}. Change what differs; images, the date, and the catalog code are not copied.
        </div>
      )}

      {errors.links && (
        <p className="text-sm text-destructive">{errors.links}</p>
      )}

      {readOnlyLocation && (
        <p
          className="truncate rounded-md border border-border bg-muted/40 px-3 py-2 text-sm text-foreground"
          aria-label={`Town and ${regionLabel.toLowerCase()}`}
        >
          <span className="font-medium text-muted-foreground">Town / {regionLabel}: </span>
          <span className="font-semibold">{readOnlyLocation}</span>
        </p>
      )}

      <div className="space-y-2" id="cover-images-zone">
        <Label>
          Cover images <span className="text-destructive" aria-hidden="true">*</span>
        </Label>
        <input
          ref={fileInputRef}
          type="file"
          accept={ALLOWED_IMAGE_TYPES.join(",")}
          multiple
          className="hidden"
          disabled={disabled}
          onChange={(e) => mergePickedFiles(e.target.files)}
        />
        <div
          role="presentation"
          tabIndex={disabled ? -1 : 0}
          onKeyDown={(ev) => {
            if (disabled) return;
            if (ev.key === "Enter" || ev.key === " ") {
              ev.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          onClick={() => {
            if (!disabled) fileInputRef.current?.click();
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
            if (!disabled) mergePickedFiles(e.dataTransfer.files);
          }}
          className={cn(
            "rounded-lg border-2 border-dashed border-border bg-muted/20 px-4 py-6 cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            dropActive && "border-primary bg-muted/40",
            errors.images && "border-destructive",
            disabled && "opacity-60 cursor-not-allowed",
          )}
        >
          <div className="pointer-events-none flex flex-col items-center gap-2 text-center select-none">
            <Upload className="h-10 w-10 text-muted-foreground" aria-hidden />
            <p className="text-sm text-muted-foreground">
              Click or drag images here (PNG or JPG -- max {MAX_IMAGE_SIZE_MB}MB each).
            </p>
          </div>

          {cover.gallery.length > 0 && (
            <div
              className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-6 pointer-events-auto"
              onClick={(ev) => ev.stopPropagation()}
            >
              {cover.gallery.map((item, idx) => {
                const isDefault = idx === 0;
                const url =
                  item.kind === "existing"
                    ? normalizeImageUrl(item.img.imageUrl)
                    : item.upload.previewUrl;
                const tracing =
                  item.kind === "existing"
                    ? item.img.isTracing === true
                    : item.upload.tracing;
                const isCarriedOver =
                  item.kind === "existing" &&
                  item.img.subjectType === "MARKING" &&
                  item.img.imageId > 0;
                return (
                  <div key={item.key} className="flex flex-col items-center gap-2 rounded border border-border p-3">
                    <div className="relative h-36 w-36 rounded overflow-hidden bg-muted shrink-0 flex items-center justify-center border border-border">
                      {url ? (
                        <img src={url} alt="" className="max-h-full max-w-full object-contain" />
                      ) : (
                        <span className="text-xs text-muted-foreground text-center px-2">No preview</span>
                      )}
                      {isDefault && (
                        <span className="absolute top-1 left-1 rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary-foreground">
                          Default
                        </span>
                      )}
                    </div>
                    <OpenFullSizeLink
                      file={item.kind === "pending" ? item.upload.file : undefined}
                      href={item.kind === "existing" ? url : undefined}
                    />
                    {isCarriedOver && (
                      <Badge variant="secondary" className="text-[11px] font-normal">
                        {CARRIED_OVER_LABEL}
                      </Badge>
                    )}
                    <div className="flex items-center justify-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        aria-label="Move left"
                        disabled={idx === 0 || disabled}
                        onClick={() => moveGalleryBy(idx, -1)}
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        aria-label="Move right"
                        disabled={idx === cover.gallery.length - 1 || disabled}
                        onClick={() => moveGalleryBy(idx, 1)}
                      >
                        <ArrowRight className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant={isDefault ? "secondary" : "ghost"}
                        size="icon"
                        className="h-8 w-8"
                        aria-label="Set as default"
                        title="Set as default catalog thumbnail"
                        disabled={isDefault || disabled}
                        onClick={() => setGalleryDefault(idx)}
                      >
                        <Star className={cn("h-4 w-4", isDefault && "fill-current")} />
                      </Button>
                      {item.kind === "pending" && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          aria-label="Rotate image"
                          title="Rotate this image"
                          disabled={disabled}
                          onClick={() => setRotateTargetKey(item.key)}
                        >
                          <RotateCw className="h-4 w-4" />
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="destructive"
                        size="icon"
                        className="h-8 w-8"
                        aria-label="Remove"
                        disabled={disabled}
                        onClick={() => removeGalleryAt(idx)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={tracing}
                        onCheckedChange={(v) => setGalleryTracingAt(idx, v === true)}
                        disabled={disabled}
                      />
                      Tracing
                    </label>
                    {item.kind === "pending" ? (
                      <ImageCaptionInput
                        id={`cover-caption-${coverIndex}-${idx}`}
                        value={item.upload.description}
                        onChange={(value) => setPendingDescription(item.key, value)}
                      />
                    ) : isDraftSubmissionImage(item.img.imageId) ? (
                      <ImageCaptionInput
                        id={`cover-caption-${coverIndex}-${idx}`}
                        value={cover.savedCaptionEdits[item.key] ?? item.img.imageDescription}
                        onChange={(value) =>
                          onChange((prev) => ({
                            ...prev,
                            savedCaptionEdits: { ...prev.savedCaptionEdits, [item.key]: value },
                          }))
                        }
                      />
                    ) : (
                      item.img.imageDescription && (
                        <p className="w-full text-xs break-words">{item.img.imageDescription}</p>
                      )
                    )}
                    {item.kind === "pending" && (
                      <p className="text-xs text-muted-foreground truncate max-w-[200px]">
                        {item.upload.file.name}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {cover.gallery.length > 0 && (
          <p className="text-xs text-muted-foreground">
            The first image becomes the Catalog Search thumbnail. Use the arrows to reorder or
            the star to set the default; check Tracing on hand-traced or computer-traced diagrams.
          </p>
        )}
        <div className="flex items-center gap-1">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={cover.noCoverImage}
              onCheckedChange={(v) => setNoCoverImageChecked(v === true)}
              disabled={disabled}
            />
            No image is available to upload
          </label>
          <FieldHelp label="No image available">{NO_COVER_IMAGE_HELP}</FieldHelp>
        </div>
        {errors.images && <p className="text-sm text-destructive">{errors.images}</p>}
        <WrongImageKindWarning expected="COVER" count={markingLikeImageCount} />
        <LowResolutionImageWarning count={lowResolutionImageCount} />
      </div>

      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor="cover-type">
            Type <span className="text-destructive" aria-hidden="true">*</span>
          </Label>
          <FieldHelp label="Type">{COVER_TYPE_HELP}</FieldHelp>
        </div>
        <Select
          value={cover.type}
          disabled={disabled}
          onValueChange={(value) => onChange((prev) => ({ ...prev, type: value }))}
        >
          <SelectTrigger id="cover-type" className={cn(errors.type && "border-destructive")}>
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
        {errors.type && <p className="text-sm text-destructive">{errors.type}</p>}
      </div>

      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor="cover-description">Description</Label>
          <FieldHelp label="Description">{COVER_DESCRIPTION_HELP}</FieldHelp>
        </div>
        <Textarea
          id="cover-description"
          rows={3}
          placeholder="Optional description or notes about this cover (shown on the public cover detail page)."
          value={cover.description}
          onChange={(e) => onChange((prev) => ({ ...prev, description: e.target.value }))}
          disabled={disabled}
        />
      </div>

      <div className="space-y-3" id="cover-date">
        <div className="flex items-center gap-1">
          <Label>
            Date <span className="text-destructive" aria-hidden="true">*</span>
          </Label>
          <FieldHelp label="Date">{COVER_DATE_HELP}</FieldHelp>
        </div>
        <PartialDateFields
          idPrefix="cover-date"
          value={cover.coverDate}
          onChange={(next) => onChange((prev) => ({ ...prev, coverDate: next }))}
          disabled={disabled}
          error={errors.date}
          showUnknown
        />
      </div>

      {similarCoverRows.length > 0 && (
        <SimilarEntriesPanel
          noun="Covers"
          rows={similarCoverRows}
          showThumbnails={false}
        />
      )}

      <ReferenceWorksSelector
        idPrefix="cover"
        referenceWorks={referenceWorks}
        loading={referenceWorksLoading}
        error={referenceWorksError}
        selectedIds={cover.referenceWorkIds}
        detailsById={cover.referenceDetailsById}
        detailErrorsById={errors.referenceDetailErrors}
        fieldError={errors.referenceWorks}
        disabled={disabled}
        onChangeSelectedIds={handleReferenceWorkIdsChange}
        onChangeDetail={handleReferenceDetailChange}
      />

      <div className="space-y-3 pt-1">
        <div className="flex items-center gap-1">
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={cover.isInstitutional}
              onCheckedChange={(v) => onChange((prev) => ({ ...prev, isInstitutional: v === true }))}
              disabled={disabled}
            />
            Institutionally Owned
          </label>
          <FieldHelp label="Institutionally Owned">{INSTITUTIONAL_HELP}</FieldHelp>
        </div>
        <p className="text-xs text-muted-foreground">
          Backstamp status is configured per linked Marking on Step 2 (Markings).
          {linkedMarkingCount > 0
            ? ` Currently linked to ${linkedMarkingCount} ${linkedMarkingCount === 1 ? "Marking" : "Markings"}.`
            : ""}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="cover-contributor-comment">Comment for editor</Label>
        <Textarea
          id="cover-contributor-comment"
          rows={3}
          placeholder="Optional notes for reviewers."
          value={cover.contributorComment}
          onChange={(e) => onChange((prev) => ({ ...prev, contributorComment: e.target.value }))}
          disabled={disabled}
        />
      </div>

      <SubmitterNameField
        name={`cover-display-submitter-${cover.key}`}
        value={cover.displaySubmitterName}
        canChange={cover.canChangeSubmitterName}
        disabled={disabled}
        onChange={(next) => onChange((prev) => ({ ...prev, displaySubmitterName: next }))}
      />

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
    </div>
  );
}

export default CoverStepEditor;
