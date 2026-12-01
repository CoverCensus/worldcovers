/**
 * @jest-environment jsdom
 */
// BPMC theme: initSiteTheme() copies the bootstrapped site_code onto
// <html data-site>, which selects the :root[data-site="bpmc"] tokens in
// src/index.css. Run from frontend/: `npx jest src/lib/siteTheme.test.ts`
// (expected exit code 0).
import { resetSiteInfoCache } from "@/services/site";
import { initSiteTheme } from "./siteTheme";

type BootWindow = Window & { __WOCO_SITE__?: unknown };

afterEach(() => {
  delete (window as BootWindow).__WOCO_SITE__;
  delete document.documentElement.dataset.site;
  resetSiteInfoCache();
});

test("sets data-site from the server bootstrap before render", () => {
  (window as BootWindow).__WOCO_SITE__ = { role: "staging", site_code: "bpmc" };
  initSiteTheme();
  expect(document.documentElement.dataset.site).toBe("bpmc");
});

test("defaults the site code to apmc when the bootstrap omits it", () => {
  (window as BootWindow).__WOCO_SITE__ = { role: "production" };
  initSiteTheme();
  expect(document.documentElement.dataset.site).toBe("apmc");
});
