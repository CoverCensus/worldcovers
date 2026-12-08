const EMPTY = "-";

export function CoverRecordDetailFields({
  type,
  date,
  institutionallyOwned,
  backstamp,
  catalogCode,
  showCatalogCode = false,
  submittedBy,
  description,
}: {
  type: string;
  date: string;
  institutionallyOwned: string;
  backstamp: string;
  /** Editor-only catalog reference code. */
  catalogCode?: string | null;
  showCatalogCode?: boolean;
  /** Submitter display name; shown only when the submitter opted in. */
  submittedBy?: string | null;
  /** Free-text cover description / notes; shown only when present. */
  description?: string | null;
}) {
  // PoC: a fact with nothing recorded is left out rather than shown as a dash.
  const rows = [
    { label: "Type", value: type },
    { label: "Date", value: date },
    { label: "Institutionally Owned", value: institutionallyOwned },
    { label: "Backstamp", value: backstamp },
  ].filter((row) => row.value && row.value.trim() !== "" && row.value.trim() !== EMPTY);
  if (showCatalogCode && catalogCode?.trim()) {
    rows.push({ label: "Catalog Cover code", value: catalogCode.trim() });
  }
  if (submittedBy) {
    rows.push({ label: "Submitted by", value: submittedBy });
  }
  if (description && description.trim()) {
    rows.push({ label: "Description", value: description });
  }
  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">No details recorded for this cover yet.</p>;
  }
  // PoC: the same label-beside-value list as the marking page (MarkingFieldsDisplay).
  return (
    <dl className="@container text-sm">
      {rows.map((row, idx) => (
        <div
          key={row.label}
          className={`grid grid-cols-1 gap-x-6 gap-y-0.5 py-2.5 @[24rem]:grid-cols-[10.5rem_minmax(0,1fr)] ${idx === rows.length - 1 ? "" : "border-b border-border"}`}
        >
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="min-w-0 break-words whitespace-pre-line text-base font-medium text-foreground">
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
