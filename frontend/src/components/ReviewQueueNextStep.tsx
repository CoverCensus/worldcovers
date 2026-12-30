/**
 * The editor's next step on the home page (Trello T141): how many submissions
 * are waiting for review, as a link to the review queue.
 *
 * The number is the Dashboard's own "To review" total: one page_size=1 request
 * that the server scopes to the editor's Collections. It follows the honest
 * states rule (Trello T136): a number is shown only once it is known. While it
 * loads, or after the request failed, the line says so and never reads 0,
 * because a zero here tells an editor that nobody is waiting on them.
 *
 * A number that was received stays on the page when a later refresh fails
 * (the query asks again whenever the window regains focus): one dropped
 * request must not swap a known count for an alert. A quiet line under it
 * says the refresh did not work.
 */
import { useLayoutEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { ClipboardList, Loader2 } from "lucide-react";
import { Link } from "react-router-dom";
import { LoadFailed } from "@/components/LoadFailed";
import { Button } from "@/components/ui/button";
import { buildDashboardParams, dashboardHref, defaultTabParams } from "@/lib/dashboardParams";
import { httpStatusOf } from "@/lib/httpStatus";
import { listSubmissions } from "@/services/submissions";

// The review tab filtered to pending, so the list the editor lands on has the
// same rows the number counted. It is the address the Dashboard's "To review"
// tile uses; the tab on its own also lists submissions already decided.
const REVIEW_QUEUE_HREF = dashboardHref(
  buildDashboardParams({
    tab: "editor",
    submissions: defaultTabParams(),
    editor: { ...defaultTabParams(), status: "pending" },
  }).toString(),
);

// The session has ended. The shared client (lib/api.ts) asks for a session
// re-check on this answer, and that re-check signs the person out.
const SESSION_ENDED_STATUS = 401;

// Keyed by the user: the server scopes the total to that editor's Collections.
const reviewQueueCountKey = (userId: number) => ["review-queue-waiting-count", userId] as const;

async function getReviewQueueCount(signal: AbortSignal): Promise<number> {
  const { count } = await listSubmissions(
    { mode: "editor", status: "pending", pageSize: 1 },
    { signal },
  );
  // A reply with no total is not "none waiting": it is a count that is not known.
  if (count === null) throw new Error("The review queue reply had no total.");
  return count;
}

function waitingLabel(waiting: number): string {
  const noun = waiting === 1 ? "submission" : "submissions";
  return `${waiting.toLocaleString()} ${noun} waiting for review`;
}

interface RefreshFailedProps {
  onRetry: () => void;
  /** True while the retry is running: the button says so and cannot be pressed twice. */
  retrying: boolean;
}

/** The quiet line under a known number whose refresh failed. A status, not an alert. */
function RefreshFailed({ onRetry, retrying }: RefreshFailedProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // As in LoadFailed: when a retry works this line leaves the page, and a
  // layout cleanup runs while the button is still in it. Focus the button held
  // goes to the box the line sat in, never back to the top of the document.
  useLayoutEffect(() => {
    const button = buttonRef.current;
    const box = rowRef.current?.parentElement ?? null;
    return () => {
      if (button && document.activeElement === button) box?.focus({ preventScroll: true });
    };
  }, []);

  return (
    <div ref={rowRef} className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-1 text-sm text-muted-foreground">
      <p role="status">Could not check again just now.</p>
      <Button
        ref={buttonRef}
        type="button"
        variant="outline"
        size="sm"
        aria-disabled={retrying}
        aria-busy={retrying || undefined}
        onClick={() => {
          if (!retrying) onRetry();
        }}
      >
        {retrying ? "Trying again..." : "Try again"}
      </Button>
    </div>
  );
}

interface ReviewQueueNextStepProps {
  /** The signed-in editor. Render this for editors only: mounting it makes the request. */
  userId: number;
}

export function ReviewQueueNextStep({ userId }: ReviewQueueNextStepProps) {
  const query = useQuery({
    queryKey: reviewQueueCountKey(userId),
    queryFn: ({ signal }) => getReviewQueueCount(signal),
    // One answer, said at once: a failure shows with Try again instead of
    // "Checking..." for the several seconds the default retries would take.
    retry: false,
  });
  const retry = () => void query.refetch();

  // Not a connection problem, so the line does not say it is one: it steps
  // aside for the sign-out that follows.
  if (query.isError && httpStatusOf(query.error) === SESSION_ENDED_STATUS) return null;

  const waiting = query.data;
  return (
    // Not a Tab stop: focusable only so that focus has somewhere to stand
    // when the quiet line leaves.
    <div
      tabIndex={-1}
      className="mt-6 flex min-h-12 w-fit max-w-full flex-col items-start justify-center rounded-md border border-border bg-card px-4 py-1 text-base text-foreground shadow-archival-md"
    >
      {waiting !== undefined ? (
        <>
          {waiting === 0 ? (
            <p className="flex min-h-10 items-center">Nothing is waiting for review.</p>
          ) : (
            <Link
              to={REVIEW_QUEUE_HREF}
              className="inline-flex min-h-10 items-center gap-2 font-medium text-primary underline underline-offset-4 hover:text-primary/90"
            >
              <ClipboardList className="h-5 w-5 shrink-0" aria-hidden="true" />
              {waitingLabel(waiting)}
            </Link>
          )}
          {query.isError && <RefreshFailed onRetry={retry} retrying={query.isFetching} />}
        </>
      ) : query.isError ? (
        // A first load that failed: there is no number to keep. Asking again
        // puts the query back to loading, so this message has no "retrying" state.
        <LoadFailed
          compact
          message="Could not check the review queue. Check your connection, then try again."
          onRetry={retry}
        />
      ) : (
        <p role="status" className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden="true" />
          Checking the review queue...
        </p>
      )}
    </div>
  );
}
