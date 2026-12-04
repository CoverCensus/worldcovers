/**
 * @jest-environment jsdom
 */
// Trello T125: BPMC site info renders WorldCovers branding with the W logo, hides
// Donate/Support when donateUrl is null, and emits zero APMC, USPCS, RPSL, PayPal,
// or hellowoco.app text.
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { SiteInfo } from "@/services/site";
import { Navigation } from "./Navigation";
import { Footer } from "./Footer";
import { SupportApmc } from "./SupportApmc";
import About from "@/pages/About";

const bpmcSite: SiteInfo = {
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
  aboutSummary:
    "A nonprofit, open-access philatelic database cataloging historical British postal markings and covers for researchers and collectors worldwide.",
  homeSubtitle:
    "Explore historical British postal markings across county catalogs.",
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

jest.mock("@/hooks/useAuth", () => ({ useAuth: () => null }));
jest.mock("@/hooks/useSiteInfo", () => ({ useSiteInfo: () => bpmcSite }));
jest.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: jest.fn() }) }));
jest.mock("@/components/ChangePasswordForm", () => ({ ChangePasswordForm: () => null }));

describe("BPMC site-pack branding (T125)", () => {
  beforeAll(() => {
    (globalThis as { __APP_VERSION__?: string }).__APP_VERSION__ = "test";
  });

  it("renders WorldCovers navigation with the W mark and hides desktop and mobile Donate buttons", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Navigation />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("img")).toBeNull();
    const nav = screen.getByRole("navigation");
    expect(nav.className).toContain("border-nav-border");
    expect(nav.style.borderBottomWidth).toBe("var(--nav-border-width)");
    const homeLink = screen.getByRole("link", { name: "WorldCovers home" });
    expect(homeLink.textContent).toContain("W");
    expect(homeLink.textContent).toContain("WorldCovers");
    expect(screen.queryByRole("link", { name: "Donate" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(screen.queryByRole("link", { name: "Donate" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/APMC|USPCS|RPSL|Royal Philatelic|PayPal|hellowoco/i);
  });

  it("hides SupportApmc completely when donateUrl is null", () => {
    const { container } = render(<SupportApmc />);
    expect(container.innerHTML).toBe("");
  });

  it("renders About page without society sponsorship or APMC/RPSL leakage", () => {
    render(
      <MemoryRouter initialEntries={["/about"]}>
        <About />
      </MemoryRouter>,
    );
    screen.getByRole("heading", { level: 1, name: "About WorldCovers" });
    screen.getByText(/runs on WorldCovers/i);
    screen.getByText(/Test site/);
    expect(screen.queryByText(/sponsored by/i)).toBeNull();
    expect(screen.queryByRole("heading", { name: /Support/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Donate/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/APMC|USPCS|RPSL|Royal Philatelic|PayPal|CC BY|hellowoco/i);
  });

  it("renders Footer rights statement without Donate link or RPSL text", () => {
    render(
      <MemoryRouter>
        <Footer />
      </MemoryRouter>,
    );
    screen.getByText(/About WorldCovers/);
    screen.getByText(/Catalog licensing and reuse terms are being finalized/);
    expect(screen.queryByRole("link", { name: "Donate" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/RPSL|Royal Philatelic/i);
  });
});
