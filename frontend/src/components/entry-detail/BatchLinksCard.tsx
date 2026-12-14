import { Link } from "react-router-dom";
import { ExternalLink } from "lucide-react";

import imageNotAvailable from "@/assets/image-not-available.jpg";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { coverTypeLabel } from "@/lib/coverTypes";
import { withReturnTo } from "@/lib/returnTo";
import type { SubmissionBatchLink } from "@/services/submissions";

export function BatchBadge({
  batchId,
  isEditor,
}: {
  batchId: number;
  isEditor: boolean;
}) {
  const badge = (
    <Badge
      variant="secondary"
      className={
        isEditor
          ? "rounded-full px-2.5 py-0.5 text-xs hover:bg-secondary/80"
          : "rounded-full px-2.5 py-0.5 text-xs"
      }
    >
      Batch #{batchId}
    </Badge>
  );
  if (!isEditor) return badge;
  return (
    <Link to={`/dashboard?tab=editor&e_batch=${batchId}`} className="inline-flex">
      {badge}
    </Link>
  );
}

function batchLinkStatusInfo(
  rawStatus: string,
  isPublished: boolean,
): { label: string; className: string } {
  const normalized = rawStatus.trim().toLowerCase();
  if (normalized === "published" || (isPublished && !normalized)) {
    return {
      label: "Published",
      className:
        "rounded-full border border-emerald-700 bg-emerald-600 px-2.5 py-0.5 text-xs font-semibold text-white hover:bg-emerald-600",
    };
  }
  if (normalized === "approved") {
    return {
      label: "Approved",
      className:
        "rounded-full border border-green-700 bg-green-600 px-2.5 py-0.5 text-xs font-semibold text-white hover:bg-green-600",
    };
  }
  if (normalized === "rejected") {
    return {
      label: "Rejected",
      className:
        "rounded-full border border-red-700 bg-red-600 px-2.5 py-0.5 text-xs font-semibold text-white hover:bg-red-600",
    };
  }
  if (normalized === "needs_revision") {
    return {
      label: "Needs Revision",
      className:
        "rounded-full border border-orange-600 bg-orange-500 px-2.5 py-0.5 text-xs font-semibold text-white hover:bg-orange-500",
    };
  }
  if (normalized === "draft") {
    return {
      label: "Draft",
      className:
        "rounded-full border border-amber-900 bg-amber-800 px-2.5 py-0.5 text-xs font-semibold text-white hover:bg-amber-800",
    };
  }
  return {
    label: "Pending",
    className:
      "rounded-full border border-yellow-600 bg-yellow-500 px-2.5 py-0.5 text-xs font-semibold text-black hover:bg-yellow-500",
  };
}

interface ResolvedBatchLinkRow {
  key: number;
  label: string;
  secondaryText: string | null;
  thumbnailUrl: string;
  statusLabel: string;
  statusClassName: string;
  href: string | null;
  linkLabel: string;
  isBackstamp: boolean;
  placement: string;
}

function resolveBatchLinkRow(
  link: SubmissionBatchLink,
  perspective: "cover" | "marking",
  returnTo?: string | null,
): ResolvedBatchLinkRow {
  if (perspective === "cover") {
    const summary = link.markingSummary;
    const isPublished =
      summary?.kind === "marking" ||
      (summary == null && link.markingId != null && link.markingSubmissionId == null);
    let label = "";
    if (summary) {
      if (summary.label.trim()) {
        label = summary.label.trim();
      } else {
        const loc = [summary.town.trim(), summary.state.trim()].filter(Boolean).join(", ");
        const parts = [loc, summary.inscriptionTxt.trim() || summary.type.trim()].filter(Boolean);
        label = parts.join(" - ");
      }
      if (!label) {
        label = summary.kind === "marking" ? `Marking #${summary.id}` : `Submission #${summary.id}`;
      }
    } else if (link.markingId != null) {
      label = `Marking #${link.markingId}`;
    } else if (link.markingSubmissionId != null) {
      label = `Submission #${link.markingSubmissionId}`;
    } else {
      label = "Associated Marking";
    }

    let href: string | null = null;
    let linkLabel = "View Marking";
    if (summary?.kind === "marking") {
      href = `/record/${summary.id}`;
      linkLabel = "View Marking";
    } else if (summary?.kind === "submission") {
      href = withReturnTo(`/submission/${summary.id}`, returnTo);
      linkLabel = "View Submission";
    } else if (link.markingId != null && link.markingSubmissionId == null) {
      href = `/record/${link.markingId}`;
      linkLabel = "View Marking";
    } else if (link.markingSubmissionId != null) {
      href = withReturnTo(`/submission/${link.markingSubmissionId}`, returnTo);
      linkLabel = "View Submission";
    }

    const status = batchLinkStatusInfo(summary?.status ?? "", isPublished);
    return {
      key: link.id,
      label,
      secondaryText: null,
      thumbnailUrl: summary?.thumbnailUrl || imageNotAvailable,
      statusLabel: status.label,
      statusClassName: status.className,
      href,
      linkLabel,
      isBackstamp: link.isBackstamp,
      placement: link.placement.trim(),
    };
  }

  const summary = link.coverSummary;
  const isPublished =
    summary?.kind === "cover" ||
    (summary == null && link.coverId != null && link.coverSubmissionId == null);
  let label = "";
  let secondaryText: string | null = null;
  if (summary) {
    if (summary.label.trim()) {
      label = summary.label.trim();
    } else {
      const typeText = summary.type ? coverTypeLabel(summary.type) || summary.type : "Cover";
      const parts = [typeText, summary.dateLabel.trim()].filter(Boolean);
      label = parts.join(" - ");
    }
    if (!label) {
      label = summary.kind === "cover" ? `Cover #${summary.id}` : `Submission #${summary.id}`;
    }
    if (summary.dateLabel.trim() && !label.includes(summary.dateLabel.trim())) {
      secondaryText = summary.dateLabel.trim();
    }
  } else if (link.coverId != null) {
    label = `Cover #${link.coverId}`;
  } else if (link.coverSubmissionId != null) {
    label = `Submission #${link.coverSubmissionId}`;
  } else {
    label = "Associated Cover";
  }

  let href: string | null = null;
  let linkLabel = "View Cover";
  if (summary?.kind === "cover") {
    href = `/covers/${summary.id}`;
    linkLabel = "View Cover";
  } else if (summary?.kind === "submission") {
    href = withReturnTo(`/submission/${summary.id}`, returnTo);
    linkLabel = "View Submission";
  } else if (link.coverId != null && link.coverSubmissionId == null) {
    href = `/covers/${link.coverId}`;
    linkLabel = "View Cover";
  } else if (link.coverSubmissionId != null) {
    href = withReturnTo(`/submission/${link.coverSubmissionId}`, returnTo);
    linkLabel = "View Submission";
  }

  const status = batchLinkStatusInfo(summary?.status ?? "", isPublished);
  return {
    key: link.id,
    label,
    secondaryText,
    thumbnailUrl: summary?.thumbnailUrl || imageNotAvailable,
    statusLabel: status.label,
    statusClassName: status.className,
    href,
    linkLabel,
    isBackstamp: link.isBackstamp,
    placement: link.placement.trim(),
  };
}

export interface BatchLinksCardProps {
  perspective: "cover" | "marking";
  links: SubmissionBatchLink[];
  batchId: number | null;
  isEditor: boolean;
  returnTo?: string | null;
}

export function BatchLinksCard({
  perspective,
  links,
  batchId,
  isEditor,
  returnTo,
}: BatchLinksCardProps) {
  const title =
    perspective === "cover"
      ? `Associated Markings (${links.length})`
      : `Associated Covers (${links.length})`;
  const rows = links.map((link) => resolveBatchLinkRow(link, perspective, returnTo));

  return (
    <Card className="shadow-archival-md" data-testid="batch-links-card">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="font-heading text-lg">{title}</CardTitle>
          {batchId != null && <BatchBadge batchId={batchId} isEditor={isEditor} />}
        </div>
      </CardHeader>
      <CardContent className="space-y-3 pt-0">
        {rows.map((row) => (
          <div
            key={row.key}
            className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-md border border-border bg-background p-3"
          >
            <div className="h-16 w-20 shrink-0 overflow-hidden rounded border border-border bg-muted flex items-center justify-center">
              <img
                src={row.thumbnailUrl}
                alt={row.label}
                className="h-full w-full object-contain"
              />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-sm font-medium text-foreground break-words">
                {row.href ? (
                  <Link to={row.href} className="hover:underline">
                    {row.label}
                  </Link>
                ) : (
                  row.label
                )}
              </p>
              {row.secondaryText && (
                <p className="text-xs text-muted-foreground">{row.secondaryText}</p>
              )}
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge className={row.statusClassName}>{row.statusLabel}</Badge>
                {row.isBackstamp && (
                  <Badge variant="outline" className="text-xs">
                    Backstamp
                  </Badge>
                )}
                {row.placement && (
                  <span className="text-xs text-muted-foreground">
                    Placement: {row.placement}
                  </span>
                )}
              </div>
            </div>
            {row.href && (
              <Button variant="outline" size="sm" asChild className="shrink-0">
                <Link to={row.href}>
                  <ExternalLink className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  {row.linkLabel}
                </Link>
              </Button>
            )}
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
