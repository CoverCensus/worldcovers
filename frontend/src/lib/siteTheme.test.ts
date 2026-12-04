/**
 * @jest-environment jsdom
 */
// BPMC theme: initSiteTheme() copies the bootstrapped site_code onto
// <html data-site>, which selects the :root[data-site="bpmc"] tokens in
// src/index.css. Run from frontend/: `npx jest src/lib/siteTheme.test.ts`
// (expected exit code 0).
import apiClient from "@/lib/api";
import { resetSiteInfoCache } from "@/services/site";
import { initSiteTheme } from "./siteTheme";

type BootWindow = Window & { __WOCO_SITE__?: unknown };

afterEach(() => {
  delete (window as BootWindow).__WOCO_SITE__;
  delete document.documentElement.dataset.site;
  document.title = "";
  jest.restoreAllMocks();
  resetSiteInfoCache();
});

test("sets data-site and document title from the server bootstrap before render", () => {
  (window as BootWindow).__WOCO_SITE__ = {
    role: "staging",
    site_code: "bpmc",
    app_name: "WorldCovers",
    app_long_name: "British Postal Markings Catalog",
  };
  initSiteTheme();
  expect(document.documentElement.dataset.site).toBe("bpmc");
  expect(document.title).toBe("WorldCovers - British Postal Markings Catalog");
});

test("defaults the site code to apmc when the bootstrap omits it", () => {
  (window as BootWindow).__WOCO_SITE__ = { role: "production" };
  initSiteTheme();
  expect(document.documentElement.dataset.site).toBe("apmc");
  expect(document.title).toBe("APMC - American Postal Markings Catalog");
});

test("updates data-site and document title from GET /site/ in Vite dev mode", async () => {
  jest.spyOn(apiClient, "get").mockResolvedValueOnce({
    data: {
      role: "staging",
      site_code: "bpmc",
      app_name: "WorldCovers",
      app_long_name: "British Postal Markings Catalog",
    },
  });
  initSiteTheme();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(document.documentElement.dataset.site).toBe("bpmc");
  expect(document.title).toBe("WorldCovers - British Postal Markings Catalog");
});
