import { useEffect, useState } from "react";

import { findOwnWaitingMarkingChange } from "@/services/submissions";

/**
 * What is known about the signed-in person's own waiting change for a Marking:
 * not asked, still being asked, none, one (its submission id), or not known
 * because the check failed or could not see every row.
 */
export type OwnWaitingChangeState =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "clear" }
  | { state: "found"; submissionId: number }
  | { state: "unknown" };

const IDLE: OwnWaitingChangeState = { state: "idle" };
const LOADING: OwnWaitingChangeState = { state: "loading" };

/**
 * Asks once per Marking whether the person already has a pending or returned
 * submission for it (Trello T145). Pass null to ask nothing. A failed or
 * incomplete check is "unknown", never "clear".
 */
export function useOwnWaitingChange(markingId: number | null): OwnWaitingChangeState {
  const [result, setResult] = useState<OwnWaitingChangeState>(markingId == null ? IDLE : LOADING);

  useEffect(() => {
    if (markingId == null) {
      setResult(IDLE);
      return undefined;
    }
    const controller = new AbortController();
    setResult(LOADING);
    findOwnWaitingMarkingChange(markingId, { signal: controller.signal })
      .then((found) => {
        if (controller.signal.aborted) return;
        if (found.submission) setResult({ state: "found", submissionId: found.submission.id });
        else setResult(found.complete ? { state: "clear" } : { state: "unknown" });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ state: "unknown" });
      });
    return () => controller.abort();
  }, [markingId]);

  return result;
}
