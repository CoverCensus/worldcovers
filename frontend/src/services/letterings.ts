/**
 * Letterings (v2 Lettering entity): GET /letterings/.
 */
import { fetchAllPages } from "@/lib/apiHelpers";

/** One item from GET /letterings/ */
export interface LetteringApiResultItem {
  id?: number;
  lettering_id?: number;
  letteringId?: number;
  createdDate?: string;
  modifiedDate?: string;
  name?: string;
  code?: string | null;
  notes?: string | null;
  // Legacy (pre-v2) fields; kept as or-coalesce inputs until backend drops them.
  letteringStyleId?: number;
  letteringStyleName?: string;
  letteringDescription?: string;
}

/** Paginated response from GET /letterings/ */
export interface LetteringApiResponse {
  count: number;
  next: string | null;
  previous: string | null;
  results: LetteringApiResultItem[];
}

/** Normalized option for dropdowns / filters */
export interface LetteringOption {
  id: number;
  name: string;
  description: string;
}

function mapApiResultToOption(item: LetteringApiResultItem): LetteringOption {
  return {
    id: item.lettering_id ?? item.letteringId ?? item.id ?? item.letteringStyleId ?? 0,
    name: item.name ?? item.letteringStyleName ?? "",
    description: item.notes ?? item.letteringDescription ?? "",
  };
}

/**
 * Fetches letterings from GET /letterings/.
 */
export async function getLetterings(): Promise<LetteringOption[]> {
  const rows = await fetchAllPages<LetteringApiResultItem>("/letterings/", {
    label: "Letterings API",
  });
  return rows.map(mapApiResultToOption).filter((x) => x.id > 0 && x.name.trim() !== "");
}
