/**
 * Shared API error extraction, pagination, and safe-URL helpers.
 */
import apiClient from "@/lib/api";

interface PaginatedResponse<T> {
  count?: number;
  next?: string | null;
  previous?: string | null;
  results?: T[];
}

/**
 * Extract a user-facing error message from either an Axios error or an Error
 * already normalized by the apiClient response interceptor.
 */
export function getApiErrorMessage(err: unknown, fallback: string): string {
  const data = (err as { response?: { data?: unknown } })?.response?.data;
  if (typeof data === "string" && data.trim()) {
    return data.trim();
  }
  if (data && typeof data === "object") {
    const payload = data as Record<string, unknown>;
    const detail = payload.detail;
    if (typeof detail === "string" && detail.trim()) {
      return detail.trim();
    }
    if (Array.isArray(detail) && detail.length > 0) {
      return detail.map(String).join(" ");
    }
    if (detail && typeof detail === "object") {
      return JSON.stringify(detail);
    }
    for (const value of Object.values(payload)) {
      if (typeof value === "string" && value.trim()) return value.trim();
      if (Array.isArray(value) && value.length > 0 && typeof value[0] === "string") {
        return value[0];
      }
    }
  }
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  return fallback;
}

export interface FetchAllPagesOptions {
  params?: Record<string, string | number>;
  pageSize?: number;
  maxPages?: number;
  signal?: AbortSignal;
  label?: string;
}

/**
 * Follow DRF pagination links until exhausted using page_size=100 by default.
 * Sends query parameters on the first page only because DRF `next` links
 * already include the query string.
 */
export async function fetchAllPages<T>(
  path: string,
  options?: FetchAllPagesOptions,
): Promise<T[]> {
  const pageSize = options?.pageSize ?? 100;
  const maxPages = options?.maxPages ?? 50;
  const label = options?.label ?? path;
  const all: T[] = [];

  let nextUrl: string | null = path;
  let queryParams: Record<string, string | number> | undefined = {
    ...(options?.params ?? {}),
    page_size: String(pageSize),
  };
  let pages = 0;

  while (nextUrl && pages < maxPages) {
    const config: {
      params?: Record<string, string | number>;
      signal?: AbortSignal;
    } = {};
    if (queryParams) config.params = queryParams;
    if (options?.signal) config.signal = options.signal;

    const res = await apiClient.get<PaginatedResponse<T> | T[]>(
      nextUrl,
      Object.keys(config).length > 0 ? config : undefined,
    );
    const data = res.data;
    if (Array.isArray(data)) {
      all.push(...data);
      return all;
    }
    if (!data || !Array.isArray(data.results)) {
      throw new Error(`${label}: invalid response (missing results array)`);
    }
    all.push(...data.results);
    const next = data.next;
    nextUrl = typeof next === "string" && next.trim() !== "" ? next : null;
    queryParams = undefined;
    pages += 1;
  }

  if (nextUrl) {
    throw new Error(`${label}: too many pages to load.`);
  }
  return all;
}

/** True only for explicit http:// or https:// URLs safe to place in <a href>. */
export function isSafeHttpUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return /^https?:\/\//i.test(raw.trim());
}
