/**
 * The one check for where SIGN-IN may send a person afterwards: the router's
 * `state.from` (getRedirectPath) and the remembered destination
 * (lib/returnPath.ts) both go through sanitizeRedirectPath.
 *
 * lib/returnTo.ts is a separate, older helper for a different purpose: the
 * `?from=` back link on the submission pages. It has its own rules and
 * nothing here uses it.
 */

type AuthLocationState = {
  from?: unknown;
};

/** Longest destination accepted, in characters. A real page address is far shorter. */
export const MAX_REDIRECT_PATH_LENGTH = 2000;

/** The pages an emailed link opens: confirm an email address, reset a password (App.tsx). */
const EMAILED_LINK_PATHS: ReadonlySet<string> = new Set(["/verify-email", "/reset-password"]);

/**
 * The pages that sign a person in or restore their access (App.tsx). They are
 * never a place to return to: sending a signed-in person there shows them a
 * sign-in step again instead of the page they asked for.
 */
const SIGN_IN_PATHS: ReadonlySet<string> = new Set(["/auth", ...EMAILED_LINK_PATHS]);

// Browsers read "\" as "/" in an address and drop tabs and newlines while
// parsing it, so "/\host" and "/<tab>/host" can both leave the site. Neither
// belongs in a page address here; they are refused, not reasoned about.
// eslint-disable-next-line no-control-regex
const BACKSLASH_OR_CONTROL = /[\\\u0000-\u001F\u007F]/;

/**
 * A pathname as the router compares it to a route: ignoring case, trailing
 * slashes and percent-encoding.
 *
 * The menu passes the address the person is on, which a link can make as long
 * as the browser allows, so this does one pass and uses no pattern that could
 * be made to backtrack.
 */
function routeForm(pathname: string): string {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // A malformed escape matches no route; compare it as written.
  }
  let end = decoded.length;
  while (end > 0 && decoded[end - 1] === "/") end -= 1;
  return decoded.slice(0, end).toLowerCase();
}

/** Whether a pathname is one of the sign-in pages. */
export function isSignInPath(pathname: string): boolean {
  return SIGN_IN_PATHS.has(routeForm(pathname));
}

/** Whether a pathname is a page that an emailed link opens. */
export function isEmailedLinkPath(pathname: string): boolean {
  return EMAILED_LINK_PATHS.has(routeForm(pathname));
}

/**
 * The same-origin check for a place to go after sign-in.
 *
 * Returns the path (pathname, query and hash, as the browser normalises them)
 * when `value` is a page on this site that is not a sign-in page, otherwise
 * null. Only a rooted relative path is accepted: one leading "/", so an
 * absolute URL, a "//host" URL and any scheme ("javascript:") are refused
 * before anything is parsed, and the parsed result must still be on this
 * origin and still start with a single "/".
 */
export function sanitizeRedirectPath(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_REDIRECT_PATH_LENGTH) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  if (BACKSLASH_OR_CONTROL.test(value)) return null;
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin) return null;
    const path = `${url.pathname}${url.search}${url.hash}`;
    // "/.//host" parses to the pathname "//host": on this origin as a URL, off it as a path.
    if (!path.startsWith("/") || path.startsWith("//")) return null;
    if (path.length > MAX_REDIRECT_PATH_LENGTH) return null;
    if (isSignInPath(url.pathname)) return null;
    return path;
  } catch {
    return null;
  }
}

function safeUrlSuffix(value: unknown, prefix: "?" | "#"): string {
  if (typeof value !== "string" || value === "") return "";
  return value.startsWith(prefix) ? value : "";
}

/**
 * The destination the router handed to the sign-in page in `state.from` (a
 * path, or a location object as RequireAuth passes), or null when there is
 * none or it fails the check above. "/" is a destination; null is not.
 */
export function getRedirectPath(state: unknown): string | null {
  const from = (state as AuthLocationState | null | undefined)?.from;
  if (typeof from === "string") {
    return sanitizeRedirectPath(from);
  }
  if (!from || typeof from !== "object") return null;
  const { pathname, search, hash } = from as { pathname?: unknown; search?: unknown; hash?: unknown };
  if (typeof pathname !== "string") return null;
  return sanitizeRedirectPath(`${pathname}${safeUrlSuffix(search, "?")}${safeUrlSuffix(hash, "#")}`);
}
