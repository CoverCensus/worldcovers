/**
 * The order of the catalog search results.
 *
 * A sort is an ordered list of (field, direction) entries. Insertion order = priority: the
 * first entry is the primary sort, the second is the tiebreaker, and so on. It travels in the
 * address as `?order=town_desc,state_asc,...`; the default order is not written there at all.
 * The "Sort by" menu (components/CatalogSortSelect) offers a fixed set of these lists; an
 * address can still carry any other list, which the menu shows as a custom order.
 */
export type SortField = "state" | "town" | "type" | "shape" | "color" | "earliest" | "latest";
export type SortDir = "asc" | "desc";
export type SortEntry = { field: SortField; dir: SortDir };

const SORT_FIELD_COLUMN: Record<SortField, string> = {
  // Not the post_office_regions path: ordering across that junction fans a
  // marking out once per region link and LIMIT/OFFSET then drops an equal
  // number of other markings off the end. The backend exposes a
  // primary_region_name annotation instead. Old bookmarked URLs carrying the
  // junction spelling are rewritten server-side. (issue #103)
  state: "primary_region_name",
  town: "post_office__name",
  type: "type",
  shape: "shape__name",
  color: "color__name",
  earliest: "earliest_seen",
  latest: "latest_seen",
};

export const DEFAULT_SORT: readonly SortEntry[] = [
  { field: "state", dir: "asc" },
  { field: "town", dir: "asc" },
  { field: "earliest", dir: "asc" },
];

/**
 * No parameter is the default order, and so is one with no term in it that can be read
 * (a mistyped or mangled address): the list is never left in record-number order by accident.
 * Only the explicit `none` (or an empty value) means no order.
 */
export function parseSortParam(raw: string | null): SortEntry[] {
  if (raw === null) return [...DEFAULT_SORT];
  if (raw === "none" || raw === "") return [];
  const entries: SortEntry[] = [];
  const seen = new Set<SortField>();
  for (const token of raw.split(",")) {
    const t = token.trim();
    if (!t) continue;
    const m = t.match(/^(state|town|type|shape|color|earliest|latest)_(asc|desc)$/);
    if (!m) continue;
    const field = m[1] as SortField;
    if (seen.has(field)) continue;
    seen.add(field);
    entries.push({ field, dir: m[2] as SortDir });
  }
  return entries.length > 0 ? entries : [...DEFAULT_SORT];
}

export function serializeSort(entries: readonly SortEntry[]): string {
  return entries.map((e) => `${e.field}_${e.dir}`).join(",");
}

export function isDefaultSort(entries: readonly SortEntry[]): boolean {
  return (
    entries.length === DEFAULT_SORT.length &&
    entries.every((e, i) => e.field === DEFAULT_SORT[i].field && e.dir === DEFAULT_SORT[i].dir)
  );
}

/**
 * Build the DRF `?ordering=` value from the entries. Appends sensible
 * tiebreakers (region, post office name) and finally `id` for determinism,
 * skipping any that the user already explicitly picked.
 */
export function orderingParamForSort(entries: readonly SortEntry[]): string {
  if (entries.length === 0) return "id";
  if (isDefaultSort(entries)) {
    return [
      "primary_region_name",
      "is_manuscript",
      "post_office__name",
      "earliest_seen",
      "id",
    ].join(",");
  }
  const cols: string[] = [];
  for (const e of entries) {
    const col = SORT_FIELD_COLUMN[e.field];
    cols.push((e.dir === "desc" ? "-" : "") + col);
  }
  cols.push("id");
  return cols.join(",");
}

/**
 * The chosen field leads and the default order's other fields break ties, in their usual
 * order. This is the list one click on the old label arrows produced from the default order,
 * so every menu choice is an order the page already sent. State A to Z is the default itself.
 */
function sortLedBy(field: SortField, dir: SortDir): SortEntry[] {
  return [{ field, dir }, ...DEFAULT_SORT.filter((entry) => entry.field !== field)];
}

/** The menu's choices after "Default order", in the order they are listed. */
const MENU_SORTS: ReadonlyArray<SortEntry> = [
  { field: "state", dir: "desc" },
  { field: "town", dir: "asc" },
  { field: "town", dir: "desc" },
  { field: "earliest", dir: "asc" },
  { field: "earliest", dir: "desc" },
  { field: "latest", dir: "asc" },
  { field: "latest", dir: "desc" },
  { field: "type", dir: "asc" },
  { field: "type", dir: "desc" },
  { field: "shape", dir: "asc" },
  { field: "shape", dir: "desc" },
  { field: "color", dir: "asc" },
  { field: "color", dir: "desc" },
];

/** Named as the result cards name them ("Earliest Seen", "Latest Seen"). */
const SORT_FIELD_NAME: Record<Exclude<SortField, "state">, string> = {
  town: "Town",
  type: "Type",
  shape: "Shape",
  color: "Color",
  earliest: "Earliest seen",
  latest: "Latest seen",
};

function sortEntryLabel(entry: SortEntry, regionLabel: string): string {
  if (entry.field === "earliest" || entry.field === "latest") {
    return `${SORT_FIELD_NAME[entry.field]}, ${entry.dir === "asc" ? "oldest first" : "newest first"}`;
  }
  const name = entry.field === "state" ? regionLabel : SORT_FIELD_NAME[entry.field];
  return `${name} ${entry.dir === "asc" ? "A to Z" : "Z to A"}`;
}

export interface CatalogSortChoice {
  /** The serialized sort: the option's value, and what `?order=` carries when it is not the default. */
  key: string;
  label: string;
  sort: SortEntry[];
}

/** Every order the "Sort by" menu offers. `regionLabel` is the site's word for a state. */
export function catalogSortChoices(regionLabel: string): CatalogSortChoice[] {
  const defaultChoice: CatalogSortChoice = {
    key: serializeSort(DEFAULT_SORT),
    label: `Default order (${regionLabel}, Town, earliest year)`,
    sort: [...DEFAULT_SORT],
  };
  const others = MENU_SORTS.map((lead) => {
    const sort = sortLedBy(lead.field, lead.dir);
    return { key: serializeSort(sort), label: sortEntryLabel(lead, regionLabel), sort };
  });
  return [defaultChoice, ...others];
}

/**
 * The label for an order the menu does not offer (an older bookmark, a hand-written address).
 * It says what the order is, so the menu never names an order the list is not in.
 */
export function customSortLabel(entries: readonly SortEntry[], regionLabel: string): string {
  // No entries is `?order=none`, which the server answers in record-number order.
  if (entries.length === 0) return "Custom order (record number)";
  return `Custom order (${entries.map((entry) => sortEntryLabel(entry, regionLabel)).join("; then ")})`;
}
