/**
 * The data behind the "Sent" confirmation (card C6, pages/SubmissionSent.tsx).
 * The Marking and Cover forms put it in router state on a successful Submit.
 */

/** What the Marking or Cover form hands to the "Sent" confirmation (card C6). */
export interface SubmissionSentSummary {
  subject: "marking" | "cover";
  /** A new entry, a change to a published one, or a returned submission sent back. */
  change: "new" | "edit" | "resubmit";
  /** One line naming what was sent, e.g. `Townmark "PAID", Huntsville, Alabama`. */
  what: string;
  /** The state whose editors review it, when known. */
  regionName: string;
  pictureCount: number;
  /** A new Marking sent with the cover it is on (the form's Cover section). */
  withCover: boolean;
  submissionId: number | null;
  /**
   * The last link on the page: "Submit another Marking" to a fresh form after
   * a new or revised entry, "Back to this Marking" after an edit of a
   * published one (another blank form makes no sense there).
   */
  nextHref: string;
  nextLabel: string;
}

/** The router-state key the forms use to show this view in place of the form. */
export const SENT_STATE_KEY = "sentSubmission";

/**
 * Reads the summary back from router state. Router state survives a reload and
 * can hold anything, so every field is checked; anything malformed shows the form.
 */
export function readSentSummary(state: unknown): SubmissionSentSummary | null {
  if (!state || typeof state !== "object") return null;
  const raw = (state as Record<string, unknown>)[SENT_STATE_KEY];
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  const isText = (value: unknown): value is string => typeof value === "string";
  if (s.subject !== "marking" && s.subject !== "cover") return null;
  if (s.change !== "new" && s.change !== "edit" && s.change !== "resubmit") return null;
  if (!isText(s.what) || !isText(s.regionName) || !isText(s.nextHref) || !isText(s.nextLabel)) return null;
  if (typeof s.pictureCount !== "number" || typeof s.withCover !== "boolean") return null;
  const submissionId = typeof s.submissionId === "number" ? s.submissionId : null;
  if (s.submissionId != null && submissionId === null) return null;
  return {
    subject: s.subject,
    change: s.change,
    what: s.what,
    regionName: s.regionName,
    pictureCount: s.pictureCount,
    withCover: s.withCover,
    submissionId,
    nextHref: s.nextHref,
    nextLabel: s.nextLabel,
  };
}
