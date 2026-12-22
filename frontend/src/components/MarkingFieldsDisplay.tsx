import { Link } from "react-router-dom";
import type { MarkingFieldRow } from "@/lib/markingFields";
import { hasDisplayValue } from "@/lib/markingFields";
import { Badge } from "@/components/ui/badge";
import { ColorText } from "@/components/ColorText";

const EMPTY = "-";

interface Props {
  rows: MarkingFieldRow[];
  // "record"       -- hide blanks per row.alwaysShow + hasDisplayValue
  //                  (RecordDetail behavior)
  // "submission" -- show every row; blanks render as "-" so a submission
  //                  review always has the same row count and order as a
  //                  RecordDetail page
  mode: "record" | "submission";
}

export function MarkingFieldsDisplay({ rows, mode }: Props) {
  const visible =
    mode === "record"
      ? rows.filter((r) => r.alwaysShow || hasDisplayValue(r.value))
      : rows;
  return (
    <dl className="@container text-sm">
      {visible.map((row, idx) => (
        <div
          key={row.label}
          // PoC second pass: the value sits beside its label (it was pushed to the far edge),
          // and stacks under it when the list itself is narrow (a phone, or a tablet column).
          className={`grid grid-cols-1 gap-x-6 gap-y-0.5 py-2.5 @[24rem]:grid-cols-[10.5rem_minmax(0,1fr)] ${idx === visible.length - 1 ? "" : "border-b border-border"}`}
        >
          <dt className="text-muted-foreground">{row.label}</dt>
          {row.tags && row.tags.length > 0 ? (
            <dd className="flex flex-wrap gap-1.5">
              {row.tags.map((tag, tagIdx) =>
                tag.to ? (
                  <Link key={`${tag.label}-${tagIdx}`} to={tag.to}>
                    <Badge
                      variant="secondary"
                      className="cursor-pointer hover:bg-secondary/80"
                    >
                      {tag.label}
                    </Badge>
                  </Link>
                ) : (
                  <Badge key={`${tag.label}-${tagIdx}`} variant="secondary">
                    {tag.label}
                  </Badge>
                ),
              )}
            </dd>
          ) : row.to && hasDisplayValue(row.value) ? (
            <dd className="text-base font-medium">
              <Link
                to={row.to}
                className="text-primary underline underline-offset-4 hover:decoration-2"
              >
                {row.value}
              </Link>
            </dd>
          ) : (
            <dd className="min-w-0 break-words whitespace-pre-line text-base font-medium text-foreground">
              {row.label === "Color" ? (
                <ColorText name={row.value.trim() || EMPTY} hex={row.colorHex} />
              ) : row.value && row.value.trim() !== "" ? row.value : EMPTY}
            </dd>
          )}
        </div>
      ))}
    </dl>
  );
}
