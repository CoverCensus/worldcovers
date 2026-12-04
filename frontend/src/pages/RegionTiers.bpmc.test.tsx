/**
 * @jest-environment jsdom
 */
// Phase 2 tests for config-driven primary Region tiers and labels under BPMC (Trello T126).
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import EditorRoster from "./EditorRoster";
import { buildMarkingFields } from "@/lib/markingFields";
import { getEditorRoster } from "@/services/editorRoster";
import {
  countyDisplay,
  primaryRegions,
  regionsDisplay,
} from "@/services/markings";
import {
  hasSubregionCounty,
  pluralizeLabel,
  regionCoveredLabel,
  regionFieldLabel,
  type SiteInfo,
} from "@/services/site";

const BPMC_SITE: SiteInfo = {
  hostname: "uk.woco.dev",
  role: "staging",
  isProduction: false,
  productionUrl: null,
  productionHost: null,
  siteCode: "bpmc",
  appName: "WorldCovers",
  appLongName: "British Postal Markings Catalog",
  orgName: "WorldCovers",
  orgUrl: null,
  contactEmail: "info@worldcovers.org",
  defaultReferenceCode: "BPMC",
  donateUrl: null,
  rightsStatement:
    "Catalog licensing and reuse terms are being finalized with source catalog rights holders.",
  aboutSummary: "British postal markings database.",
  homeSubtitle: "Explore historical British postal markings across county catalogs.",
  searchSubtitle: "Search and filter historical British postal markings and covers.",
  primaryRegionTiers: ["COUNTY", "CITY", "COUNTRY", "OTHER"],
  subregionTiers: [],
  regionLabel: "County",
  editorLabel: "County Editor",
  rateUnit: {
    name: "pence",
    singular: "penny",
    symbol: "d",
    position: "suffix",
    space: false,
  },
  orgSealUrl: null,
  heroImageUrl: null,
};

jest.mock("@/components/Navigation", () => ({ Navigation: () => null }));
jest.mock("@/components/Footer", () => ({ Footer: () => null }));
jest.mock("@/hooks/useSiteInfo", () => ({
  __esModule: true,
  useSiteInfo: () => BPMC_SITE,
}));
jest.mock("@/services/editorRoster", () => ({
  __esModule: true,
  getEditorRoster: jest.fn(),
}));

const mockedGetRoster = getEditorRoster as jest.Mock;

describe("BPMC config-driven Region tiers and labels (T126)", () => {
  beforeEach(() => mockedGetRoster.mockReset());

  it("derives County labels and disables subregion county mode for BPMC", () => {
    expect(pluralizeLabel("State")).toBe("States");
    expect(pluralizeLabel("County")).toBe("Counties");
    expect(pluralizeLabel("County Editor")).toBe("County Editors");
    expect(regionFieldLabel(BPMC_SITE)).toBe("County");
    expect(regionCoveredLabel(BPMC_SITE)).toBe("Counties Covered");
    expect(hasSubregionCounty(BPMC_SITE)).toBe(false);
  });

  it("treats COUNTY and CITY as primary in marking region display without duplicating a secondary County row", () => {
    const kentRecord = {
      state: "Kent",
      regions: [
        { id: 10, name: "Kent", abbrev: "KEN", regionTier: "COUNTY" },
      ],
    };
    const birminghamRecord = {
      state: "Birmingham",
      regions: [
        { id: 12, name: "Birmingham", abbrev: "BM", regionTier: "CITY" },
      ],
    };
    expect(primaryRegions(kentRecord, BPMC_SITE.subregionTiers).map((r) => r.name)).toEqual([
      "Kent",
    ]);
    expect(primaryRegions(birminghamRecord, BPMC_SITE.subregionTiers).map((r) => r.name)).toEqual([
      "Birmingham",
    ]);
    expect(regionsDisplay(kentRecord, BPMC_SITE.subregionTiers)).toBe("Kent");
    expect(regionsDisplay(birminghamRecord, BPMC_SITE.subregionTiers)).toBe("Birmingham");
    expect(countyDisplay(kentRecord, BPMC_SITE.subregionTiers)).toBe("");

    const rows = buildMarkingFields(
      {
        type: "TOWNMARK",
        isManuscript: false,
        state: regionsDisplay(kentRecord, BPMC_SITE.subregionTiers),
        county: countyDisplay(kentRecord, BPMC_SITE.subregionTiers),
        town: "Canterbury",
        inscriptionTxt: "CANTERBURY",
        earliestSeen: "1798",
        latestSeen: "1812",
        shapeName: "SL",
        rateValFormatted: "",
        dateFmt: "",
        impression: "",
        isIrreg: false,
        colorName: "Black",
        letteringName: "",
        dimensions: "",
        catalogTxt: "",
        code: "BPMC-KEN-M0001",
      },
      { isStaff: true, regionLabel: regionFieldLabel(BPMC_SITE) },
    );
    const countyRows = rows.filter((r) => r.label === "County");
    expect(countyRows.map((r) => r.value)).toEqual(["Kent", ""]);
    expect(rows.some((r) => r.label === "State/Territory")).toBe(false);
  });

  it("renders County Editors heading and copy on EditorRoster under BPMC", async () => {
    mockedGetRoster.mockResolvedValue([]);
    render(
      <MemoryRouter>
        <EditorRoster />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "County Editors" })).toBeTruthy();
    expect(
      screen.getByText(/Current Editor assignments for each county\./),
    ).toBeTruthy();
    expect(
      await screen.findByText(/No county editors are assigned yet\./),
    ).toBeTruthy();
  });
});
