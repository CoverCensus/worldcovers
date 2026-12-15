/**
 * Shapes (v2 Shape entity): GET /shapes/.
 * Shape is a shared vocabulary used by Townmark, Ratemark, and Auxmark.
 */
import { fetchAllPages } from "@/lib/apiHelpers";

/** One item from GET /shapes/ (DRF snake_case) */
export interface ShapeApiResultItem {
  id: number;
  name: string;
  code?: string | null;
  notes?: string | null;
}

/** Paginated response from GET /shapes/ */
export interface ShapeApiResponse {
  count: number;
  next: string | null;
  previous: string | null;
  results: ShapeApiResultItem[];
}

/** Normalized option for dropdowns / filters */
export interface ShapeOption {
  id: number;
  name: string;
  description: string;
}

function mapApiResultToOption(item: ShapeApiResultItem): ShapeOption {
  return {
    id: item.id,
    name: item.name ?? "",
    description: (item.notes ?? "").trim(),
  };
}

/**
 * Fetches all pages of v2 shapes.
 */
export async function getShapes(): Promise<ShapeOption[]> {
  const rows = await fetchAllPages<ShapeApiResultItem>("/shapes/", {
    label: "Shapes API",
  });
  return rows.map(mapApiResultToOption).filter((x) => x.id > 0 && x.name.trim() !== "");
}
