/** @jest-environment jsdom */
// T133. Run from frontend/: `npx jest src/lib/motion.test.ts` (expected exit code 0).
import { prefersReducedMotion, scrollBehavior } from "./motion";

const original = window.matchMedia;
afterEach(() => {
  window.matchMedia = original;
});

function setReducedMotion(matches: boolean) {
  window.matchMedia = ((query: string) => ({ matches, media: query })) as unknown as typeof window.matchMedia;
}

test("scrolls smoothly unless the person asked for less motion", () => {
  setReducedMotion(false);
  expect(scrollBehavior()).toBe("smooth");
  setReducedMotion(true);
  expect(prefersReducedMotion()).toBe(true);
  expect(scrollBehavior()).toBe("auto");
});

test("a browser without matchMedia (jsdom) is treated as no preference", () => {
  window.matchMedia = undefined as unknown as typeof window.matchMedia;
  expect(scrollBehavior()).toBe("smooth");
});
