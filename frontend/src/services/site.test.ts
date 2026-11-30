// Trello T84, T125 -- the site answer is mapped defensively: unknown roles are
// rejected, empty or invalid production_url stays null (never defaulting to
// hellowoco.app), and site branding fields map cleanly for APMC and BPMC.
import { mapSiteInfo } from "./site";

describe("mapSiteInfo", () => {
  it("maps a staging answer and strips the trailing slash", () => {
    const info = mapSiteInfo({ hostname: "woco.dev", role: "staging", production_url: "https://hellowoco.app/" });
    expect(info.isProduction).toBe(false);
    expect(info.productionUrl).toBe("https://hellowoco.app");
    expect(info.productionHost).toBe("hellowoco.app");
  });

  it("maps a staging-only site with an empty production_url to null (T125)", () => {
    const info = mapSiteInfo({
      hostname: "uk.woco.dev",
      role: "staging",
      production_url: "",
      site_code: "bpmc",
      app_name: "BPMC",
      app_long_name: "British Postal Markings Catalog",
      org_name: "Royal Philatelic Society London",
      org_url: "https://www.rpsl.org.uk/",
      contact_email: "info@worldcovers.org",
      default_reference_code: "BPMC",
      donate_url: null,
      rights_statement: "Licensing pending.",
      about_summary: "British postal markings catalog.",
      home_subtitle: "Explore British postal markings.",
      search_subtitle: "Search British postal markings.",
      primary_region_tiers: ["COUNTY", "COUNTRY", "OTHER"],
      subregion_tiers: ["CITY"],
      region_label: "County",
      editor_label: "County Editor",
      org_seal_url: "/site-assets/org-seal.svg",
      hero_image_url: null,
    });
    expect(info.isProduction).toBe(false);
    expect(info.productionUrl).toBeNull();
    expect(info.productionHost).toBeNull();
    expect(info.siteCode).toBe("bpmc");
    expect(info.appName).toBe("BPMC");
    expect(info.donateUrl).toBeNull();
    expect(info.orgSealUrl).toBe("/site-assets/org-seal.svg");
    expect(info.heroImageUrl).toBeNull();
    expect(info.primaryRegionTiers).toEqual(["COUNTY", "COUNTRY", "OTHER"]);
  });

  it("rejects an unknown site role", () => {
    expect(() => mapSiteInfo({ role: "development" })).toThrow();
    expect(() => mapSiteInfo({})).toThrow();
  });

  it("refuses a non-http or path-bearing production url without falling back to APMC", () => {
    expect(mapSiteInfo({ role: "staging", production_url: "javascript:alert(1)" }).productionUrl).toBeNull();
    expect(mapSiteInfo({ role: "staging", production_url: "https://example.org/path" }).productionUrl).toBeNull();
  });
});
