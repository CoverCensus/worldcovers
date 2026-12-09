import axios, { AxiosError, AxiosHeaders } from 'axios';
import { referenceSentence, requestMessage } from "@/lib/requestMessage";
import { UNCERTAIN_WRITE_CODE, UNCERTAIN_WRITE_MESSAGE } from "@/lib/uncertainWrite";

// API base URL from environment variable (prefer VITE_API_URL so login and data share one base).
// Use same-origin fallback to avoid mixed-content issues on HTTPS pages.
const API_BASE_URL = String(
  import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL || "/api/v2"
).replace(/\/+$/, "") || "/api/v2";

/** Reads give up after this long; a read is safe to ask for again. */
export const READ_TIMEOUT_MS = 10000;
/**
 * Writes wait longer. A write that the client abandons may still finish on the
 * server, and sending it again then makes a second copy, so the client should
 * not be the first to give up. On the deployed sites the server side gives up
 * first: gunicorn runs with its default 30 s worker limit (the service file
 * sets no --timeout) and nginx then answers 502; nginx's own proxy read limit
 * defaults to 60 s, the same as this timer, and answers 504. Neither answer
 * says what happened to the write (a killed request may be partly or wholly
 * saved; the backend does not wrap requests in a transaction), so the response
 * handler below treats 502, 504 and this timer running out as one case.
 * Uploads pass their own, longer value.
 */
export const WRITE_TIMEOUT_MS = 60000;
const WRITE_METHODS = new Set(["post", "put", "patch", "delete"]);
const isWrite = (method: string | undefined) => WRITE_METHODS.has((method ?? "get").toLowerCase());

// Create axios instance with default configuration.
//
// xsrfCookieName / xsrfHeaderName are aligned with Django's
// CsrfViewMiddleware defaults (cookie 'csrftoken' -> header 'X-CSRFToken')
// so that any unsafe (POST/PUT/PATCH/DELETE) request from this client
// automatically includes the CSRF token. Without this, write endpoints
// guarded by SessionAuthentication would 403 even though the user is
// logged in.
//
// `withXSRFToken: true` is REQUIRED on axios 1.x for cross-origin
// requests. The previous behavior -- "attach the xsrf header whenever
// withCredentials is true" -- was changed in axios 1.x; now the xsrf
// header only auto-attaches for same-origin requests unless
// withXSRFToken is explicitly set. In dev the SPA usually goes through
// the Vite proxy (same-origin) so this wouldn't matter, but in any
// deployment where VITE_API_BASE_URL points at a different host (e.g.
// http://localhost:8000/api/v2 from a Vite server on :5173/:8080)
// axios would otherwise silently drop X-CSRFToken and Django would
// reject the write. See axios v1 release notes / issue #6209.
const apiClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  withXSRFToken: true,
  xsrfCookieName: 'csrftoken',
  xsrfHeaderName: 'X-CSRFToken',
  // Do NOT set a default `Content-Type: application/json` here. Axios's
  // default transformRequest checks that header: if it sees `application/json`
  // while `data` is a FormData, it **replaces** the body with
  // `JSON.stringify(formDataToJSON(data))`, which breaks multipart uploads
  // (Django then has no file; serializer reports missing storage_filename,
  // mime_type, etc.). JSON requests still get `application/json` from the
  // built-in transformRequest when posting plain objects.
  timeout: READ_TIMEOUT_MS,
});

/**
 * Same as axios `resolveConfig`: in the browser, FormData must leave
 * Content-Type unset so the runtime adds `multipart/form-data; boundary=...`.
 */
apiClient.interceptors.request.use((config) => {
  // A caller that set its own timeout (picture uploads do) keeps it.
  if (isWrite(config.method) && config.timeout === READ_TIMEOUT_MS) {
    config.timeout = WRITE_TIMEOUT_MS;
  }
  if (typeof FormData !== "undefined" && config.data instanceof FormData) {
    const headers = AxiosHeaders.from(config.headers);
    headers.setContentType(undefined);
    config.headers = headers;
  }
  return config;
});

/** A body that opens with a tag is an error page (Django's or the proxy's), not a sentence. */
const MARKUP_START = /^<[!?a-z]/i;

/**
 * The sentence the server wrote for a failed request, or null when it wrote
 * none (an empty body, an error page). Server sentences are shown as they
 * are; their wording is the backend's.
 */
function extractErrorMessage(data: unknown): string | null {
  if (!data) return null;
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (MARKUP_START.test(trimmed)) return null;
    return trimmed.length > 500 ? `${trimmed.slice(0, 500)}...` : trimmed;
  }
  if (Array.isArray(data)) {
    const first = data.find((v) => typeof v === 'string');
    return typeof first === 'string' ? first : null;
  }
  if (typeof data !== 'object') return null;

  const payload = data as Record<string, unknown>;
  if (Array.isArray(payload.errors)) {
    const messages = payload.errors.map(error =>
      error && typeof error === "object" && "message" in error && typeof error.message === "string" ? error.message : ""
    ).filter(Boolean);
    if (messages.length) return messages.join(" ");
  }
  const direct =
    (typeof payload.detail === 'string' && payload.detail) ||
    (typeof payload.message === 'string' && payload.message) ||
    (typeof payload.error === 'string' && payload.error) ||
    (typeof payload.non_field_errors === 'string' && payload.non_field_errors);
  if (direct) return direct;

  if (Array.isArray(payload.non_field_errors)) {
    const first = payload.non_field_errors.find((v) => typeof v === 'string');
    if (typeof first === 'string') return first;
  }

  for (const value of Object.values(payload)) {
    if (typeof value === 'string' && value.trim()) return value;
    if (Array.isArray(value)) {
      const first = value.find((v) => typeof v === 'string' && v.trim());
      if (typeof first === 'string') return first;
    }
  }

  return null;
}

/** Keys of an error answer that are about the request as a whole, not about one field. */
const WHOLE_REQUEST_KEYS = new Set(["detail", "message", "error", "errors", "non_field_errors", "code"]);
const FIELD_MESSAGE_MAX = 300;

/**
 * The server's per-field messages, when its answer names fields
 * (`{"state": ["This field is required."]}`), as field -> first message.
 * Kept on the rejected Error so a form can show each one beside its field and
 * in its error summary (Trello T136) instead of only the first as one sentence.
 */
function extractFieldErrors(data: unknown): Record<string, string> | undefined {
  if (!data || typeof data !== "object" || Array.isArray(data)) return undefined;
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (WHOLE_REQUEST_KEYS.has(key)) continue;
    const first = Array.isArray(value) ? value.find((v) => typeof v === "string" && v.trim()) : value;
    if (typeof first === "string" && first.trim()) fields[key] = first.trim().slice(0, FIELD_MESSAGE_MAX);
  }
  return Object.keys(fields).length > 0 ? fields : undefined;
}

/**
 * The Error every failed request is rejected with. Its message is the
 * server's own sentence when the answer has one, and otherwise a plain
 * sentence chosen from the status and axios's `code` (lib/requestMessage.ts),
 * never axios's own message text (Trello T139).
 */
export function accountError(
  data: unknown,
  status?: number,
  requestId?: string,
  code?: string,
): Error & { status?: number; fieldErrors?: Record<string, string> } {
  const message = extractErrorMessage(data) || requestMessage({ code, status });
  return Object.assign(new Error(message + referenceSentence(requestId)), { status, fieldErrors: extractFieldErrors(data) });
}

// Response interceptor for error handling
apiClient.interceptors.response.use(
  (response) => response,
  (error: AxiosError) => {
    const status = error.response?.status;
    // axios reports its own timeout with no response, as ETIMEDOUT or (the
    // default) ECONNABORTED with a "timeout ..." message; a browser abort
    // shares ECONNABORTED but says "Request aborted".
    const timedOut =
      !error.response &&
      (error.code === "ETIMEDOUT" || (error.code === "ECONNABORTED" && /timeout/i.test(error.message)));
    // 502 and 504 come from the proxy when the worker was killed or too slow.
    const noAnswer = timedOut || status === 502 || status === 504;
    if (noAnswer && isWrite(error.config?.method)) {
      // The change may have gone through: callers must not word this as "try again".
      return Promise.reject(
        Object.assign(new Error(UNCERTAIN_WRITE_MESSAGE), { code: UNCERTAIN_WRITE_CODE, status }),
      );
    }
    const normalizedError = accountError(error.response?.data, status, error.response?.headers["x-request-id"], error.code);
    // Callers across services/ and pages/ read `err.response?.data?.detail` and
    // `err.response?.status`, as on a raw axios error. This rejection is a plain
    // Error, so those reads never matched and each fell back to a guessed
    // message (interaction audit F11). Carrying the answer under `response`
    // brings them back to life in one place.
    if (error.response) {
      Object.assign(normalizedError, { response: { status, data: error.response.data } });
    }
    const path = error.config?.url || "";
    if ((status === 401 || status === 403) && !path.includes("/auth/") && path !== "/me/") {
      window.dispatchEvent(new Event("auth-check-required"));
    }
    return Promise.reject(normalizedError);
  }
);

// Filter options types
export interface ColorOption {
  value: string;
  label: string;
}

export interface FilterOptions {
  colors: ColorOption[];
  states?: { value: string; label: string }[];
  types?: { value: string; label: string }[];
  valuations?: { value: string; label: string }[];
}

/**
 * Returns the current Django csrftoken cookie value, or null if unset.
 * Browsers strip the cookie from client-side reads when it is set with
 * HttpOnly, but Django's default csrftoken cookie is readable so this is
 * the SPA-friendly way to introspect it.
 */
export function getCsrfTokenFromCookie(): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(/(^|;\s*)csrftoken=([^;]+)/);
  return match ? decodeURIComponent(match[2]) : null;
}

/**
 * Best-effort: trigger Django to set the csrftoken cookie if it is missing.
 * GET /me/ goes through CsrfViewMiddleware which sets the cookie on its
 * response. Used by callers that are about to issue unsafe writes from a
 * page that hasn't talked to the server yet.
 */
export async function ensureCsrfToken(): Promise<string | null> {
  const existing = getCsrfTokenFromCookie();
  if (existing) return existing;
  try {
    await apiClient.get('/me/');
  } catch {
    // /me/ may 401 for anonymous users -- that's fine, the response still
    // sets the csrftoken cookie. Swallow other errors so we don't block
    // the caller's primary request flow.
  }
  return getCsrfTokenFromCookie();
}

// API functions
export const fetchColorOptions = async (): Promise<ColorOption[]> => {
  const response = await apiClient.get<ColorOption[]>('/filters/colors');
  return response.data;
};

export const fetchFilterOptions = async (): Promise<FilterOptions> => {
  const response = await apiClient.get<FilterOptions>('/filters');
  return response.data;
};

export default apiClient;
