import { isUncertainWrite } from "@/lib/uncertainWrite";

/** The three things an editor can decide about a submission. */
export type ReviewDecision = "approve" | "reject" | "revision";

/** What the pressed button says while its decision is being saved (Trello T136). */
export const DECISION_BUSY_LABEL: Readonly<Record<ReviewDecision, string>> = {
  approve: "Approving...",
  reject: "Rejecting...",
  revision: "Returning...",
};

/**
 * The line under "Approved" / "Rejected" / "Submission returned". It used to
 * say a comment was saved whether or not one was written.
 */
export function decisionSavedDescription(comment: string, coverCreated = false): string | undefined {
  const commented = comment.trim().length > 0;
  if (coverCreated) {
    return commented
      ? "Your comment was saved. A Cover submission was created for review."
      : "A Cover submission was created for review.";
  }
  return commented ? "Your comment was saved for the contributor." : undefined;
}

/** What to say beside the decision buttons when a decision could not be saved. */
export function decisionFailureMessage(err: unknown): string {
  if (isUncertainWrite(err)) {
    return (
      "The server did not answer, so this decision may or may not have been saved. " +
      "Check the review queue before deciding again."
    );
  }
  const reason = err instanceof Error && err.message ? ` ${err.message}` : " Please try again.";
  return `The decision was not saved.${reason}`;
}
