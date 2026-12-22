/**
 * Per-site color and font theme selector.
 *
 * src/index.css defines the APMC tokens on :root and BPMC overrides under
 * :root[data-site="bpmc"]. This module writes the active site_code onto
 * <html data-site="..."> so the right token set applies.
 *
 * Decision: set from the frontend, not the Django template. In production
 * ServeSPAView injects window.__WOCO_SITE__ in <head>, which runs before the
 * deferred module script, so main.tsx can set the attribute before the first
 * React render and there is no flash of the APMC theme. In `npm run dev`
 * there is no bootstrap, so the attribute is set when GET /api/v2/site/
 * resolves (a brief APMC flash is acceptable in development).
 *
 * A site_code with no matching CSS block simply falls back to the APMC tokens.
 */
import { getBootstrappedSiteInfo, getSiteInfo, type SiteBrand } from "@/services/site";
import { setSiteTitle } from "@/lib/pageTitle";

export function applySiteTheme(siteCode: string): void {
  document.documentElement.dataset.site = siteCode;
}

export function applySiteDocument(info: Pick<SiteBrand, "siteCode" | "appName" | "appLongName">): void {
  applySiteTheme(info.siteCode);
  // T133: the title has a page part too; lib/pageTitle.ts writes both, so the site name
  // arriving late (GET /site/ in dev) cannot wipe the page's own title.
  setSiteTitle(info);
}

/** Call once from main.tsx before rendering. Never throws. */
export function initSiteTheme(): void {
  const bootstrapped = getBootstrappedSiteInfo();
  if (bootstrapped) {
    applySiteDocument(bootstrapped);
    return;
  }
  getSiteInfo()
    .then((info) => applySiteDocument(info))
    .catch(() => {
      // Unknown site: keep the default (APMC) tokens and title.
    });
}
