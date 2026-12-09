/**
 * The page a person was heading for when the site asked them to sign in,
 * remembered so that it survives creating an account (Trello T142).
 *
 * Inside one tab the router carries the destination (`state.from`, read by
 * getRedirectPath). An emailed link breaks that chain: it opens in a new tab,
 * with no router state. So when the sign-in page sends a person to their
 * email (a new account, a sign-in held back until the email is confirmed, a
 * password reset) it writes the destination here. Nothing else writes it, and
 * it is never taken from the address.
 *
 * It is used only by a sign-in that was reached from a page an emailed link
 * opens: those pages hand the sign-in page AFTER_EMAIL_STATE, and
 * takeSignInDestination looks for it. A sign-in from a typed address, a
 * bookmark or any other page never uses the remembered page.
 *
 * localStorage, not sessionStorage, because sessionStorage is per tab and the
 * emailed link opens another one. localStorage never expires, so the record
 * carries the time it was stored and is ignored after RETURN_PATH_MAX_AGE_MS.
 *
 * The stored value is not trusted. Anything running on this origin can write
 * localStorage, so the path goes through the same-origin check
 * (sanitizeRedirectPath) when it is stored and again every time it is read. A
 * record that fails, is malformed or is too old is removed and the person goes
 * to the home page.
 *
 * The destination grants nothing. It only chooses where the router goes after
 * a real sign-in; the page is still behind RequireAuth and the server.
 *
 * Shared computers. Nothing about the person is stored, so the record cannot
 * say whose it is. What keeps one person's page from the next person:
 * - every completed sign-in removes it, whether or not that sign-in used it;
 * - only a sign-in reached from an emailed-link page uses it (above);
 * - lib/auth.ts removes it on sign-out and when a different person replaces
 *   one who was signed in;
 * - it is ignored after 24 hours.
 * Not covered: a second person who opens their own emailed link in this
 * browser within 24 hours of the first person's unfinished sign-up, without
 * having started one here themselves. They land on the first person's page,
 * which they may open anyway, once.
 */
import { getRedirectPath, sanitizeRedirectPath } from "./authRedirect";

export const RETURN_PATH_STORAGE_KEY = "worldcovers_return_path";
export const RETURN_PATH_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** What is kept under RETURN_PATH_STORAGE_KEY, as JSON. */
interface StoredReturnPath {
  path: string;
  /** Date.now() when it was stored. */
  storedAt: number;
}

/** The home page: where sign-in goes when there is nowhere better. */
const HOME_PATH = "/";

/**
 * The router state a page opened from an emailed link (VerifyEmail,
 * ResetPassword) hands to the sign-in page. It says only that the person came
 * by way of their email; it names no page and no person.
 */
export const AFTER_EMAIL_STATE = { afterEmail: true } as const;

function arrivedFromEmailedLink(routerState: unknown): boolean {
  return (routerState as { afterEmail?: unknown } | null | undefined)?.afterEmail === true;
}

/** Forgets the remembered destination. Safe to call when there is none. */
export function clearReturnPath(): void {
  try {
    localStorage.removeItem(RETURN_PATH_STORAGE_KEY);
  } catch {
    // Storage is a convenience; with none there is nothing to forget.
  }
}

/**
 * Remembers `path` as the place to go after the next sign-in. A value that
 * fails the same-origin check is not stored, and it replaces nothing: the
 * earlier destination goes too, because the latest request was not usable.
 */
export function rememberReturnPath(path: unknown): void {
  const safePath = sanitizeRedirectPath(path);
  if (safePath === null) {
    clearReturnPath();
    return;
  }
  const record: StoredReturnPath = { path: safePath, storedAt: Date.now() };
  try {
    localStorage.setItem(RETURN_PATH_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Without storage the person lands on the home page, as before.
  }
}

/** The usable path in a raw stored value, or null. Checks shape, age and the path itself. */
function usablePath(raw: string, now: number): string | null {
  let record: unknown;
  try {
    record = JSON.parse(raw);
  } catch {
    return null;
  }
  if (record === null || typeof record !== "object") return null;
  const { path, storedAt } = record as Partial<Record<keyof StoredReturnPath, unknown>>;
  if (typeof storedAt !== "number" || !Number.isFinite(storedAt)) return null;
  const age = now - storedAt;
  // A time in the future would never expire; it was not written by rememberReturnPath.
  if (age < 0 || age >= RETURN_PATH_MAX_AGE_MS) return null;
  return sanitizeRedirectPath(path);
}

/** Reads the remembered destination; removes a record that cannot be used. */
function readReturnPath(): string | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(RETURN_PATH_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  const path = usablePath(raw, Date.now());
  if (path === null) clearReturnPath();
  return path;
}

/** Whether a usable destination is remembered. Does not use it up. */
export function hasReturnPath(): boolean {
  return readReturnPath() !== null;
}

/** The remembered destination, or null. It is removed either way: one use only. */
export function takeReturnPath(): string | null {
  const path = readReturnPath();
  clearReturnPath();
  return path;
}

/**
 * Where to go after a sign-in: the page the router handed over if there is a
 * usable one; otherwise the remembered page, but only when the sign-in page
 * was reached from an emailed-link page (AFTER_EMAIL_STATE); otherwise home.
 * The remembered page is removed in every case, so it never outlives a
 * completed sign-in.
 */
export function takeSignInDestination(routerState: unknown): string {
  const remembered = takeReturnPath();
  const routerPath = getRedirectPath(routerState);
  if (routerPath !== null) return routerPath;
  return (arrivedFromEmailedLink(routerState) ? remembered : null) ?? HOME_PATH;
}
