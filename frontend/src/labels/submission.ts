/**
 * Canonical user-facing labels for the Submission workflow.
 * Authority: docs/glossary.md (Submission) and docs/devel/vocab.md (Action Verbs).
 */

export const SUBMISSION_LABELS = {
  toast: {
    received: "Submission received",
    failed: "Submission failed",
  },
  action: {
    submitMarking: "Submit Marking",
    submitNewMarking: "Submit New Marking",
    submitEditToMarking: "Submit Edit to Existing Marking",
    submitCover: "Submit Cover",
    submitNewCover: "Submit New Cover",
    submitEditToCover: "Submit Edit to Cover",
    submitBatch: "Submit Batch",
    // Start a NEW Submission from an existing Entry's fields (Trello T44).
    createSimilarMarking: "Create Similar Marking",
    createSimilarCover: "Create Similar Cover",
    resubmit: "Resubmit",
    // Editor-only pair on the Marking and Cover forms. "Submit for Review"
    // replaces the mode-specific submit label for editors so the two buttons
    // read as a choice; contributors keep the mode-specific label above.
    submitForReview: "Submit for Review",
    submitAndApprove: "Submit & Approve",
    submitAndApproveAll: "Submit & Approve All",
    saveDraft: "Save Draft",
  },
} as const;
