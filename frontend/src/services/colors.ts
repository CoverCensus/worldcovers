/**
 * Colors (v2 Color entity): GET /colors/.
 */
import { fetchAllPages } from "@/lib/apiHelpers";

/** One item from the /colors/ response */
export interface ColorsApiResultItem {
  id: number;
  name: string;
  value?: string | null;
  created_date?: string;
  modified_date?: string;
}

/** Paginated response from GET /colors/ */
export interface ColorsApiResponse {
  count: number;
  next: string | null;
  previous: string | null;
  results: ColorsApiResultItem[];
}

/** Normalized color used in the app (dropdowns, filters) */
export interface ColorOption {
  id: number;
  name: string;
  value: string;
}

function mapApiResultToOption(item: ColorsApiResultItem): ColorOption {
  return {
    id: item.id ?? 0,
    name: item.name ?? "",
    value: item.value ?? "",
  };
}

/**
 * Fetches all pages of v2 colors.
 */
export async function getColors(): Promise<ColorOption[]> {
  const rows = await fetchAllPages<ColorsApiResultItem>("/colors/", {
    label: "Colors API",
  });
  return rows
    .map(mapApiResultToOption)
    .filter((x) => x.id > 0 && x.name.trim() !== "")
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}
