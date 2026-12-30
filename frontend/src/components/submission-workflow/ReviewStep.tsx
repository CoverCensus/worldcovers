import { useMemo } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Save,
} from "lucide-react";

import imageNotAvailable from "@/assets/image-not-available.jpg";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SUBMISSION_LABELS } from "@/labels/submission";
import { coverTypeLabel } from "@/lib/coverTypes";
import { formatPartialDateInput } from "@/lib/partialDate";
import {
  candidateRegionsForCover,
  coverDisplayTitle,
  markingDisplayTitle,
  type CoverFieldErrors,
  type MarkingFieldErrors,
  type WorkflowActionOutcome,
  type WorkflowCoverItem,
  type WorkflowEntryMode,
  type WorkflowMarkingItem,
  type WorkflowProgress,
  type WorkflowState,
  type WorkflowValidationResult,
} from "@/lib/submissionWorkflow";
import { cn } from "@/lib/utils";
import { normalizeImageUrl } from "@/services/markings";

export type BatchApproveOutcome = Extract<
  WorkflowActionOutcome,
  { kind: "approved-batch" }
>;

export interface ReviewStepProps {
  state: WorkflowState;
  validation: WorkflowValidationResult;
  isEditor: boolean;
  submitting: boolean;
  progress: WorkflowProgress | null;
  batchNotes: string;
  submitError?: string | null;
  batchApproveOutcome: BatchApproveOutcome | null;
  onChangeCoverRoutingState: (coverKey: string, routingState: string) => void;
  onChangeBatchNotes: (notes: string) => void;
  onJumpToCover: (coverKey: string) => void;
  onJumpToMarking: (markingKey: string) => void;
  onAddCoverToDifferentMarking?: (coverKey: string) => void;
  onSaveDraft: () => void;
  onSubmit: () => void;
  onSubmitAndApprove?: () => void;
  onStartAnother: () => void;
}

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

function collectErrorMessages(
  errs: CoverFieldErrors | MarkingFieldErrors,
): string[] {
  const messages: string[] = [];
  for (const [key, value] of Object.entries(errs)) {
    if (key === "referenceDetailErrors") continue;
    if (typeof value === "string" && value.trim()) {
      messages.push(value);
    }
  }
  return messages;
}

function coverThumb(cover: WorkflowCoverItem): string {
  const first = cover.gallery[0];
  if (first) {
    const url =
      first.kind === "pending"
        ? first.upload.previewUrl
        : normalizeImageUrl(first.img.imageUrl);
    if (url) return url;
  }
  const summary = normalizeImageUrl(cover.existingSummary?.thumbnailUrl ?? null);
  return summary || imageNotAvailable;
}

function markingThumb(marking: WorkflowMarkingItem): string {
  const firstPending = marking.gallery[0];
  if (firstPending) {
    const url =
      firstPending.kind === "pending"
        ? firstPending.upload.previewUrl
        : normalizeImageUrl(firstPending.img.imageUrl);
    if (url) return url;
  }
  const catalogFirst =
    marking.currentCatalogImages[0]?.imageUrl ??
    marking.existingRecord?.mainImage?.imageUrl ??
    null;
  return normalizeImageUrl(catalogFirst) || imageNotAvailable;
}

function contributorSubmitLabel(
  state: WorkflowState,
  validation: WorkflowValidationResult,
): string {
  if (validation.itemsToSubmitCount >= 2) {
    return SUBMISSION_LABELS.action.submitBatch;
  }
  if (validation.itemsToSubmitCount === 1) {
    if (validation.submittableCoverKeys.length === 1) {
      const key = validation.submittableCoverKeys[0];
      const cover = state.covers.find((c) => c.key === key);
      if (
        cover &&
        (cover.mode === "edit" || validation.promotedCoverKeys.includes(key))
      ) {
        return SUBMISSION_LABELS.action.submitEditToCover;
      }
      return SUBMISSION_LABELS.action.submitCover;
    }
    if (validation.submittableMarkingKeys.length === 1) {
      const key = validation.submittableMarkingKeys[0];
      const marking = state.markings.find((m) => m.key === key);
      if (marking && marking.mode === "edit") {
        return SUBMISSION_LABELS.action.submitEditToMarking;
      }
      return SUBMISSION_LABELS.action.submitMarking;
    }
  }
  return SUBMISSION_LABELS.action.submitBatch;
}

export function ReviewStep({
  state,
  validation,
  isEditor,
  submitting,
  progress,
  batchNotes,
  submitError,
  batchApproveOutcome,
  onChangeCoverRoutingState,
  onChangeBatchNotes,
  onJumpToCover,
  onJumpToMarking,
  onAddCoverToDifferentMarking,
  onSaveDraft,
  onSubmit,
  onSubmitAndApprove,
  onStartAnother,
}: ReviewStepProps) {
  const markingByKey = useMemo(
    () => new Map(state.markings.map((m) => [m.key, m])),
    [state.markings],
  );
  const markingIndexByKey = useMemo(
    () => new Map(state.markings.map((m, idx) => [m.key, idx])),
    [state.markings],
  );
  const promotedSet = useMemo(
    () => new Set(validation.promotedCoverKeys),
    [validation.promotedCoverKeys],
  );
  const linkedMarkingKeys = useMemo(
    () => new Set(state.links.map((l) => l.markingKey)),
    [state.links],
  );
  const standaloneMarkings = useMemo(
    () => state.markings.filter((m) => !linkedMarkingKeys.has(m.key)),
    [state.markings, linkedMarkingKeys],
  );

  // Post-submit summary view after Editor batch Submit & Approve.
  if (batchApproveOutcome != null) {
    const approvedEntries = batchApproveOutcome.entries.filter((e) => e.approved);
    const pendingEntries = batchApproveOutcome.entries.filter((e) => !e.approved);

    return (
      <div className="rounded-lg border border-border bg-card p-6 space-y-6">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-green-700" aria-hidden="true" />
            <h2 className="text-lg font-semibold">Batch Submission Complete</h2>
          </div>
          <p className="text-sm text-muted-foreground">
            Batch #{batchApproveOutcome.batchId}: {batchApproveOutcome.approvedCount}{" "}
            approved
            {batchApproveOutcome.failedCount > 0
              ? `, ${batchApproveOutcome.failedCount} left pending review`
              : ""}
            .
          </p>
        </div>

        {approvedEntries.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">
              Approved Entries ({approvedEntries.length})
            </h3>
            <div className="space-y-2">
              {approvedEntries.map((entry) => {
                const targetHref =
                  entry.kind === "marking" && entry.markingId != null
                    ? `/record/${entry.markingId}`
                    : entry.kind === "cover" && entry.coverId != null
                      ? `/covers/${entry.coverId}`
                      : `/submission/${entry.submissionId}`;

                return (
                  <div
                    key={entry.submissionId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background px-3 py-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Badge variant="outline" className="text-xs">
                        {entry.kind === "cover" ? "Cover" : "Marking"}
                      </Badge>
                      <span className="text-sm font-medium truncate">
                        {entry.label}
                      </span>
                      <Badge variant="default" className="bg-green-800 text-white text-xs">
                        Approved
                      </Badge>
                    </div>
                    <Button asChild variant="outline" size="sm">
                      <Link to={targetHref}>
                        View {entry.kind === "cover" ? "Cover" : "Marking"}
                        <ExternalLink className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {pendingEntries.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">
              Pending Review ({pendingEntries.length})
            </h3>
            <div className="space-y-2">
              {pendingEntries.map((entry) => (
                <div
                  key={entry.submissionId}
                  className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="outline" className="text-xs">
                        {entry.kind === "cover" ? "Cover" : "Marking"}
                      </Badge>
                      <span className="text-sm font-medium truncate">
                        {entry.label}
                      </span>
                      <Badge variant="secondary" className="text-xs">
                        Pending Review
                      </Badge>
                    </div>
                    {entry.reason && (
                      <p className="text-xs text-destructive">{entry.reason}</p>
                    )}
                  </div>
                  <Button asChild variant="outline" size="sm" className="shrink-0">
                    <Link to={`/submission/${entry.submissionId}`}>
                      View Submission
                      <ExternalLink className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-border">
          <Button asChild variant="outline">
            <Link to="/dashboard">Go to Dashboard</Link>
          </Button>
          <Button type="button" onClick={onStartAnother}>
            Start another submission
          </Button>
        </div>
      </div>
    );
  }

  const coverErrorEntries = state.covers
    .map((cover, idx) => {
      const errs = validation.coverErrors[cover.key];
      if (!errs) return null;
      const messages = collectErrorMessages(errs);
      if (messages.length === 0) return null;
      return {
        key: cover.key,
        title: coverDisplayTitle(cover, idx),
        messages,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item != null);

  const markingErrorEntries = state.markings
    .map((marking, idx) => {
      const errs = validation.markingErrors[marking.key];
      if (!errs) return null;
      const messages = collectErrorMessages(errs);
      if (messages.length === 0) return null;
      return {
        key: marking.key,
        title: markingDisplayTitle(marking, idx),
        messages,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item != null);

  const submitLabel = contributorSubmitLabel(state, validation);
  const approveLabel =
    validation.itemsToSubmitCount >= 2
      ? SUBMISSION_LABELS.action.submitAndApproveAll
      : SUBMISSION_LABELS.action.submitAndApprove;

  const progressPercent =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.completed / progress.total) * 100))
      : 0;

  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-border bg-card p-5 space-y-5">
        <div>
          <h2 className="text-lg font-semibold">Review Submission</h2>
          <p className="text-sm text-muted-foreground">
            Check each Cover, its linked Markings, and Collection Region routing
            before submitting.
          </p>
        </div>

        {/* Validation checklist */}
        {validation.valid ? (
          <div className="flex items-center gap-2 rounded-md border border-green-700/30 bg-green-50 px-3 py-2.5 text-sm text-green-900 dark:bg-green-950/30 dark:text-green-200">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Ready to submit {validation.itemsToSubmitCount}{" "}
              {validation.itemsToSubmitCount === 1 ? "Entry" : "Entries"}.
            </span>
          </div>
        ) : (
          <div className="rounded-md border border-destructive/40 bg-destructive/5 p-4 space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Fix the following issues before submitting:</span>
            </div>

            {validation.batchErrors.length > 0 && (
              <ul className="list-disc pl-5 text-sm text-destructive space-y-1">
                {validation.batchErrors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            )}

            {coverErrorEntries.length > 0 && (
              <div className="space-y-2">
                {coverErrorEntries.map((item) => (
                  <div
                    key={item.key}
                    className="flex flex-col gap-2 rounded border border-destructive/30 bg-background p-2.5 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="space-y-1">
                      <p className="text-sm font-medium">{item.title}</p>
                      <ul className="list-disc pl-5 text-xs text-destructive space-y-0.5">
                        {item.messages.map((msg, i) => (
                          <li key={i}>{msg}</li>
                        ))}
                      </ul>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="shrink-0"
                      onClick={() => onJumpToCover(item.key)}
                    >
                      Jump to Cover
                      <ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {markingErrorEntries.length > 0 && (
              <div className="space-y-2">
                {markingErrorEntries.map((item) => (
                  <div
                    key={item.key}
                    className="flex flex-col gap-2 rounded border border-destructive/30 bg-background p-2.5 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="space-y-1">
                      <p className="text-sm font-medium">{item.title}</p>
                      <ul className="list-disc pl-5 text-xs text-destructive space-y-0.5">
                        {item.messages.map((msg, i) => (
                          <li key={i}>{msg}</li>
                        ))}
                      </ul>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="shrink-0"
                      onClick={() => onJumpToMarking(item.key)}
                    >
                      Jump to Marking
                      <ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Covers and their associated Markings */}
        {state.covers.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-sm font-semibold">
              Covers and Associated Markings ({state.covers.length})
            </h3>
            <div className="space-y-3">
              {state.covers.map((cover, coverIdx) => {
                const title = coverDisplayTitle(cover, coverIdx);
                const badge = modeBadgeProps(cover.mode);
                const coverLinks = state.links.filter(
                  (l) => l.coverKey === cover.key,
                );
                const candidates = candidateRegionsForCover(cover, state);
                const isPromoted = promotedSet.has(cover.key);
                const willSubmitCover = cover.mode !== "existing" || isPromoted;
                const activeRouting =
                  cover.routingState.trim() || candidates[0] || "";
                const typeLabel = coverTypeLabel(cover.type) || "Type not set";
                const dateLabel =
                  formatPartialDateInput(cover.coverDate) ||
                  cover.existingSummary?.dateLabel ||
                  "Date not set";

                return (
                  <div
                    key={cover.key}
                    className="rounded-md border border-border bg-background p-4 space-y-3"
                  >
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <button
                        type="button"
                        onClick={() => onJumpToCover(cover.key)}
                        className="flex items-start gap-3 text-left min-w-0 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                      >
                        <img
                          src={coverThumb(cover)}
                          alt=""
                          className="h-14 w-14 shrink-0 rounded border border-border object-contain bg-muted"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold group-hover:underline">
                              {title}
                            </span>
                            <Badge variant={badge.variant} className={cn("text-xs", badge.className)}>
                              {badge.label}
                            </Badge>
                            {isPromoted && (
                              <Badge variant="secondary" className="text-xs">
                                Link-only Cover Edit
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            {typeLabel} | {dateLabel}
                          </p>
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {onAddCoverToDifferentMarking && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={submitting}
                            onClick={() => onAddCoverToDifferentMarking(cover.key)}
                          >
                            Add Cover to different marking
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="shrink-0"
                          onClick={() => onJumpToCover(cover.key)}
                        >
                          Edit Cover
                        </Button>
                      </div>
                    </div>

                    {/* Collection / Region routing for this Cover */}
                    {willSubmitCover && (
                      <div className="rounded border border-border bg-muted/30 px-3 py-2">
                        {candidates.length >= 2 ? (
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                            <div className="space-y-0.5">
                              <Label
                                htmlFor={`cover-routing-region-${cover.key}`}
                                className="text-xs font-medium"
                              >
                                Collection Region for this Cover Submission
                              </Label>
                              <p className="text-xs text-muted-foreground">
                                Linked Markings span multiple Regions. Choose which
                                Collection receives this Cover for review.
                              </p>
                            </div>
                            <Select
                              value={activeRouting}
                              disabled={submitting}
                              onValueChange={(value) =>
                                onChangeCoverRoutingState(cover.key, value)
                              }
                            >
                              <SelectTrigger
                                id={`cover-routing-region-${cover.key}`}
                                className="w-full sm:w-52 bg-background"
                              >
                                <SelectValue placeholder="Choose Region" />
                              </SelectTrigger>
                              <SelectContent>
                                {candidates.map((region) => (
                                  <SelectItem key={region} value={region}>
                                    {region}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Collection Region:{" "}
                            <span className="font-medium text-foreground">
                              {activeRouting || "Unassigned (link a Marking with a Region)"}
                            </span>
                          </p>
                        )}
                      </div>
                    )}

                    {/* Associated Markings */}
                    <div className="space-y-1.5 pl-2 border-l-2 border-border">
                      <p className="text-xs font-medium text-muted-foreground">
                        Associated Markings ({coverLinks.length})
                      </p>
                      {coverLinks.length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          No Markings linked to this Cover.
                        </p>
                      ) : (
                        coverLinks.map((link) => {
                          const marking = markingByKey.get(link.markingKey);
                          if (!marking) return null;
                          const mIdx = markingIndexByKey.get(marking.key) ?? 0;
                          const mTitle = markingDisplayTitle(marking, mIdx);
                          const mBadge = modeBadgeProps(marking.mode);
                          return (
                            <div
                              key={link.key}
                              className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-muted/20 px-2.5 py-2"
                            >
                              <button
                                type="button"
                                onClick={() => onJumpToMarking(marking.key)}
                                className="flex items-center gap-2.5 text-left min-w-0 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                              >
                                <img
                                  src={markingThumb(marking)}
                                  alt=""
                                  className="h-10 w-10 shrink-0 rounded border border-border object-contain bg-muted"
                                />
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-sm font-medium group-hover:underline truncate">
                                      {mTitle}
                                    </span>
                                    <Badge
                                      variant={mBadge.variant}
                                      className={cn("text-[11px]", mBadge.className)}
                                    >
                                      {mBadge.label}
                                    </Badge>
                                    {link.isBackstamp && (
                                      <Badge variant="outline" className="text-[11px]">
                                        Backstamp
                                      </Badge>
                                    )}
                                  </div>
                                  <p className="text-xs text-muted-foreground">
                                    {marking.mode !== "existing"
                                      ? `Collection Region: ${marking.state.trim() || "Not set"}`
                                      : "Linked catalog Marking"}
                                    {link.placement.trim()
                                      ? ` | Placement: ${link.placement.trim()}`
                                      : ""}
                                  </p>
                                </div>
                              </button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 text-xs shrink-0"
                                onClick={() => onJumpToMarking(marking.key)}
                              >
                                {marking.mode === "existing" ? "View" : "Edit"}
                              </Button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Standalone Markings */}
        {standaloneMarkings.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-sm font-semibold">
              Standalone Markings ({standaloneMarkings.length})
            </h3>
            <div className="space-y-2">
              {standaloneMarkings.map((marking) => {
                const mIdx = markingIndexByKey.get(marking.key) ?? 0;
                const mTitle = markingDisplayTitle(marking, mIdx);
                const mBadge = modeBadgeProps(marking.mode);
                return (
                  <div
                    key={marking.key}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background p-3"
                  >
                    <button
                      type="button"
                      onClick={() => onJumpToMarking(marking.key)}
                      className="flex items-center gap-3 text-left min-w-0 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                    >
                      <img
                        src={markingThumb(marking)}
                        alt=""
                        className="h-12 w-12 shrink-0 rounded border border-border object-contain bg-muted"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-medium group-hover:underline truncate">
                            {mTitle}
                          </span>
                          <Badge variant={mBadge.variant} className={cn("text-xs", mBadge.className)}>
                            {mBadge.label}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Collection Region:{" "}
                          {marking.state.trim() || "Not set"}
                        </p>
                      </div>
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => onJumpToMarking(marking.key)}
                    >
                      {marking.mode === "existing" ? "View" : "Edit"}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Batch notes */}
        <div className="space-y-2 pt-2 border-t border-border">
          <Label htmlFor="workflow-batch-notes">Batch notes (optional)</Label>
          <Textarea
            id="workflow-batch-notes"
            rows={3}
            disabled={submitting}
            placeholder="Optional notes about this submission batch for Editors."
            value={batchNotes}
            onChange={(e) => onChangeBatchNotes(e.target.value)}
          />
        </div>

        {/* Submission progress */}
        {submitting && progress && (
          <div className="rounded-md border border-border bg-muted/40 p-3 space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2 font-medium">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {progress.label}
              </span>
              <span className="text-xs text-muted-foreground">
                {progress.completed} / {progress.total}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label={progress.label}
              aria-valuemin={0}
              aria-valuemax={progress.total}
              aria-valuenow={progress.completed}
              className="h-2 w-full overflow-hidden rounded-full bg-muted"
            >
              <div
                className="h-full bg-primary transition-all duration-200"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>
        )}

        {submitError && (
          <p className="text-sm text-destructive" role="alert">
            {submitError}
          </p>
        )}

        {/* Action bar */}
        <div className="flex flex-col gap-3 pt-2 sm:flex-row">
          <Button
            type="button"
            variant="outline"
            className="w-full sm:flex-1"
            disabled={submitting}
            onClick={onSaveDraft}
          >
            <Save className="mr-1.5 h-4 w-4" aria-hidden="true" />
            {SUBMISSION_LABELS.action.saveDraft}
          </Button>

          {isEditor ? (
            <>
              <Button
                type="button"
                className="w-full sm:flex-1 bg-yellow-500 text-black hover:bg-yellow-600 active:bg-yellow-700"
                disabled={submitting || !validation.valid}
                onClick={onSubmit}
              >
                {SUBMISSION_LABELS.action.submitForReview}
              </Button>
              <Button
                type="button"
                className="w-full sm:flex-1 bg-green-800 text-white hover:bg-green-900 active:bg-green-950"
                disabled={submitting || !validation.valid || !onSubmitAndApprove}
                onClick={onSubmitAndApprove}
              >
                {approveLabel}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              className="w-full sm:flex-1"
              disabled={submitting || !validation.valid}
              onClick={onSubmit}
            >
              {submitLabel}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export default ReviewStep;
