import { useEffect, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { scrollBehavior } from "@/lib/motion";
import type { FormNotice, FormProblem } from "@/hooks/useFormProblems";

interface FormErrorSummaryProps {
  /** True once a send has failed; the summary shows while there is something to say. */
  shown: boolean;
  /** Problems with fields, each naming the element to go to. */
  problems: FormProblem[];
  /** A failure that is not about a field (the network, the server, an unanswered send). */
  notice: FormNotice | null;
  /** Goes up on every failed send; the summary takes focus each time. */
  focusKey: number;
  /** Shows and focuses the field with this id (the form's own scroll-and-focus). */
  onGoTo: (targetId: string) => void;
  /** Hides the summary: Dismiss on a notice, and when nothing is left to say. */
  onDismiss: () => void;
}

/** Problems in the order their fields come on the page, whatever order they were found in. */
function inPageOrder(problems: FormProblem[]): FormProblem[] {
  if (typeof document === "undefined") return problems;
  return problems
    .map((problem, index) => ({ problem, index, el: document.getElementById(problem.targetId) }))
    .sort((a, b) => {
      if (!a.el || !b.el || a.el === b.el) return a.index - b.index;
      return a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    })
    .map((entry) => entry.problem);
}

/**
 * The list of what stopped a form from being sent, at the top of the form
 * (Trello T136; the GOV.UK error summary pattern, WCAG 3.3.1). Each problem is
 * a link to its field, the list takes focus when a send fails, and each field
 * keeps its own message beside it. Built from the form's own error map, so a
 * problem leaves the list when its field is fixed.
 */
export function FormErrorSummary({ shown, problems, notice, focusKey, onGoTo, onDismiss }: FormErrorSummaryProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const ordered = useMemo(() => inPageOrder(problems), [problems]);
  const visible = shown && (ordered.length > 0 || notice != null);

  // The summary answers a send. Once its last line is fixed it is over: left
  // "shown", it would come back as an alert on the next keystroke that made a
  // field invalid, while the person was typing.
  useEffect(() => {
    if (shown && !visible) onDismiss();
  }, [shown, visible, onDismiss]);

  // Dismiss removes the box together with its own button. Focus goes to the
  // form's send button, not to the top of the page.
  const dismiss = () => {
    const box = boxRef.current;
    const form = box?.closest("form");
    const next =
      form?.querySelector<HTMLElement>('button[type="submit"]:not([disabled])') ??
      Array.from(form?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? []).find(
        (button) => !box?.contains(button),
      ) ??
      null;
    onDismiss();
    next?.focus();
  };

  useEffect(() => {
    const box = boxRef.current;
    if (focusKey === 0 || !box) return;
    // Focus is what matters; the scroll is a courtesy where the browser has it.
    box.scrollIntoView?.({ behavior: scrollBehavior(), block: "start" });
    box.focus({ preventScroll: true });
  }, [focusKey]);

  if (!visible) return null;

  return (
    <div
      ref={boxRef}
      role="alert"
      tabIndex={-1}
      aria-labelledby="form-error-summary-title"
      data-testid="form-error-summary"
      className="mb-6 scroll-mt-24 rounded-md border-2 border-destructive bg-destructive/5 p-4"
    >
      <h2 id="form-error-summary-title" className="font-heading text-lg font-semibold text-foreground">
        {ordered.length > 1 ? `There are ${ordered.length} problems` : "There is a problem"}
      </h2>
      {notice && (
        <p className="mt-2 text-sm text-foreground">
          <strong>{notice.title}.</strong>
          {notice.description ? ` ${notice.description}` : ""}
        </p>
      )}
      {ordered.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          {ordered.map((problem) => (
            <li key={`${problem.targetId}:${problem.message}`}>
              <a
                href={`#${problem.targetId}`}
                className="font-medium text-destructive underline"
                onClick={(event) => {
                  event.preventDefault();
                  onGoTo(problem.targetId);
                }}
              >
                {problem.message}
              </a>
            </li>
          ))}
        </ul>
      )}
      {notice && ordered.length === 0 && (
        <Button type="button" variant="outline" size="sm" className="mt-3" onClick={dismiss}>
          Dismiss
        </Button>
      )}
    </div>
  );
}
