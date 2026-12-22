// A write the server never answered may still have been saved. That happens
// when the client's own timer runs out, and when the proxy answers 502 or 504
// for a worker that was killed or too slow. These names let the API client
// mark that case and the forms word it, so nobody is told to "try again" and
// sends a second copy.

/** `code` on the error the API client rejects with for such a write. */
export const UNCERTAIN_WRITE_CODE = "UNCERTAIN_WRITE";

/**
 * The error's own message. It is neutral on purpose: it also reaches writes
 * that save nothing (signing in, signing out). A caller that knows what was
 * being saved adds the "it may have gone through, check first" part itself.
 */
export const UNCERTAIN_WRITE_MESSAGE = "The server did not answer.";

/** True for a write (POST, PUT, PATCH, DELETE) whose outcome is not known. */
export function isUncertainWrite(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === UNCERTAIN_WRITE_CODE;
}

/**
 * An editor's decision on a Cover (approve, reject, return) that got no
 * answer. Worded like the review screens' own unanswered decision
 * (lib/reviewDecision.ts); the Cover page itself shows whether it was saved.
 */
export const COVER_DECISION_UNCERTAIN_NOTICE = {
  title: "Decision not confirmed",
  description:
    "The server did not answer, so this decision may or may not have been saved. " +
    "Reload this page to check before deciding again.",
} as const;
