/**
 * @jest-environment jsdom
 */
import {
  MAX_REDIRECT_PATH_LENGTH,
  getRedirectPath,
  isEmailedLinkPath,
  isSignInPath,
  sanitizeRedirectPath,
} from "./authRedirect";

describe("getRedirectPath", () => {
  it("keeps same-origin app paths from string state", () => {
    expect(getRedirectPath({ from: "/record/149786?tab=dates#notes" })).toBe(
      "/record/149786?tab=dates#notes",
    );
  });

  it("keeps same-origin app paths from location-like state", () => {
    expect(getRedirectPath({
      from: {
        pathname: "/dashboard",
        search: "?status=pending",
        hash: "#submissions",
      },
    })).toBe("/dashboard?status=pending#submissions");
  });

  it("rejects external and malformed redirect targets", () => {
    expect(getRedirectPath({ from: "https://example.com/phish" })).toBeNull();
    expect(getRedirectPath({ from: "//example.com/phish" })).toBeNull();
    expect(getRedirectPath({
      from: {
        pathname: "/safe",
        search: "javascript:alert(1)",
        hash: "javascript:alert(1)",
      },
    })).toBe("/safe");
  });

  // T142: "no destination" is told apart from the home page, so the sign-in
  // page can fall back to a remembered page before it falls back to home.
  it("has no destination when the router handed over none", () => {
    expect(getRedirectPath(null)).toBeNull();
    expect(getRedirectPath(undefined)).toBeNull();
    expect(getRedirectPath({})).toBeNull();
    expect(getRedirectPath({ from: 42 })).toBeNull();
    expect(getRedirectPath("/contribute")).toBeNull();
  });

  it("keeps the home page when the router names it", () => {
    expect(getRedirectPath({ from: "/" })).toBe("/");
    expect(getRedirectPath({ from: { pathname: "/" } })).toBe("/");
  });

  it("never returns to a sign-in page, whichever shape the state has", () => {
    expect(getRedirectPath({ from: "/auth" })).toBeNull();
    expect(getRedirectPath({ from: { pathname: "/auth", search: "", hash: "" } })).toBeNull();
    expect(getRedirectPath({ from: { pathname: "/verify-email", search: "?key=abc" } })).toBeNull();
  });

  it("rejects a location-like state whose pathname leaves the site", () => {
    expect(getRedirectPath({ from: { pathname: "//evil.example" } })).toBeNull();
    expect(getRedirectPath({ from: { pathname: "/\\evil.example" } })).toBeNull();
    expect(getRedirectPath({ from: { pathname: "https://evil.example/" } })).toBeNull();
  });
});

/**
 * Every shape the check must refuse as a place to go after sign-in (T142).
 * Each goes through the check once, here. The callers (getRedirectPath above,
 * lib/returnPath.ts) are tested with one or two shapes, to show they call it.
 */
const REJECTED_PATHS: Array<[string, string]> = [
  ["an absolute URL", "https://evil.example/"],
  ["an absolute URL with no slashes", "https:evil.example"],
  ["a protocol-relative URL", "//evil.example"],
  ["a backslash after the slash", "/\\evil.example"],
  ["two backslashes", "\\\\evil.example"],
  ["a backslash between two slashes", "/\\/evil.example"],
  ["a backslash later in the path", "/search\\..\\..\\evil.example"],
  ["a javascript: scheme", "javascript:alert(1)"],
  ["a data: scheme", "data:text/html,<script>alert(1)</script>"],
  ["a path that is not rooted", "contribute"],
  ["a leading space", " /contribute"],
  ["a leading tab", "\t/contribute"],
  ["a leading newline", "\n/contribute"],
  ["a tab hiding a second slash", "/\t/evil.example"],
  ["a newline inside the path", "/con\ntribute"],
  ["a NUL inside the path", "/con\u0000tribute"],
  ["a dot segment that resolves to //", "/.//evil.example"],
  ["an encoded dot segment that resolves to //", "/%2e//evil.example"],
  ["an empty string", ""],
  ["an over-long value", `/${"a".repeat(MAX_REDIRECT_PATH_LENGTH)}`],
  ["the sign-in page", "/auth"],
  ["the sign-in page with a trailing slash", "/auth/"],
  ["the sign-in page in capitals", "/AUTH"],
  ["the sign-in page percent-encoded", "/%61uth"],
  ["the sign-in page with a query", "/auth?next=/contribute"],
  ["the sign-in page behind a dot segment", "/search/../auth"],
  ["the email confirmation page", "/verify-email?key=abc"],
  ["the password reset page", "/reset-password?uid=1&token=abc"],
];

describe("sanitizeRedirectPath", () => {
  it.each(REJECTED_PATHS)("rejects %s", (_name, value) => {
    expect(sanitizeRedirectPath(value)).toBeNull();
  });

  it.each([[null], [undefined], [42], [{}], [["/contribute"]], [true]])(
    "rejects the non-string %p",
    (value) => {
      expect(sanitizeRedirectPath(value)).toBeNull();
    },
  );

  it("keeps a page on this site, with its query and hash", () => {
    expect(sanitizeRedirectPath("/")).toBe("/");
    expect(sanitizeRedirectPath("/contribute")).toBe("/contribute");
    expect(sanitizeRedirectPath("/search?state=AL&pageSize=100#results")).toBe(
      "/search?state=AL&pageSize=100#results",
    );
  });

  it("keeps a page whose name only starts like a sign-in page", () => {
    expect(sanitizeRedirectPath("/authors")).toBe("/authors");
    expect(sanitizeRedirectPath("/auth/extra")).toBe("/auth/extra");
  });

  it("keeps a value of exactly the longest length and rejects one more", () => {
    const longest = `/${"a".repeat(MAX_REDIRECT_PATH_LENGTH - 1)}`;
    expect(sanitizeRedirectPath(longest)).toBe(longest);
    expect(sanitizeRedirectPath(`${longest}a`)).toBeNull();
  });

  it("rejects a value that only becomes over-long once the browser encodes it", () => {
    // Each of these becomes six characters ("%C3%A9") in the address.
    expect(sanitizeRedirectPath(`/${"\u00e9".repeat(MAX_REDIRECT_PATH_LENGTH / 2)}`)).toBeNull();
  });
});

describe("isEmailedLinkPath", () => {
  it.each(["/verify-email", "/Verify-Email/", "/reset-password"])("treats %s as a page an emailed link opens", (pathname) => {
    expect(isEmailedLinkPath(pathname)).toBe(true);
  });

  it.each(["/auth", "/", "/contribute"])("does not treat %s as one", (pathname) => {
    expect(isEmailedLinkPath(pathname)).toBe(false);
  });
});

describe("isSignInPath", () => {
  it.each(["/auth", "/auth/", "/auth///", "/Auth", "/%61uth", "/verify-email", "/reset-password"])(
    "treats %s as a sign-in page",
    (pathname) => {
      expect(isSignInPath(pathname)).toBe(true);
    },
  );

  it.each(["/", "", "///", "/contribute", "/authors", "/search", "/%E0%A4%A"])(
    "does not treat %s as a sign-in page",
    (pathname) => {
      expect(isSignInPath(pathname)).toBe(false);
    },
  );
});
