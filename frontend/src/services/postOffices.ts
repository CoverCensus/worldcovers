import apiClient from "@/lib/api";

/** One item from the external /api/post-offices/ response */
export interface PostOfficeApiResultItem {
  post_office_id: number;
  reference_code: string;
  current_name: string;
  current_type: string;
  latitude: number | null;
  longitude: number | null;
  /** State/region name (for town dropdown filtering) */
  state_name?: string | null;
}

/** Paginated response from GET /post-offices/ */
export interface PostOfficesApiResponse {
  count: number;
  next: string | null;
  previous: string | null;
  results: PostOfficeApiResultItem[];
}

/** Normalized option for dropdowns/filters */
export interface PostOfficeOption {
  id: number;
  referenceCode: string;
  name: string;
  type: string;
  latitude: number | null;
  longitude: number | null;
  town?: string;
  state?: string;
}

function mapApiResultToOption(item: PostOfficeApiResultItem): PostOfficeOption {
  return {
    id: item.post_office_id,
    referenceCode: item.reference_code,
    name: item.current_name ?? "",
    type: item.current_type ?? "",
    latitude: item.latitude,
    longitude: item.longitude,
    town: (item.current_name ?? "").trim() || undefined,
    state: (item.state_name ?? "").trim() || undefined,
  };
}

/** One item from GET /post-offices/town-options/ */
export interface TownOptionItem {
  town: string;
  state: string;
}

interface PostOfficesV2Item {
  id?: number;
  name?: string;
  region_name?: string;
  regionName?: string;
}

interface PaginatedResponse<T> {
  count?: number;
  next?: string | null;
  previous?: string | null;
  results?: T[];
}

function dedupeTownState(options: PostOfficeOption[]): PostOfficeOption[] {
  const seen = new Set<string>();
  const out: PostOfficeOption[] = [];
  for (const option of options) {
    const town = (option.town ?? "").trim();
    const state = (option.state ?? "").trim();
    if (!town) continue;
    const key = `${town.toLowerCase()}|${state.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...option,
      town,
      state,
      name: `${town}${state ? `, ${state}` : ""}`,
    });
  }
  return out;
}

function mapTownOptionsPayload(data: unknown): PostOfficeOption[] {
  if (!Array.isArray(data)) return [];
  return dedupeTownState(
    data
      .map((item, i) => {
        const row = item as Partial<TownOptionItem>;
        const town = (row.town ?? "").trim();
        const state = (row.state ?? "").trim();
        if (!town) return null;
        return {
          id: i,
          referenceCode: "",
          name: `${town}${state ? `, ${state}` : ""}`,
          type: "",
          latitude: null,
          longitude: null,
          town,
          state,
        } as PostOfficeOption;
      })
      .filter((item): item is PostOfficeOption => Boolean(item))
  );
}

function mapPaginatedPostOfficesPayload(data: unknown): PostOfficeOption[] {
  const payload = data as PaginatedResponse<PostOfficesV2Item>;
  const results = Array.isArray(payload?.results) ? payload.results : [];
  return dedupeTownState(
    results
      .map((item, i) => {
        const town = (item?.name ?? "").trim();
        const state = (item?.region_name ?? item?.regionName ?? "").trim();
        if (!town) return null;
        return {
          id: typeof item?.id === "number" ? item.id : i,
          referenceCode: "",
          name: `${town}${state ? `, ${state}` : ""}`,
          type: "",
          latitude: null,
          longitude: null,
          town,
          state,
        } as PostOfficeOption;
      })
      .filter((item): item is PostOfficeOption => Boolean(item))
  );
}

/** What a filter shows for one post office: its name and its state or region. */
export interface PostOfficeLabel {
  name: string;
  region: string;
}

/** Query key for one office's label, shared so the post office page can seed it. */
export const postOfficeLabelKey = (id: number) => ["post-office-label", id] as const;

const POST_OFFICE_ID_PATTERN = /^[1-9]\d{0,9}$/;

/** A post office id from the address bar: a positive whole number, or null for anything else. */
export function parsePostOfficeId(raw: string | null): number | null {
  return raw != null && POST_OFFICE_ID_PATTERN.test(raw) ? Number(raw) : null;
}

/** The fields of a /post-offices/{id}/ record that make up its label, in either key spelling. */
export interface PostOfficeLabelSource {
  name?: string | null;
  region_name?: string | null;
  regionName?: string | null;
  region_abbrev?: string | null;
  regionAbbrev?: string | null;
}

/** The one place a post office record becomes a label: the full state name, else its abbreviation. */
export function postOfficeLabelFrom(raw: PostOfficeLabelSource): PostOfficeLabel {
  return {
    name: (raw.name ?? "").trim(),
    region: (raw.region_name ?? raw.regionName ?? "").trim() || (raw.region_abbrev ?? raw.regionAbbrev ?? "").trim(),
  };
}

const HTTP_NOT_FOUND = 404;

/** The HTTP status of a failed request: the shared client rejects with a plain Error carrying `status`. */
function failedStatus(err: unknown): number | undefined {
  const failure = err as { status?: number; response?: { status?: number } } | null;
  return failure?.status ?? failure?.response?.status;
}

/** GET /post-offices/{id}/ reduced to a label. Null when no such office exists. */
export async function getPostOfficeLabel(id: number): Promise<PostOfficeLabel | null> {
  try {
    const res = await apiClient.get<PostOfficeLabelSource>(`/post-offices/${id}/`);
    return postOfficeLabelFrom(res.data ?? {});
  } catch (err) {
    if (failedStatus(err) === HTTP_NOT_FOUND) return null;
    throw err;
  }
}

/** Returns the exact Post Office count without loading catalog rows. */
export async function getPostOfficeCount(): Promise<number> {
  const res = await apiClient.get<{ count: number }>("/post-offices/count/");
  return typeof res.data.count === "number" ? res.data.count : 0;
}

/** Fetches post office town options from GET /post-offices/town-options/. */
export async function getPostOffices(): Promise<PostOfficeOption[]> {
  try {
    const res = await apiClient.get<TownOptionItem[]>("/post-offices/town-options/");
    const fromTownOptions = mapTownOptionsPayload(res.data);
    if (fromTownOptions.length > 0) {
      return fromTownOptions;
    }
  } catch {
    // Fallback below keeps forms functional when town-options endpoint is unavailable.
  }

  const fallbackRes = await apiClient.get<PaginatedResponse<PostOfficesV2Item>>("/post-offices/", {
    params: { page_size: "5000" },
  });
  const fromPostOffices = mapPaginatedPostOfficesPayload(fallbackRes.data);
  if (fromPostOffices.length > 0) {
    return fromPostOffices;
  }

  throw new Error("Could not load town/city options.");
}
