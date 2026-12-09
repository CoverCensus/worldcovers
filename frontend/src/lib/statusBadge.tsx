/**
 * Submission status colors shared by the Dashboard lists, the counts bar (T96) and the two
 * review screens (T144).
 */
import { Badge } from "@/components/ui/badge";

export type SubmissionStatusKey = "draft" | "approved" | "rejected" | "needs_revision" | "pending";

const PILL_BASE = "rounded-full border px-3 py-1 text-xs font-semibold shadow-sm";

type StatusColors = {
  /** Border, fill and text. */
  rest: string;
  /** The resting fill again, for under the pointer: without it the Badge's own hover fill shows. */
  still: string;
  /** The fill under the pointer where the badge or tile can be clicked. */
  hover: string;
};

const STATUS_COLORS: Record<SubmissionStatusKey, StatusColors> = {
  draft: {
    rest: "border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100",
    still: "hover:bg-slate-100 dark:hover:bg-slate-800",
    hover: "hover:bg-slate-200 dark:hover:bg-slate-700",
  },
  // green-700, not 600: white on green-600 is 3.2:1, under the 4.5:1 WCAG 1.4.3 asks for small text.
  approved: {
    rest: "border-green-800 bg-green-700 text-white",
    still: "hover:bg-green-700",
    hover: "hover:bg-green-700",
  },
  rejected: {
    rest: "border-red-700 bg-red-600 text-white",
    still: "hover:bg-red-600",
    hover: "hover:bg-red-600",
  },
  needs_revision: {
    rest: "border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100",
    still: "hover:bg-amber-100 dark:hover:bg-amber-950",
    hover: "hover:bg-amber-200 dark:hover:bg-amber-900",
  },
  pending: {
    rest: "border-blue-300 bg-blue-100 text-blue-900 dark:border-blue-700 dark:bg-blue-950 dark:text-blue-100",
    still: "hover:bg-blue-100 dark:hover:bg-blue-950",
    hover: "hover:bg-blue-200 dark:hover:bg-blue-900",
  },
};

const STATUS_LABEL: Record<SubmissionStatusKey, string> = {
  draft: "Draft",
  approved: "Approved",
  rejected: "Rejected",
  needs_revision: "Needs Revision",
  pending: "Pending",
};

/** Normalize an API/UI status to a color key. Unknown values read as pending. */
export function submissionStatusKey(status: string): SubmissionStatusKey {
  switch (String(status || "").toLowerCase()) {
    case "draft":
      return "draft";
    case "approved":
      return "approved";
    case "rejected":
      return "rejected";
    case "needs_revision":
    case "revision":
      return "needs_revision";
    default:
      return "pending";
  }
}

/**
 * Color classes for a status without the badge shape. `clickable` adds a change of fill under
 * the pointer; a badge that only states the status must not look as if it can be pressed.
 */
export function statusColorClass(status: string, options: { clickable: boolean }): string {
  const colors = STATUS_COLORS[submissionStatusKey(status)];
  return `${colors.rest} ${options.clickable ? colors.hover : colors.still}`;
}

/**
 * The status pill. `onClick` makes it a redundant click target (T97): a mouse
 * shortcut to the same place as the row's title link, with no tab stop of its
 * own, so keyboard and screen-reader users meet one link per row.
 */
export function getStatusBadge(
  status: string,
  props: { onClick?: () => void; className?: string } = {},
) {
  const colors = statusColorClass(status, { clickable: props.onClick != null });
  const extra = props.className ? ` ${props.className}` : "";
  return (
    <Badge className={`${PILL_BASE} ${colors}${extra}`} onClick={props.onClick}>
      {STATUS_LABEL[submissionStatusKey(status)]}
    </Badge>
  );
}
