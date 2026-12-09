/**
 * @jest-environment jsdom
 */
// T142: the page a person was heading for is remembered across the emailed
// confirmation step. The stored value is untrusted (anything running on this
// origin can write localStorage), so it is checked when stored and again when
// read, used once, and ignored after 24 hours. Every rejected shape goes
// through the check itself in authRedirect.test.ts; here one or two shapes
// show that storing and reading both call it.
// Run from frontend/: npx jest src/lib/returnPath.test.ts --maxWorkers=2
import {
  AFTER_EMAIL_STATE,
  RETURN_PATH_MAX_AGE_MS,
  RETURN_PATH_STORAGE_KEY,
  clearReturnPath,
  hasReturnPath,
  rememberReturnPath,
  takeReturnPath,
  takeSignInDestination,
} from "./returnPath";

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const stored = () => localStorage.getItem(RETURN_PATH_STORAGE_KEY);
/** Writes the storage key directly, as a script on this origin could. */
const plant = (value: unknown) =>
  localStorage.setItem(RETURN_PATH_STORAGE_KEY, typeof value === "string" ? value : JSON.stringify(value));

beforeEach(() => {
  jest.restoreAllMocks();
  jest.useFakeTimers({ now: NOW });
  localStorage.clear();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("remembering a destination", () => {
  it("stores the path with the time, and hands it back once", () => {
    rememberReturnPath("/contribute?copy=12#images");
    expect(JSON.parse(stored() as string)).toEqual({ path: "/contribute?copy=12#images", storedAt: NOW });
    expect(hasReturnPath()).toBe(true);

    expect(takeReturnPath()).toBe("/contribute?copy=12#images");
    expect(stored()).toBeNull();
    expect(hasReturnPath()).toBe(false);
    expect(takeReturnPath()).toBeNull();
  });

  it("looking does not use it up", () => {
    rememberReturnPath("/contribute");
    expect(hasReturnPath()).toBe(true);
    expect(hasReturnPath()).toBe(true);
    expect(takeReturnPath()).toBe("/contribute");
  });

  it("keeps only the latest destination", () => {
    rememberReturnPath("/contribute");
    rememberReturnPath("/record/7");
    expect(takeReturnPath()).toBe("/record/7");
  });

  it("forgets on request", () => {
    rememberReturnPath("/contribute");
    clearReturnPath();
    expect(stored()).toBeNull();
    expect(takeReturnPath()).toBeNull();
  });

  it("has nothing to hand back when nothing was stored", () => {
    expect(hasReturnPath()).toBe(false);
    expect(takeReturnPath()).toBeNull();
  });
});

describe("the 24 hour limit", () => {
  it("still hands back a path one millisecond inside the limit", () => {
    rememberReturnPath("/contribute");
    jest.setSystemTime(NOW + RETURN_PATH_MAX_AGE_MS - 1);
    expect(hasReturnPath()).toBe(true);
    expect(takeReturnPath()).toBe("/contribute");
  });

  it("ignores and removes a path that is exactly 24 hours old", () => {
    expect(RETURN_PATH_MAX_AGE_MS).toBe(24 * 60 * 60 * 1000);
    rememberReturnPath("/contribute");
    jest.setSystemTime(NOW + RETURN_PATH_MAX_AGE_MS);
    expect(hasReturnPath()).toBe(false);
    expect(stored()).toBeNull();
  });

  it("ignores and removes an older path on take", () => {
    rememberReturnPath("/contribute");
    jest.setSystemTime(NOW + RETURN_PATH_MAX_AGE_MS + 1);
    expect(takeReturnPath()).toBeNull();
    expect(stored()).toBeNull();
  });

  it("ignores and removes a path stamped in the future, which would never expire", () => {
    plant({ path: "/contribute", storedAt: NOW + 1 });
    expect(takeReturnPath()).toBeNull();
    expect(stored()).toBeNull();
  });
});

describe("a destination is only ever a page on this site", () => {
  it("does not store another site, and drops an earlier destination when asked to", () => {
    rememberReturnPath("/contribute");
    rememberReturnPath("https://evil.example/");
    expect(stored()).toBeNull();
    expect(takeReturnPath()).toBeNull();
  });

  it("does not store a value that is not a string", () => {
    rememberReturnPath({ pathname: "/contribute" });
    expect(stored()).toBeNull();
  });

  it.each([
    ["another site", "//evil.example"],
    ["a sign-in page", "/auth"],
  ])("ignores and removes %s planted in storage", (_name, value) => {
    plant({ path: value, storedAt: NOW });
    expect(hasReturnPath()).toBe(false);
    expect(stored()).toBeNull();

    plant({ path: value, storedAt: NOW });
    expect(takeReturnPath()).toBeNull();
    expect(stored()).toBeNull();
  });
});

describe("corrupted storage", () => {
  it.each<[string, unknown]>([
    ["text that is not JSON", "{not json"],
    ["a bare path string", "/contribute"],
    ["a JSON string", JSON.stringify("/contribute")],
    ["null", "null"],
    ["a number", "42"],
    ["a list", ["/contribute", NOW]],
    ["a record with no time", { path: "/contribute" }],
    ["a record whose time is text", { path: "/contribute", storedAt: "2026-12-09" }],
    ["a record whose time is not finite", '{"path":"/contribute","storedAt":1e999}'],
    ["a record whose path is a number", { path: 7, storedAt: NOW }],
    ["a record whose path is an object", { path: { pathname: "/contribute" }, storedAt: NOW }],
    ["a record with no path", { storedAt: NOW }],
  ])("ignores and removes %s", (_name, value) => {
    plant(value);
    expect(takeReturnPath()).toBeNull();
    expect(stored()).toBeNull();
  });

  it("does not throw, and remembers nothing, when the browser refuses storage", () => {
    const refuse = () => { throw new Error("Storage denied"); };
    jest.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    jest.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    jest.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse);

    expect(() => rememberReturnPath("/contribute")).not.toThrow();
    expect(hasReturnPath()).toBe(false);
    expect(takeReturnPath()).toBeNull();
    expect(() => clearReturnPath()).not.toThrow();
    expect(takeSignInDestination(AFTER_EMAIL_STATE)).toBe("/");
    // The router's page does not depend on storage.
    expect(takeSignInDestination({ from: "/contribute" })).toBe("/contribute");
  });
});

describe("where to go after signing in", () => {
  it("prefers the page the router handed over, and still removes the remembered one", () => {
    rememberReturnPath("/record/7");
    expect(takeSignInDestination({ from: "/contribute" })).toBe("/contribute");
    expect(stored()).toBeNull();
  });

  it("uses the remembered page when the sign-in page was reached from an emailed link, once", () => {
    rememberReturnPath("/record/7");
    expect(takeSignInDestination(AFTER_EMAIL_STATE)).toBe("/record/7");
    expect(stored()).toBeNull();
    expect(takeSignInDestination(AFTER_EMAIL_STATE)).toBe("/");
  });

  // The shared-computer rule: a sign-in from a typed address or a bookmark is
  // not sent to a page someone else left behind, and it leaves nothing behind.
  it.each<[string, unknown]>([
    ["no router state", null],
    ["router state without the marker", {}],
    ["a marker that is not exactly true", { afterEmail: "true" }],
  ])("does not use the remembered page with %s, and removes it", (_name, routerState) => {
    rememberReturnPath("/record/7");
    expect(takeSignInDestination(routerState)).toBe("/");
    expect(stored()).toBeNull();
  });

  it("goes home, not to a stale page, after 24 hours", () => {
    rememberReturnPath("/record/7");
    jest.setSystemTime(NOW + RETURN_PATH_MAX_AGE_MS);
    expect(takeSignInDestination(AFTER_EMAIL_STATE)).toBe("/");
  });
});
