/**
 * Bulk approve / reject for the editor review queue (issue #101).
 *
 * The VPHC ingest put 2,443 pending rows in the queue. Reviewing them one at a
 * time is not a tedious option, it is not an option -- so this exists.
 *
 * Two things shape the design and are easy to undo by accident:
 *
 * 1. "Select all matching" asks the SERVER for the id list. It is never
 *    derived from the rows on screen. That is #109's lesson: anything computed
 *    client-side from one fetched page lies at scale, and here the lie would
 *    approve rows the editor never saw.
 * 2. Approval is a ONE-WAY DOOR. It mints permanent catalog codes and
 *    consolidate_superseded_submissions deletes rows. Hence the typed
 *    confirmation above a threshold, and hence failures are surfaced per row
 *    rather than as a count.
 * 3. The rows acted on are exactly `selectedIds`, the list the caller's
 *    checkboxes show (card T132). "Select all matching" fills that list from
 *    the server; it is not a second, hidden copy. A hidden copy is how an
 *    unticked row was still approved.
 * 4. Every run is confirmed in a dialog first, whatever its size, and the
 *    dialog says how many of the rows are not on the page being looked at.
 * 5. Point 1 is checked, not trusted. The backend's /ids/ skips the
 *    review-queue rules (State filter, drafts, archived rows), so it can add
 *    rows the queue never shows; it never leaves one out. Its reply is
 *    therefore used only when it has exactly as many ids as the list endpoint
 *    counts AT THAT MOMENT (a count asked for alongside it, not the one on
 *    screen, which may be minutes old) and holds every visible row. Otherwise
 *    the ids are read from the list endpoint itself, page by page.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Check, Loader2, X } from "lucide-react";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  bulkReviewSubmissions,
  listAllMatchingSubmissionIds,
  listSubmissionIds,
  listSubmissions,
  type BulkReviewFailure,
  type SubmissionListParams,
} from "@/services/submissions";

// Above this, an editor types the count before anything happens. Approval
// cannot be undone, so the cost of a mis-click scales with the batch.
export const CONFIRM_THRESHOLD = 100;
/** The select-all read failed; the message then offers "Try again" (Trello T136). */
const SELECT_ALL_FAILED = "Could not load the full match set. Nothing was changed.";

// A bulk reject needs a comment, as the single review screen does. The server
// stores it in an unbounded text column; this keeps one paste from being huge.
export const REJECT_NOTE_MAX_LENGTH = 2000;
const REJECT_NOTE_REQUIRED = "A comment is required to reject.";

// An approval is green beside a red Reject, and a darker green while it is pressed: the same
// three classes as the single Approve on the review screen (pages/SubmissionDetail.tsx). Both
// approve buttons here take it, the one in the bar and the one that confirms.
const APPROVE_BUTTON_CLASS = "bg-green-700 hover:bg-green-800 active:bg-green-900";

type BulkAction = "approve" | "reject";

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** For the bar: "7 of them on other pages", or null when every selected row is on screen. */
function offPageSummary(total: number, offPage: number): string | null {
  if (offPage <= 0) return null;
  if (offPage === total) return plural(total, "on another page", "all on other pages");
  return `${offPage} of them on ${plural(offPage, "another page", "other pages")}`;
}

/** For the confirm dialog: a full sentence, or null when every row is on screen. */
function offPageSentence(total: number, offPage: number): string | null {
  if (offPage <= 0) return null;
  if (offPage === total) {
    return total === 1
      ? "This row is on another page and is not on screen."
      : `None of these ${total} rows are on the page you are looking at.`;
  }
  return offPage === 1
    ? `1 of these ${total} rows is on another page and is not on screen.`
    : `${offPage} of these ${total} rows are on other pages and are not on screen.`;
}

/** What a stopped run left unsettled, in words; null when nothing was. */
function stoppedSentence(action: BulkAction, interrupted: number, notSent: number): string | null {
  if (interrupted + notSent === 0) return null;
  const parts = ["You stopped this run."];
  if (notSent > 0) {
    parts.push(
      `${notSent} ${plural(notSent, "row was", "rows were")} not sent and ${plural(notSent, "is", "are")} unchanged.`,
    );
  }
  if (interrupted > 0) {
    parts.push(
      `${interrupted} ${plural(interrupted, "row was", "rows were")} being sent when you stopped and may or may not have been ${
        action === "approve" ? "approved" : "rejected"
      }. Check the list below, which has been reloaded.`,
    );
  }
  return parts.join(" ");
}

const sameIds = (a: number[], b: number[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/**
 * Whether an id list can be the set the queue shows: as many ids as the list
 * endpoint counts right now, and every row on screen among them.
 */
function agreesWithList(ids: number[], listCount: number | null, visibleIds?: number[]): boolean {
  if (ids.length !== listCount) return false;
  if (!visibleIds) return true;
  const set = new Set(ids);
  return visibleIds.every((id) => set.has(id));
}

export interface BulkReviewBarProps {
  /** The queue's current filters. Must be the same object the list was fetched with. */
  filters: SubmissionListParams;
  /**
   * Every ticked id, on this page or another. This list, and nothing else, is
   * what Approve and Reject act on.
   */
  selectedIds: number[];
  onSelectionChange: (ids: number[]) => void;
  /**
   * Ids of the rows on the page being looked at. With it the bar can say how
   * many selected rows are out of sight; without it that line is left out.
   */
  visibleIds?: number[];
  /** Total rows matching `filters`, as reported by the list endpoint. */
  matchCount: number;
  /** Called after a run so the caller can refetch. */
  onCompleted: () => void;
}

type Phase = "idle" | "confirming" | "running" | "done";

export function BulkReviewBar({
  filters,
  selectedIds,
  onSelectionChange,
  visibleIds,
  matchCount,
  onCompleted,
}: BulkReviewBarProps) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [action, setAction] = useState<BulkAction>("approve");
  const [note, setNote] = useState("");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [failures, setFailures] = useState<BulkReviewFailure[]>([]);
  const [succeededCount, setSucceededCount] = useState(0);
  const [unsettled, setUnsettled] = useState({ interrupted: 0, notSent: 0 });
  const [error, setError] = useState<string | null>(null);
  const selectAllButtonRef = useRef<HTMLButtonElement>(null);
  const [selectingAll, setSelectingAll] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  // The selection as "Select all matching" left it, kept only while it was the
  // whole match set. "All N matching rows selected" is shown against this, not
  // against a count that happens to be equal.
  const [matchSet, setMatchSet] = useState<number[] | null>(null);
  // Bumped whenever a pending "Select all matching" reply must be ignored.
  const selectAllRequestRef = useRef(0);
  const selectAllAbortRef = useRef<AbortController | null>(null);
  const cancelSelectAll = () => {
    selectAllRequestRef.current += 1;
    selectAllAbortRef.current?.abort();
    setSelectingAll(false);
    setMatchSet(null);
  };
  const latestSelectedRef = useRef(selectedIds);
  useEffect(() => {
    latestSelectedRef.current = selectedIds;
  });
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  // A filter change invalidates any selection: the ids were chosen against a
  // different match set, and silently carrying them forward is how an editor
  // approves something they have scrolled away from.
  const filterKey = JSON.stringify(filters);
  useEffect(() => {
    cancelSelectAll();
    if (phase === "running") return;
    onSelectionChange([]);
    setPhase("idle");
    setFailures([]);
    setError(null);
    // onSelectionChange is the caller's setState; depending on it would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterKey]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      selectAllRequestRef.current += 1;
      selectAllAbortRef.current?.abort();
    },
    [],
  );

  // The id list takes a moment to arrive. It is applied only if nothing moved
  // meanwhile: same filters, no Clear, and the same ticked rows as at the
  // click. Otherwise a late reply would re-tick a row the editor just
  // unticked, or select rows from a match set that is no longer on screen.
  const selectAllMatching = async () => {
    if (selectingAll) return;
    const request = ++selectAllRequestRef.current;
    const isStale = () => request !== selectAllRequestRef.current;
    const selectedAtClick = selectedIds;
    const controller = new AbortController();
    selectAllAbortRef.current = controller;
    const signal = controller.signal;
    setError(null);
    setSelectingAll(true);
    try {
      const ids = (await quickMatchSet(signal)) ?? (await pagedMatchSet(signal, isStale));
      if (ids === null || isStale()) return;
      if (sameIds(latestSelectedRef.current, selectedAtClick)) {
        // "All N matching rows selected" is shown against this set, and only
        // while the N on screen is still its size.
        setMatchSet(ids);
        onSelectionChange(ids);
      }
    } catch {
      if (isStale()) return;
      setError(SELECT_ALL_FAILED);
    }
    setSelectingAll(false);
  };

  /**
   * The fast way: one id request and one count request, side by side. Null
   * when the id reply cannot be trusted or either request failed, which sends
   * the caller to the page-by-page read.
   */
  const quickMatchSet = async (signal: AbortSignal): Promise<number[] | null> => {
    try {
      const [{ ids }, { count }] = await Promise.all([
        listSubmissionIds(filters, { signal }),
        listSubmissions({ ...filters, pageSize: 1 }, { signal }),
      ]);
      return agreesWithList(ids, count, visibleIds) ? ids : null;
    } catch {
      return null;
    }
  };

  /** The certain way. Null when the answer is no longer wanted; throws if it cannot be read. */
  const pagedMatchSet = async (signal: AbortSignal, isStale: () => boolean) => {
    if (isStale()) return null;
    const { ids } = await listAllMatchingSubmissionIds(filters, { signal });
    return ids;
  };

  const begin = (next: BulkAction, opener: HTMLButtonElement) => {
    if (!selectedIds.length || selectingAll) return;
    openerRef.current = opener;
    setAction(next);
    setFailures([]);
    setError(null);
    setPhase("confirming");
  };

  const run = async (which: BulkAction, ids: number[], reviewNotes: string) => {
    // One run at a time: a second click on the confirm button while the
    // dialog is still closing must not send the batch again.
    if (abortRef.current) return;
    setPhase("running");
    setProgress({ done: 0, total: ids.length });
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const result = await bulkReviewSubmissions(which, ids, {
        reviewNotes,
        onProgress: (done, total) => setProgress({ done, total }),
        signal: controller.signal,
      });
      setSucceededCount(result.succeeded.length);
      setFailures(result.failed);
      setUnsettled({
        interrupted: result.interrupted.length,
        notSent: result.notSent.length,
      });
      setPhase("done");
      onSelectionChange([]);
    } catch {
      // The service reports failed rows instead of throwing, so this is
      // something unexpected. Keep the selection and hand the bar back.
      setError(
        "The run stopped unexpectedly. Some rows may have been saved; check the list before trying again.",
      );
      setPhase("idle");
    } finally {
      abortRef.current = null;
      onCompleted();
    }
  };

  const visible = visibleIds ? new Set(visibleIds) : null;
  const offPageCount = visible ? selectedIds.filter((id) => !visible.has(id)).length : 0;

  let panel: ReactNode = null;

  if (phase === "running" || phase === "done") {
    const running = phase === "running";
    const stopped = stoppedSentence(action, unsettled.interrupted, unsettled.notSent);
    const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
    panel = (
      <div
        ref={panelRef}
        tabIndex={-1}
        className={cn(
          "rounded-lg border border-border p-4 mb-4",
          running ? "bg-muted/40" : "bg-card",
        )}
      >
        <div className={cn("flex items-center mb-2", running ? "gap-3" : "gap-2")}>
          {running && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          {!running && !stopped && <Check className="h-4 w-4 text-green-600" aria-hidden />}
          {!running && stopped && <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden />}
          {/* One live region for both phases, so the result is read out when
              it replaces the progress count. */}
          <span className="text-sm font-medium" role="status">
            {running
              ? `${action === "approve" ? "Approving" : "Rejecting"} ${progress.done} of ${progress.total}`
              : `${succeededCount} ${action === "approve" ? "approved" : "rejected"}${
                  failures.length > 0 ? `, ${failures.length} failed` : ""
                }${stopped ? `, ${unsettled.interrupted + unsettled.notSent} not confirmed` : ""}`}
          </span>
          {running ? (
            <Button
              variant="outline"
              size="sm"
              className="ml-auto"
              onClick={() => abortRef.current?.abort()}
            >
              Stop
            </Button>
          ) : (
            <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setPhase("idle")}>
              <X className="h-4 w-4" aria-hidden />
              <span className="sr-only">Dismiss</span>
            </Button>
          )}
        </div>
        {running && (
          <>
            <div className="h-2 w-full rounded bg-border overflow-hidden">
              <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
            </div>
            <p className="text-xs text-muted-foreground mt-2">
              Rows already processed are saved. Stopping leaves the rest untouched.
            </p>
          </>
        )}
        {!running && stopped && <p className="text-sm mb-2">{stopped}</p>}
        {!running && failures.length > 0 && (
          <div className="mt-2">
            {/* Listed, not counted: "12 failed" gives an editor nothing to act
                on across a 2,443-row run. */}
            <ul className="text-xs text-muted-foreground max-h-40 overflow-y-auto space-y-1">
              {failures.map((f) => (
                <li key={f.id}>
                  <span className="font-mono">#{f.id}</span> — {f.reason}
                </li>
              ))}
            </ul>
            <Button
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={() => {
                // Not asked again: these rows and this action (and, for a
                // reject, this comment) are what the editor just confirmed.
                // Rows a Stop left unsettled are never in this list.
                const retry = failures.map((f) => f.id);
                setFailures([]);
                void run(action, retry, note);
              }}
            >
              Retry {failures.length} failed
            </Button>
          </div>
        )}
      </div>
    );
  } else if (selectedIds.length) {
    const allMatchingSelected =
      matchSet !== null && matchSet.length === matchCount && sameIds(selectedIds, matchSet);
    const offPage = offPageSummary(selectedIds.length, offPageCount);
    panel = (
      <div
        ref={panelRef}
        tabIndex={-1}
        className="rounded-lg border border-border bg-muted/40 p-3 mb-4 flex flex-wrap items-center gap-3"
      >
        <span className="text-sm font-medium" role="status">
          {`${selectedIds.length} selected${offPage ? `, ${offPage}` : ""}`}
        </span>

        {/* "on this page" and "all matching" are deliberately distinct (#101
            AC-2). Before #115 the client had no notion of a match set beyond the
            page it held, so this offer could not have been made truthfully. */}
        {matchCount > selectedIds.length && (
          <Button
            ref={selectAllButtonRef}
            variant="link"
            size="sm"
            className="h-auto p-0"
            // aria-disabled, not disabled: the link keeps the keyboard focus
            // while the list loads.
            aria-disabled={selectingAll || undefined}
            aria-busy={selectingAll || undefined}
            onClick={selectAllMatching}
          >
            {selectingAll && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
            {selectingAll
              ? `Loading all ${matchCount} matching...`
              : `Select all ${matchCount} matching`}
          </Button>
        )}
        {allMatchingSelected && (
          <span className="text-xs text-muted-foreground">
            All {matchCount} matching rows selected
          </span>
        )}

        <div className="ml-auto flex items-center gap-2">
          {/* Off until the id list settles, so the count cannot change under
              an open confirm dialog. */}
          <Button
            size="sm"
            className={APPROVE_BUTTON_CLASS}
            disabled={selectingAll}
            onClick={(e) => begin("approve", e.currentTarget)}
          >
            Approve
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={selectingAll}
            onClick={(e) => begin("reject", e.currentTarget)}
          >
            Reject
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              cancelSelectAll();
              onSelectionChange([]);
            }}
          >
            Clear
          </Button>
        </div>

        {error && (
          <p role="alert" className="w-full text-xs text-destructive">
            <span>{error}</span>
            {error === SELECT_ALL_FAILED && (
              <Button
                type="button"
                variant="link"
                size="sm"
                className="ml-2 h-auto p-0 text-xs"
                onClick={() => {
                  // This message leaves as soon as the read starts again; focus
                  // goes to the select-all link, which shows the progress.
                  selectAllButtonRef.current?.focus();
                  void selectAllMatching();
                }}
              >
                Try again
              </Button>
            )}
          </p>
        )}
      </div>
    );
  }

  return (
    <>
      {panel}
      <AlertDialog
        open={phase === "confirming"}
        onOpenChange={(open) => {
          if (!open) setPhase("idle");
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            // The dialog has no trigger to return focus to. After Cancel the button
            // that opened it is still there; after a confirm the bar has
            // become the progress panel, so focus goes to that.
            const target = openerRef.current?.isConnected ? openerRef.current : panelRef.current;
            if (target) {
              event.preventDefault();
              target.focus();
            }
          }}
        >
          <ConfirmBody
            action={action}
            count={selectedIds.length}
            offPageCount={offPageCount}
            onConfirm={(reviewNotes) => {
              // The dialog stays clickable while it animates shut. A second
              // click then must not start another run over whatever the
              // selection has become.
              if (phase !== "confirming") return;
              // Kept so "Retry failed" sends the comment already confirmed.
              setNote(reviewNotes);
              void run(action, selectedIds, reviewNotes);
            }}
          />
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

interface ConfirmBodyProps {
  action: BulkAction;
  count: number;
  offPageCount: number;
  /** Called with the trimmed comment (empty for an approve). */
  onConfirm: (reviewNotes: string) => void;
}

/**
 * What the confirm dialog shows. A separate component so what was typed is
 * thrown away each time the dialog closes. Radix puts the first focus on
 * Cancel, the choice that changes nothing.
 */
function ConfirmBody({ action, count, offPageCount, onConfirm }: ConfirmBodyProps) {
  const [confirmText, setConfirmText] = useState("");
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const fieldId = useId();
  const noteId = `${fieldId}-note`;
  const countId = `${fieldId}-count`;

  const verb = action === "approve" ? "Approve" : "Reject";
  const expected = String(count);
  const needsTypedCount = count >= CONFIRM_THRESHOLD;
  const offPage = offPageSentence(count, offPageCount);

  const confirm = () => {
    if (action === "reject" && !note.trim()) {
      setNoteError(REJECT_NOTE_REQUIRED);
      noteRef.current?.focus();
      return;
    }
    onConfirm(note.trim());
  };

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>
          {verb} {count} {plural(count, "submission", "submissions")}?
        </AlertDialogTitle>
        <AlertDialogDescription>
          {action === "approve"
            ? `Approving publishes ${plural(count, "this", "these")} to the catalog and assigns permanent catalog numbers. It cannot be undone.`
            : `This marks ${plural(count, "it", "all of them")} rejected.`}
          {offPage && <span className="mt-2 block font-medium text-foreground">{offPage}</span>}
        </AlertDialogDescription>
      </AlertDialogHeader>

      {action === "reject" && (
        <div className="space-y-2">
          <Label htmlFor={noteId}>Comment (required)</Label>
          <Textarea
            id={noteId}
            ref={noteRef}
            rows={3}
            maxLength={REJECT_NOTE_MAX_LENGTH}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              if (noteError && e.target.value.trim()) setNoteError(null);
            }}
            aria-required="true"
            aria-invalid={noteError ? true : undefined}
            aria-describedby={noteError ? `${noteId}-hint ${noteId}-error` : `${noteId}-hint`}
            className={`resize-none ${noteError ? "border-destructive" : ""}`}
          />
          <p id={`${noteId}-hint`} className="text-xs text-muted-foreground">
            Saved as the reason on{" "}
            {plural(count, "the rejected submission", `each of the ${count} rejected submissions`)}.
          </p>
          {noteError && (
            <p id={`${noteId}-error`} className="text-sm text-destructive">
              {noteError}
            </p>
          )}
        </div>
      )}

      {needsTypedCount && (
        <div className="space-y-2">
          <Label htmlFor={countId}>
            Type <span className="font-mono">{expected}</span> to confirm
          </Label>
          <Input
            id={countId}
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            inputMode="numeric"
            autoComplete="off"
            className="w-28"
          />
        </div>
      )}

      <AlertDialogFooter>
        <AlertDialogCancel>Cancel</AlertDialogCancel>
        <Button
          variant={action === "reject" ? "destructive" : "default"}
          className={action === "approve" ? APPROVE_BUTTON_CLASS : undefined}
          disabled={needsTypedCount && confirmText.trim() !== expected}
          onClick={confirm}
        >
          {verb} {count}
        </Button>
      </AlertDialogFooter>
    </>
  );
}

export default BulkReviewBar;
