import { useMemo, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Link2, Plus, Unlink } from "lucide-react";

import imageNotAvailable from "@/assets/image-not-available.jpg";
import { FieldHelp } from "@/components/FieldHelp";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { BACKSTAMP_HELP } from "@/labels/guidelines";
import { coverTypeLabel } from "@/lib/coverTypes";
import { formatPartialDateInput } from "@/lib/partialDate";
import {
  coverDisplayTitle,
  markingDisplayTitle,
  type WorkflowCoverItem,
  type WorkflowEntryMode,
  type WorkflowLink,
  type WorkflowMarkingItem,
} from "@/lib/submissionWorkflow";
import { cn } from "@/lib/utils";
import { normalizeImageUrl } from "@/services/markings";

export interface CoverMarkingAssociationBarProps {
  cover: WorkflowCoverItem;
  coverIndex: number;
  markings: WorkflowMarkingItem[];
  links: WorkflowLink[];
  expandedMarkingKey: string | null;
  disabled?: boolean;
  onToggleExpandMarking: (markingKey: string) => void;
  onCollapseMarking: () => void;
  onAddNewMarking: () => void;
  onOpenExistingMarkingPicker: () => void;
  onAttachBatchMarking: (markingKey: string) => void;
  onToggleBackstamp: (linkKey: string, isBackstamp: boolean) => void;
  onChangePlacement: (linkKey: string, placement: string) => void;
  onUnlinkMarking: (linkKey: string) => void;
  renderMarkingBody: (marking: WorkflowMarkingItem, markingIndex: number) => ReactNode;
  emptyContent?: ReactNode;
  addMarkingLabel?: string;
  showAddMarkingAction?: boolean;
  showSecondaryMarkingActions?: boolean;
}

function modeBadge(mode: WorkflowEntryMode): {
  label: string;
  variant: "secondary" | "outline";
} | null {
  if (mode === "edit") return { label: "Edit", variant: "secondary" };
  if (mode === "existing") return { label: "Existing", variant: "outline" };
  return null;
}

function resolveCoverThumb(cover: WorkflowCoverItem): string {
  const first = cover.gallery[0];
  if (first) {
    const url =
      first.kind === "pending"
        ? first.upload.previewUrl
        : normalizeImageUrl(first.img.imageUrl);
    if (url) return url;
  }
  const summaryUrl = normalizeImageUrl(cover.existingSummary?.thumbnailUrl ?? null);
  return summaryUrl || imageNotAvailable;
}

export function CoverMarkingAssociationBar({
  cover,
  coverIndex,
  markings,
  links,
  expandedMarkingKey,
  disabled = false,
  onToggleExpandMarking,
  onCollapseMarking,
  onAddNewMarking,
  onOpenExistingMarkingPicker,
  onAttachBatchMarking,
  onToggleBackstamp,
  onChangePlacement,
  onUnlinkMarking,
  renderMarkingBody,
  emptyContent,
  addMarkingLabel = "New Marking",
  showAddMarkingAction = true,
  showSecondaryMarkingActions = true,
}: CoverMarkingAssociationBarProps) {
  const markingByKey = useMemo(
    () => new Map(markings.map((m) => [m.key, m])),
    [markings],
  );
  const markingIndexByKey = useMemo(
    () => new Map(markings.map((m, idx) => [m.key, idx])),
    [markings],
  );

  const coverLinks = useMemo(
    () => links.filter((l) => l.coverKey === cover.key),
    [links, cover.key],
  );

  const linkedMarkingKeys = useMemo(
    () => new Set(coverLinks.map((l) => l.markingKey)),
    [coverLinks],
  );

  const attachableMarkings = useMemo(
    () => markings.filter((m) => !linkedMarkingKeys.has(m.key)),
    [markings, linkedMarkingKeys],
  );

  const coverBadge = modeBadge(cover.mode);
  const typeLabel = coverTypeLabel(cover.type) || "Type not set";
  const dateLabel =
    formatPartialDateInput(cover.coverDate) ||
    cover.existingSummary?.dateLabel ||
    "Date not set";
  const thumbUrl = resolveCoverThumb(cover);

  return (
    <section
      aria-label={`Cover container: ${coverDisplayTitle(cover, coverIndex)}`}
      data-testid="cover-parent-container"
      className="rounded-xl border border-border bg-muted/30 p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-border/70 pb-3">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={thumbUrl}
            alt=""
            className="h-14 w-14 shrink-0 rounded border border-border object-contain bg-background"
          />
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Cover
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold truncate">
                {coverDisplayTitle(cover, coverIndex)}
              </h2>
              {coverBadge && (
                <Badge variant={coverBadge.variant} className="text-xs">
                  {coverBadge.label}
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              {typeLabel} | {dateLabel}
            </p>
          </div>
        </div>

        {(showAddMarkingAction || showSecondaryMarkingActions) && (
          <div className="flex flex-wrap items-center gap-2">
            {showAddMarkingAction && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={onAddNewMarking}
              >
                <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                {addMarkingLabel}
              </Button>
            )}
            {showSecondaryMarkingActions && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={onOpenExistingMarkingPicker}
                >
                  <Link2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                  Link Existing Marking
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={disabled || attachableMarkings.length === 0}
                    >
                      <Plus className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                      Attach Marking from Batch
                      <ChevronDown className="ml-1 h-3.5 w-3.5 opacity-60" aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="max-h-64 w-72 overflow-y-auto">
                    {attachableMarkings.map((m) => {
                      const idx = markingIndexByKey.get(m.key) ?? 0;
                      return (
                        <DropdownMenuItem
                          key={m.key}
                          onSelect={() => onAttachBatchMarking(m.key)}
                        >
                          <span className="truncate">{markingDisplayTitle(m, idx)}</span>
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            )}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Markings on this Cover ({coverLinks.length})
        </p>
        {coverLinks.length === 0 ? (
          emptyContent ?? (
            <p className="text-xs text-muted-foreground rounded border border-dashed border-border bg-background/60 px-3 py-2">
              No Markings linked to this Cover yet. Create a new Marking, link an
              existing catalog Marking, or attach a Marking already in this batch.
            </p>
          )
        ) : (
          <div className="space-y-3">
            {coverLinks.map((link) => {
              const marking = markingByKey.get(link.markingKey);
              if (!marking) return null;
              const idx = markingIndexByKey.get(marking.key) ?? 0;
              const title = markingDisplayTitle(marking, idx);
              const isExpanded = expandedMarkingKey === marking.key;
              const badge = modeBadge(marking.mode);

              return (
                <div
                  key={link.key}
                  className={cn(
                    "rounded-lg border bg-background transition-shadow",
                    isExpanded
                      ? "border-primary/70 ring-1 ring-primary/40 shadow-sm"
                      : "border-border",
                  )}
                >
                  <div className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        aria-expanded={isExpanded}
                        onClick={() => onToggleExpandMarking(marking.key)}
                        className="inline-flex items-center gap-1.5 text-left text-sm font-medium hover:underline truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        )}
                        <span className="truncate">{title}</span>
                      </button>
                      {badge && (
                        <Badge variant={badge.variant} className="text-[11px] shrink-0">
                          {badge.label}
                        </Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex items-center gap-1">
                        <label className="flex items-center gap-1.5 text-xs whitespace-nowrap">
                          <Checkbox
                            checked={link.isBackstamp}
                            disabled={disabled}
                            onCheckedChange={(checked) =>
                              onToggleBackstamp(link.key, checked === true)
                            }
                          />
                          Backstamp
                        </label>
                        <FieldHelp label="Backstamp">{BACKSTAMP_HELP}</FieldHelp>
                      </div>

                      <Input
                        value={link.placement}
                        maxLength={64}
                        disabled={disabled}
                        placeholder="Placement (optional)"
                        aria-label={`Placement for ${title}`}
                        className="h-8 w-40 text-xs"
                        onChange={(e) => onChangePlacement(link.key, e.target.value)}
                      />

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 text-xs text-muted-foreground hover:text-destructive"
                        disabled={disabled}
                        onClick={() => onUnlinkMarking(link.key)}
                      >
                        <Unlink className="mr-1 h-3 w-3" aria-hidden="true" />
                        Unlink
                      </Button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div
                      className="border-t border-border p-4 sm:p-5 space-y-6"
                      data-testid="marking-editor-card"
                    >
                      {renderMarkingBody(marking, idx)}
                      <div className="flex justify-end border-t border-border pt-3">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={disabled}
                          onClick={onCollapseMarking}
                        >
                          Close
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}

export default CoverMarkingAssociationBar;
