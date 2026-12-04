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
      app_name: "WorldCovers",
      app_long_name: "British Postal Markings Catalog",
      org_name: "WorldCovers",
      org_url: null,
      contact_email: "info@worldcovers.org",
      default_reference_code: "BPMC",
      donate_url: null,
      rights_statement: "Licensing pending.",
      about_summary: "British postal markings catalog.",
      home_subtitle: "Explore British postal markings.",
      search_subtitle: "Search British postal markings.",
      primary_region_tiers: ["COUNTY", "CITY", "COUNTRY", "OTHER"],
      subregion_tiers: [],
      region_label: "County",
      editor_label: "County Editor",
      rate_unit: {
        name: "pence",
        singular: "penny",
        symbol: "d",
        position: "suffix",
        space: false,
      },
      org_seal_url: null,
      hero_image_url: null,
    });
    expect(info.isProduction).toBe(false);
    expect(info.productionUrl).toBeNull();
    expect(info.productionHost).toBeNull();
    expect(info.siteCode).toBe("bpmc");
    expect(info.appName).toBe("WorldCovers");
    expect(info.orgUrl).toBeNull();
    expect(info.donateUrl).toBeNull();
    expect(info.orgSealUrl).toBeNull();
    expect(info.heroImageUrl).toBeNull();
    expect(info.primaryRegionTiers).toEqual(["COUNTY", "CITY", "COUNTRY", "OTHER"]);
    expect(info.subregionTiers).toEqual([]);
    expect(info.rateUnit).toEqual({
      name: "pence",
      singular: "penny",
      symbol: "d",
      position: "suffix",
      space: false,
    });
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
