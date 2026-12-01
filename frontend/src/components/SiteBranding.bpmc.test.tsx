/**
 * @jest-environment jsdom
 */
// Trello T125: BPMC site info renders RPSL branding, hides Donate/Support when
// donateUrl is null, and emits zero APMC, USPCS, PayPal, or hellowoco.app text.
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
  appName: "BPMC",
  appLongName: "British Postal Markings Catalog",
  orgName: "Royal Philatelic Society London",
  orgUrl: "https://www.rpsl.org.uk/",
  contactEmail: "info@worldcovers.org",
  defaultReferenceCode: "BPMC",
  donateUrl: null,
  rightsStatement:
    "Catalog licensing and reuse terms are being finalized with the Royal Philatelic Society London.",
  aboutSummary:
    "A nonprofit, open-access philatelic database cataloging historical British postal markings and covers for researchers and collectors worldwide.",
  homeSubtitle:
    "Explore historical British postal markings across county catalogs.",
  searchSubtitle: "Search and filter historical British postal markings and covers.",
  primaryRegionTiers: ["COUNTY", "COUNTRY", "OTHER"],
  subregionTiers: ["CITY"],
  regionLabel: "County",
  editorLabel: "County Editor",
  orgSealUrl: "/site-assets/org-seal.svg",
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

  it("renders BPMC navigation with RPSL seal and hides desktop and mobile Donate buttons", () => {
    render(
      <MemoryRouter initialEntries={["/"]}>
        <Navigation />
      </MemoryRouter>,
    );
    const seal = screen.getByRole("img", { name: "Royal Philatelic Society London" });
    expect(seal.getAttribute("src")).toBe("/site-assets/org-seal.svg");
    screen.getByRole("link", { name: "BPMC home" });
    expect(screen.queryByRole("link", { name: "Donate" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(screen.queryByRole("link", { name: "Donate" })).toBeNull();
    expect(document.body.textContent).not.toMatch(/APMC|USPCS|PayPal|hellowoco/i);
  });

  it("hides SupportApmc completely when donateUrl is null", () => {
    const { container } = render(<SupportApmc />);
    expect(container.innerHTML).toBe("");
  });

  it("renders BPMC Footer and About page with no APMC, USPCS, PayPal, or CC BY leakage", () => {
    render(
      <MemoryRouter initialEntries={["/about"]}>
        <About />
      </MemoryRouter>,
    );
    screen.getByRole("heading", { name: "About the BPMC" });
    expect(
      screen.getByRole("link", { name: "Royal Philatelic Society London" }).getAttribute("href"),
    ).toBe("https://www.rpsl.org.uk/");
    screen.getByText(/Test site/);
    expect(screen.queryByRole("heading", { name: /Support/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Donate/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/APMC|USPCS|PayPal|CC BY|hellowoco/i);
  });

  it("renders BPMC Footer rights statement without Donate link", () => {
    render(
      <MemoryRouter>
        <Footer />
      </MemoryRouter>,
    );
    screen.getByText(/About BPMC/);
    screen.getByText(/Catalog licensing and reuse terms are being finalized/);
    expect(screen.queryByRole("link", { name: "Donate" })).toBeNull();
  });
});
