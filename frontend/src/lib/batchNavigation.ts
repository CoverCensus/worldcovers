import { getSubmissionBatch } from "@/services/submissionBatches";

/**
 * Find the next pending, reviewable sibling Submission in the same batch.
 * Returns null if the batch cannot be loaded or no pending sibling is reviewable.
 */
export async function findNextPendingBatchSubmission(
  batchId: number,
  currentSubmissionId: number,
): Promise<number | null> {
  try {
    const batch = await getSubmissionBatch(batchId);
    const items = batch.submissions ?? [];
    const currentIndex = items.findIndex((item) => item.id === currentSubmissionId);
    const ordered =
      currentIndex >= 0
        ? [...items.slice(currentIndex + 1), ...items.slice(0, currentIndex)]
        : items;
    const next = ordered.find(
      (item) =>
        item.id !== currentSubmissionId &&
        item.canReview &&
        String(item.status || "").toLowerCase() === "pending",
    );
    return next ? next.id : null;
  } catch {
    return null;
  }
}
