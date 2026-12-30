import { useMemo, useState } from "react";
import { AlertCircle, Copy, Link2, Plus, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  coverDisplayTitle,
  markingDisplayTitle,
  type CoverFieldErrors,
  type MarkingFieldErrors,
  type WorkflowCoverItem,
  type WorkflowEntryMode,
  type WorkflowLink,
  type WorkflowMarkingItem,
} from "@/lib/submissionWorkflow";
import { cn } from "@/lib/utils";
import { normalizeImageUrl } from "@/services/markings";

export interface BatchItemRailProps {
  step: "covers" | "markings";
  covers: WorkflowCoverItem[];
  markings: WorkflowMarkingItem[];
  links: WorkflowLink[];
  selectedCoverKey: string | null;
  selectedMarkingKey: string | null;
  coverErrors: Record<string, CoverFieldErrors>;
  markingErrors: Record<string, MarkingFieldErrors>;
  disabled?: boolean;
  onSelectCover: (key: string) => void;
  onSelectMarking: (key: string) => void;
  onAddNewCover: () => void;
  onAddExistingCover: () => void;
  onDuplicateCover: (key: string) => void;
  onRemoveCover: (key: string) => void;
  onAddNewMarking: (coverKey: string | null) => void;
  onAddExistingMarking: (coverKey: string | null) => void;
  onDuplicateMarking: (key: string) => void;
  onRemoveMarking: (key: string) => void;
  showAddCoverButtons?: boolean;
  showStandaloneMarkings?: boolean;
  showStandaloneMarkingsControls?: boolean;
  showCoverMarkingButtons?: boolean;
}

type PendingRemoveTarget =
  | { kind: "cover"; key: string; title: string; mode: WorkflowEntryMode }
  | { kind: "marking"; key: string; title: string; mode: WorkflowEntryMode };

function modeBadgeProps(mode: WorkflowEntryMode): {
  label: string;
  variant: "default" | "secondary" | "outline";
  className?: string;
} {
  if (mode === "edit") return { label: "Edit", variant: "secondary" };
  if (mode === "existing") return { label: "Existing", variant: "outline" };
  return {
    label: "New",
    variant: "default",
    className: "border-transparent bg-green-700 text-white hover:bg-green-700",
  };
}

function countFieldErrors(
  errs: CoverFieldErrors | MarkingFieldErrors | undefined,
): number {
  if (!errs) return 0;
  let count = 0;
  for (const [key, value] of Object.entries(errs)) {
    if (key === "referenceDetailErrors") continue;
    if (typeof value === "string" && value.trim().length > 0) {
      count += 1;
    }
  }
  return count;
}

function coverHasData(cover: WorkflowCoverItem): boolean {
  if (cover.mode !== "new" || cover.submissionId != null) return true;
  if (cover.type.trim() !== "") return true;
  if (
    cover.coverDate.unknown ||
    cover.coverDate.year.trim() !== "" ||
    cover.coverDate.month.trim() !== "" ||
    cover.coverDate.day.trim() !== ""
  ) {
    return true;
  }
  if (cover.description.trim() !== "" || cover.contributorComment.trim() !== "") {
    return true;
  }
  if (cover.gallery.length > 0 || cover.noCoverImage) return true;
  if (cover.referenceWorkIds.length > 0) return true;
  return false;
}

function markingHasData(marking: WorkflowMarkingItem): boolean {
  if (marking.mode !== "new" || marking.submissionId != null) return true;
  if (
    marking.state.trim() !== "" ||
    marking.town.trim() !== "" ||
    marking.inscriptionTxt.trim() !== "" ||
    marking.description.trim() !== "" ||
    marking.contributorComment.trim() !== ""
  ) {
    return true;
  }
  if (marking.gallery.length > 0 || marking.noMarkingImage) return true;
  if (marking.referenceWorkIds.length > 0) return true;
  return false;
}

function coverThumbnailUrl(cover: WorkflowCoverItem): string | null {
  const first = cover.gallery[0];
  if (first) {
    return first.kind === "pending"
      ? first.upload.previewUrl
      : normalizeImageUrl(first.img.imageUrl);
  }
  return normalizeImageUrl(cover.existingSummary?.thumbnailUrl ?? null);
}

export function BatchItemRail({
  step,
  covers,
  markings,
  links,
  selectedCoverKey,
  selectedMarkingKey,
  coverErrors,
  markingErrors,
  disabled = false,
  onSelectCover,
  onSelectMarking,
  onAddNewCover,
  onAddExistingCover,
  onDuplicateCover,
  onRemoveCover,
  onAddNewMarking,
  onAddExistingMarking,
  onDuplicateMarking,
  onRemoveMarking,
  showAddCoverButtons = true,
  showStandaloneMarkings = true,
  showStandaloneMarkingsControls = true,
  showCoverMarkingButtons = true,
}: BatchItemRailProps) {
  const [removeTarget, setRemoveTarget] = useState<PendingRemoveTarget | null>(null);

  const markingIndexByKey = useMemo(
    () => new Map(markings.map((m, idx) => [m.key, idx])),
    [markings],
  );

  const markingByKey = useMemo(
    () => new Map(markings.map((m) => [m.key, m])),
    [markings],
  );

  const linkCountByCoverKey = useMemo(() => {
    const counts = new Map<string, number>();
    for (const link of links) {
      counts.set(link.coverKey, (counts.get(link.coverKey) ?? 0) + 1);
    }
    return counts;
  }, [links]);

  const linkedMarkingKeys = useMemo(
    () => new Set(links.map((l) => l.markingKey)),
    [links],
  );

  const standaloneMarkings = useMemo(
    () => markings.filter((m) => !linkedMarkingKeys.has(m.key)),
    [markings, linkedMarkingKeys],
  );

  const requestRemoveCover = (cover: WorkflowCoverItem, idx: number) => {
    if (coverHasData(cover)) {
      setRemoveTarget({
        kind: "cover",
        key: cover.key,
        title: coverDisplayTitle(cover, idx),
        mode: cover.mode,
      });
      return;
    }
    onRemoveCover(cover.key);
  };

  const requestRemoveMarking = (marking: WorkflowMarkingItem, idx: number) => {
    if (markingHasData(marking)) {
      setRemoveTarget({
        kind: "marking",
        key: marking.key,
        title: markingDisplayTitle(marking, idx),
        mode: marking.mode,
      });
      return;
    }
    onRemoveMarking(marking.key);
  };

  const confirmRemove = () => {
    if (!removeTarget) return;
    if (removeTarget.kind === "cover") {
      onRemoveCover(removeTarget.key);
    } else {
      onRemoveMarking(removeTarget.key);
    }
    setRemoveTarget(null);
  };

  const renderMarkingRow = (
    marking: WorkflowMarkingItem,
    rowKey: string,
    isBackstamp?: boolean,
  ) => {
    const idx = markingIndexByKey.get(marking.key) ?? 0;
    const title = markingDisplayTitle(marking, idx);
    const isSelected = selectedMarkingKey === marking.key;
    const errorCount = countFieldErrors(markingErrors[marking.key]);
    const badge = modeBadgeProps(marking.mode);

    return (
      <div
        key={rowKey}
        className={cn(
          "flex items-start gap-1.5 rounded-md border p-2 transition-colors shrink-0 w-60 lg:w-full",
          isSelected
            ? "border-primary bg-primary/5 ring-1 ring-primary"
            : "border-border bg-background hover:bg-muted/40",
        )}
      >
        <button
          type="button"
          onClick={() => onSelectMarking(marking.key)}
          className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
        >
          <p className="text-sm font-medium truncate">{title}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <Badge variant={badge.variant} className={cn("px-1.5 py-0 text-[11px]", badge.className)}>
              {badge.label}
            </Badge>
            {isBackstamp && (
              <Badge variant="outline" className="px-1.5 py-0 text-[11px]">
                Backstamp
              </Badge>
            )}
            {errorCount > 0 && (
              <Badge
                variant="destructive"
                className="inline-flex items-center gap-0.5 px-1.5 py-0 text-[11px]"
                aria-label={`${errorCount} validation ${errorCount === 1 ? "issue" : "issues"}`}
              >
                <AlertCircle className="h-3 w-3" aria-hidden="true" />
                {errorCount}
              </Badge>
            )}
          </div>
        </button>
        <div className="flex shrink-0 items-center gap-0.5">
          {marking.mode !== "existing" && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              disabled={disabled}
              aria-label={`Duplicate ${title}`}
              title="Duplicate Marking"
              onClick={() => onDuplicateMarking(marking.key)}
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-muted-foreground hover:text-destructive"
            disabled={disabled}
            aria-label={`Remove ${title}`}
            title="Remove Marking"
            onClick={() => requestRemoveMarking(marking, idx)}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>
    );
  };

  return (
    <>
      <aside
        aria-label={step === "covers" ? "Covers in this batch" : "Markings in this batch"}
        className="w-full lg:w-72 lg:shrink-0 rounded-lg border border-border bg-card p-3 space-y-3"
      >
        {step === "covers" ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Covers ({covers.length})</h2>
            </div>

            {showAddCoverButtons && (
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="flex-1 text-xs"
                  disabled={disabled}
                  onClick={onAddNewCover}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  New Cover
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="flex-1 text-xs"
                  disabled={disabled}
                  onClick={onAddExistingCover}
                >
                  <Link2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  Existing Cover
                </Button>
              </div>
            )}

            {covers.length === 0 ? (
              <p className="text-xs text-muted-foreground py-2">
                No Covers in this batch yet. Add a new or existing Cover, or move to
                Step 2 to submit standalone Markings.
              </p>
            ) : (
              <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-x-visible lg:pb-0">
                {covers.map((cover, idx) => {
                  const title = coverDisplayTitle(cover, idx);
                  const isSelected = selectedCoverKey === cover.key;
                  const errorCount = countFieldErrors(coverErrors[cover.key]);
                  const badge = modeBadgeProps(cover.mode);
                  const thumb = coverThumbnailUrl(cover);
                  const linkedCount = linkCountByCoverKey.get(cover.key) ?? 0;

                  return (
                    <div
                      key={cover.key}
                      className={cn(
                        "flex items-start gap-2 rounded-md border p-2 transition-colors shrink-0 w-64 lg:w-full",
                        isSelected
                          ? "border-primary bg-primary/5 ring-1 ring-primary"
                          : "border-border bg-background hover:bg-muted/40",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectCover(cover.key)}
                        className="flex min-w-0 flex-1 items-start gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                      >
                        {thumb && (
                          <img
                            src={thumb}
                            alt=""
                            className="h-10 w-10 shrink-0 rounded border border-border object-cover bg-muted"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium truncate">{title}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            <Badge
                              variant={badge.variant}
                              className={cn("px-1.5 py-0 text-[11px]", badge.className)}
                            >
                              {badge.label}
                            </Badge>
                            {linkedCount > 0 && (
                              <span className="text-[11px] text-muted-foreground">
                                {linkedCount}{" "}
                                {linkedCount === 1 ? "Marking" : "Markings"}
                              </span>
                            )}
                            {errorCount > 0 && (
                              <Badge
                                variant="destructive"
                                className="inline-flex items-center gap-0.5 px-1.5 py-0 text-[11px]"
                                aria-label={`${errorCount} validation ${errorCount === 1 ? "issue" : "issues"}`}
                              >
                                <AlertCircle className="h-3 w-3" aria-hidden="true" />
                                {errorCount}
                              </Badge>
                            )}
                          </div>
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        {cover.mode !== "existing" && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            disabled={disabled}
                            aria-label={`Duplicate ${title}`}
                            title="Duplicate Cover"
                            onClick={() => onDuplicateCover(cover.key)}
                          >
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          disabled={disabled}
                          aria-label={`Remove ${title}`}
                          title="Remove Cover"
                          onClick={() => requestRemoveCover(cover, idx)}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Markings ({markings.length})</h2>
            </div>

            <div className="space-y-4">
              {covers.map((cover, coverIdx) => {
                const coverTitle = coverDisplayTitle(cover, coverIdx);
                const coverLinks = links.filter((l) => l.coverKey === cover.key);
                const coverBadge = modeBadgeProps(cover.mode);

                return (
                  <div
                    key={cover.key}
                    className="space-y-2 rounded-md border border-border bg-muted/20 p-2"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => onSelectCover(cover.key)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="text-xs font-semibold truncate">{coverTitle}</p>
                      </button>
                      <Badge
                        variant={coverBadge.variant}
                        className={cn("px-1.5 py-0 text-[10px] shrink-0", coverBadge.className)}
                      >
                        {coverBadge.label}
                      </Badge>
                    </div>

                    {showCoverMarkingButtons && (
                      <div className="flex gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 flex-1 px-2 text-xs"
                          disabled={disabled}
                          onClick={() => onAddNewMarking(cover.key)}
                        >
                          <Plus className="mr-1 h-3 w-3" aria-hidden="true" />
                          New
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 flex-1 px-2 text-xs"
                          disabled={disabled}
                          onClick={() => onAddExistingMarking(cover.key)}
                        >
                          <Link2 className="mr-1 h-3 w-3" aria-hidden="true" />
                          Existing
                        </Button>
                      </div>
                    )}

                    {coverLinks.length === 0 ? (
                      <p className="text-xs text-muted-foreground px-1">
                        No Markings linked yet.
                      </p>
                    ) : (
                      <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-x-visible lg:pb-0">
                        {coverLinks.map((link) => {
                          const marking = markingByKey.get(link.markingKey);
                          if (!marking) return null;
                          return renderMarkingRow(
                            marking,
                            link.key,
                            link.isBackstamp,
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              {showStandaloneMarkings && (
                <div className="space-y-2 rounded-md border border-border bg-muted/20 p-2">
                  {showStandaloneMarkingsControls && (
                    <>
                      <div className="flex items-center justify-between gap-1">
                        <p className="text-xs font-semibold">
                          Standalone Markings ({standaloneMarkings.length})
                        </p>
                      </div>
                      <div className="flex gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 flex-1 px-2 text-xs"
                          disabled={disabled}
                          onClick={() => onAddNewMarking(null)}
                        >
                          <Plus className="mr-1 h-3 w-3" aria-hidden="true" />
                          New
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 flex-1 px-2 text-xs"
                          disabled={disabled}
                          onClick={() => onAddExistingMarking(null)}
                        >
                          <Link2 className="mr-1 h-3 w-3" aria-hidden="true" />
                          Existing
                        </Button>
                      </div>
                    </>
                  )}
                  {standaloneMarkings.length === 0 ? (
                    <p className="text-xs text-muted-foreground px-1">
                      No standalone Markings.
                    </p>
                  ) : (
                    <div className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-x-visible lg:pb-0">
                      {standaloneMarkings.map((marking) =>
                        renderMarkingRow(marking, `standalone::${marking.key}`),
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </aside>

      <Dialog
        open={removeTarget != null}
        onOpenChange={(open) => {
          if (!open) setRemoveTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              Remove {removeTarget?.kind === "cover" ? "Cover" : "Marking"}?
            </DialogTitle>
            <DialogDescription>
              {removeTarget?.mode === "existing"
                ? `Remove "${removeTarget.title}" from this batch? The published catalog Entry will not be affected.`
                : `Remove "${removeTarget?.title ?? ""}" from this batch? Any entered fields and uploaded images for this ${removeTarget?.kind === "cover" ? "Cover" : "Marking"} will be discarded.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setRemoveTarget(null)}
            >
              Cancel
            </Button>
            <Button type="button" variant="destructive" onClick={confirmRemove}>
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export default BatchItemRail;
