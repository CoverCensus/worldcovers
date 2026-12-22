import { Label } from "@/components/ui/label";
import {
  catalogSortChoices,
  customSortLabel,
  serializeSort,
  type SortEntry,
} from "@/lib/catalogSort";

const CATALOG_SORT_ID = "catalog-sort";

interface CatalogSortSelectProps {
  /** The order the list is in now, wherever it came from (the menu or the address). */
  sort: SortEntry[];
  onChange: (sort: SortEntry[]) => void;
  /** The site's word for a state, as the filter beside it is labelled. */
  regionLabel: string;
}

/**
 * The catalog's "Sort by" menu (Trello T143). A native select, so it is labelled, works from
 * the keyboard and on a phone, and always shows the current order. It replaced arrows on the
 * filter labels that only appeared on hover.
 *
 * An order the menu does not offer (an older bookmark) gets one extra option that describes
 * it, so the menu never names an order the list is not in and never rewrites the address.
 */
export function CatalogSortSelect({ sort, onChange, regionLabel }: CatalogSortSelectProps) {
  const choices = catalogSortChoices(regionLabel);
  const currentKey = serializeSort(sort);
  const isListed = choices.some((choice) => choice.key === currentKey);

  return (
    <div className="flex min-w-0 max-w-full items-center gap-2">
      <Label htmlFor={CATALOG_SORT_ID} className="shrink-0 font-normal text-muted-foreground">
        Sort by
      </Label>
      <select
        id={CATALOG_SORT_ID}
        value={currentKey}
        onChange={(event) => {
          const chosen = choices.find((choice) => choice.key === event.target.value);
          if (chosen) onChange(chosen.sort);
        }}
        // max-w-full: at 320 px the menu narrows with the page instead of pushing it sideways.
        className="h-9 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
      >
        {choices.map((choice) => (
          <option key={choice.key} value={choice.key}>
            {choice.label}
          </option>
        ))}
        {!isListed && <option value={currentKey}>{customSortLabel(sort, regionLabel)}</option>}
      </select>
    </div>
  );
}
