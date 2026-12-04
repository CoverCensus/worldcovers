/**
 * Active site identity and public branding: GET /site/ (Trello T84, T125).
 *
 * One SPA bundle is deployed across APMC and BPMC hosts, so the backend tells
 * the frontend which site it is serving (hostname, role, optional production
 * URL, branding, copy, asset URLs, and Region tiers). ServeSPAView also embeds
 * the same public payload on window.__WOCO_SITE__ so initial paint never
 * flashes another society's branding. Unknown or failed answers never enable
 * local signup.
 */
import apiClient from "@/lib/api";
import heroImage from "@/assets/hero-cover.jpg";
import sealImage from "@/assets/uspcs-seal.png";
import {
  APP_LONG_NAME,
  APP_NAME,
  CONTACT_EMAIL,
  DONATE_URL,
  ORG_NAME,
  ORG_URL,
} from "@/constants/brand";

export type SiteRole = "production" | "staging";

export type RateUnitPosition = "prefix" | "suffix";

export interface RateUnit {
  name: string;
  singular: string;
  symbol: string;
  position: RateUnitPosition;
  space: boolean;
}

export interface SiteBrand {
  siteCode: string;
  appName: string;
  appLongName: string;
  orgName: string;
  orgUrl: string | null;
  contactEmail: string;
  defaultReferenceCode: string;
  donateUrl: string | null;
  rightsStatement: string;
  aboutSummary: string;
  homeSubtitle: string;
  searchSubtitle: string;
  primaryRegionTiers: string[];
  subregionTiers: string[];
  regionLabel: string;
  editorLabel: string;
  rateUnit: RateUnit;
  orgSealUrl: string | null;
  heroImageUrl: string | null;
}

export interface SiteInfo extends SiteBrand {
  hostname: string;
  role: SiteRole;
  isProduction: boolean;
  /** Production origin without a trailing slash, e.g. "https://hellowoco.app", or null when none exists yet. */
  productionUrl: string | null;
  /** Production host for prose, e.g. "hellowoco.app", or null when none exists yet. */
  productionHost: string | null;
}

export interface SiteApiResponse {
  hostname?: unknown;
  role?: unknown;
  production_url?: unknown;
  site_code?: unknown;
  app_name?: unknown;
  app_long_name?: unknown;
  org_name?: unknown;
  org_url?: unknown;
  contact_email?: unknown;
  default_reference_code?: unknown;
  donate_url?: unknown;
  rights_statement?: unknown;
  about_summary?: unknown;
  home_subtitle?: unknown;
  search_subtitle?: unknown;
  primary_region_tiers?: unknown;
  subregion_tiers?: unknown;
  region_label?: unknown;
  editor_label?: unknown;
  rate_unit?: unknown;
  org_seal_url?: unknown;
  hero_image_url?: unknown;
}

export const DEFAULT_SITE_BRAND: SiteBrand = {
  siteCode: "apmc",
  appName: APP_NAME,
  appLongName: APP_LONG_NAME,
  orgName: ORG_NAME,
  orgUrl: ORG_URL,
  contactEmail: CONTACT_EMAIL,
  defaultReferenceCode: "APMC",
  donateUrl: DONATE_URL,
  rightsStatement: "All catalog data is freely available under CC BY 4.0.",
  aboutSummary:
    "A nonprofit, open-access philatelic database cataloging historical American postal markings and covers for researchers and collectors worldwide.",
  homeSubtitle:
    "Explore historical postal markings from across America. A comprehensive, open-access archive for researchers, collectors, and philatelic enthusiasts.",
  searchSubtitle:
    "Search and filter through our comprehensive collection of American stampless postal markings.",
  primaryRegionTiers: ["STATE", "TERRITORY", "DISTRICT"],
  subregionTiers: ["COUNTY", "CITY"],
  regionLabel: "State",
  editorLabel: "State Editor",
  rateUnit: {
    name: "cents",
    singular: "cent",
    symbol: "\u00a2",
    position: "suffix",
    space: false,
  },
  orgSealUrl: sealImage,
  heroImageUrl: heroImage,
};

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function nonEmptyOr(v: unknown, fallback: string): string {
  const cleaned = text(v);
  return cleaned || fallback;
}

function safeHttpUrl(v: unknown): string | null {
  const cleaned = text(v);
  if (!cleaned) return null;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function safeAssetUrl(v: unknown): string | null {
  const cleaned = text(v);
  if (!cleaned) return null;
  return /^\/site-assets\/[A-Za-z0-9._-]+$/.test(cleaned) ? cleaned : null;
}

function stringList(v: unknown, fallback: string[]): string[] {
  if (!Array.isArray(v)) return fallback;
  const items = v.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  return items;
}

function parseRateUnit(v: unknown, fallback: RateUnit): RateUnit {
  if (!v || typeof v !== "object") return fallback;
  const raw = v as Record<string, unknown>;
  const name = text(raw.name);
  const singular = text(raw.singular);
  const symbol = text(raw.symbol);
  const position = raw.position === "prefix" || raw.position === "suffix" ? raw.position : null;
  const space = typeof raw.space === "boolean" ? raw.space : null;
  if (!name || !singular || !symbol || position === null || space === null) {
    return fallback;
  }
  return { name, singular, symbol, position, space };
}

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

export function mapSiteInfo(raw: SiteApiResponse): SiteInfo {
  if (raw.role !== "staging" && raw.role !== "production") {
    throw new Error("Could not confirm which site this is.");
  }
  const role: SiteRole = raw.role;

  // Only a bare http(s) origin may become the production link; empty or invalid
  // values stay null so staging sites without a production host never link to
  // another society's catalog.
  const given = text(raw.production_url).replace(/\/+$/, "");
  const productionUrl = /^https?:\/\/[^\s/]+$/i.test(given) ? given : null;

  const hasOrgUrlKey = "org_url" in raw;
  const orgUrl = hasOrgUrlKey ? safeHttpUrl(raw.org_url) : DEFAULT_SITE_BRAND.orgUrl;
  const hasDonateKey = "donate_url" in raw;
  const donateUrl = hasDonateKey ? safeHttpUrl(raw.donate_url) : null;
  const hasSealKey = "org_seal_url" in raw;
  const hasHeroKey = "hero_image_url" in raw;

  return {
    hostname: text(raw.hostname),
    role,
    isProduction: role === "production",
    productionUrl,
    productionHost: hostOf(productionUrl),
    siteCode: nonEmptyOr(raw.site_code, DEFAULT_SITE_BRAND.siteCode),
    appName: nonEmptyOr(raw.app_name, DEFAULT_SITE_BRAND.appName),
    appLongName: nonEmptyOr(raw.app_long_name, DEFAULT_SITE_BRAND.appLongName),
    orgName: nonEmptyOr(raw.org_name, DEFAULT_SITE_BRAND.orgName),
    orgUrl,
    contactEmail: nonEmptyOr(raw.contact_email, DEFAULT_SITE_BRAND.contactEmail),
    defaultReferenceCode: nonEmptyOr(
      raw.default_reference_code,
      DEFAULT_SITE_BRAND.defaultReferenceCode,
    ),
    donateUrl,
    rightsStatement: nonEmptyOr(raw.rights_statement, DEFAULT_SITE_BRAND.rightsStatement),
    aboutSummary: nonEmptyOr(raw.about_summary, DEFAULT_SITE_BRAND.aboutSummary),
    homeSubtitle: nonEmptyOr(raw.home_subtitle, DEFAULT_SITE_BRAND.homeSubtitle),
    searchSubtitle: nonEmptyOr(raw.search_subtitle, DEFAULT_SITE_BRAND.searchSubtitle),
    primaryRegionTiers: stringList(raw.primary_region_tiers, DEFAULT_SITE_BRAND.primaryRegionTiers),
    subregionTiers: stringList(raw.subregion_tiers, DEFAULT_SITE_BRAND.subregionTiers),
    regionLabel: nonEmptyOr(raw.region_label, DEFAULT_SITE_BRAND.regionLabel),
    editorLabel: nonEmptyOr(raw.editor_label, DEFAULT_SITE_BRAND.editorLabel),
    rateUnit: parseRateUnit(raw.rate_unit, DEFAULT_SITE_BRAND.rateUnit),
    orgSealUrl: hasSealKey ? safeAssetUrl(raw.org_seal_url) : DEFAULT_SITE_BRAND.orgSealUrl,
    heroImageUrl: hasHeroKey ? safeAssetUrl(raw.hero_image_url) : DEFAULT_SITE_BRAND.heroImageUrl,
  };
}

export function resolveSiteBrand(site: Partial<SiteInfo> | null | undefined): SiteBrand {
  if (!site) return DEFAULT_SITE_BRAND;
  return {
    siteCode: site.siteCode ?? DEFAULT_SITE_BRAND.siteCode,
    appName: site.appName ?? DEFAULT_SITE_BRAND.appName,
    appLongName: site.appLongName ?? DEFAULT_SITE_BRAND.appLongName,
    orgName: site.orgName ?? DEFAULT_SITE_BRAND.orgName,
    orgUrl: site.orgUrl !== undefined ? site.orgUrl : DEFAULT_SITE_BRAND.orgUrl,
    contactEmail: site.contactEmail ?? DEFAULT_SITE_BRAND.contactEmail,
    defaultReferenceCode: site.defaultReferenceCode ?? DEFAULT_SITE_BRAND.defaultReferenceCode,
    donateUrl: site.donateUrl !== undefined ? site.donateUrl : DEFAULT_SITE_BRAND.donateUrl,
    rightsStatement: site.rightsStatement ?? DEFAULT_SITE_BRAND.rightsStatement,
    aboutSummary: site.aboutSummary ?? DEFAULT_SITE_BRAND.aboutSummary,
    homeSubtitle: site.homeSubtitle ?? DEFAULT_SITE_BRAND.homeSubtitle,
    searchSubtitle: site.searchSubtitle ?? DEFAULT_SITE_BRAND.searchSubtitle,
    primaryRegionTiers: site.primaryRegionTiers ?? DEFAULT_SITE_BRAND.primaryRegionTiers,
    subregionTiers: site.subregionTiers ?? DEFAULT_SITE_BRAND.subregionTiers,
    regionLabel: site.regionLabel ?? DEFAULT_SITE_BRAND.regionLabel,
    editorLabel: site.editorLabel ?? DEFAULT_SITE_BRAND.editorLabel,
    rateUnit: site.rateUnit ?? DEFAULT_SITE_BRAND.rateUnit,
    orgSealUrl: site.orgSealUrl !== undefined ? site.orgSealUrl : DEFAULT_SITE_BRAND.orgSealUrl,
    heroImageUrl:
      site.heroImageUrl !== undefined ? site.heroImageUrl : DEFAULT_SITE_BRAND.heroImageUrl,
  };
}

export function pluralizeLabel(label: string): string {
  const cleaned = label.trim();
  if (!cleaned) return "";
  if (/[^aeiou]y$/i.test(cleaned)) {
    return `${cleaned.slice(0, -1)}ies`;
  }
  return `${cleaned}s`;
}

export function regionFieldLabel(
  brand: Pick<SiteBrand, "regionLabel" | "primaryRegionTiers">,
): string {
  if (
    brand.regionLabel === "State" &&
    brand.primaryRegionTiers.some((tier) => tier.toUpperCase() === "TERRITORY")
  ) {
    return "State/Territory";
  }
  return brand.regionLabel;
}

export function regionCoveredLabel(
  brand: Pick<SiteBrand, "regionLabel" | "primaryRegionTiers">,
): string {
  if (
    brand.regionLabel === "State" &&
    brand.primaryRegionTiers.some((tier) => tier.toUpperCase() === "TERRITORY")
  ) {
    return "States/Territories Covered";
  }
  return `${pluralizeLabel(brand.regionLabel)} Covered`;
}

export function hasSubregionCounty(
  brand: Pick<SiteBrand, "subregionTiers">,
): boolean {
  return brand.subregionTiers.some((tier) => tier.toUpperCase() === "COUNTY");
}

export function getBootstrappedSiteInfo(): SiteInfo | null {
  if (typeof window === "undefined") return null;
  const raw = (window as { __WOCO_SITE__?: unknown }).__WOCO_SITE__;
  if (!raw || typeof raw !== "object") return null;
  try {
    return mapSiteInfo(raw as SiteApiResponse);
  } catch {
    return null;
  }
}

let cached: Promise<SiteInfo> | null = null;
let lastResolvedSite: SiteInfo | null = null;

/** Synchronous read of the active site info if already resolved or bootstrapped. */
export function getActiveSiteInfo(): SiteInfo | null {
  return lastResolvedSite ?? getBootstrappedSiteInfo();
}

export function getSiteInfo(): Promise<SiteInfo> {
  if (!cached) {
    const bootstrapped = getBootstrappedSiteInfo();
    if (bootstrapped) {
      lastResolvedSite = bootstrapped;
      cached = Promise.resolve(bootstrapped);
      return cached;
    }
    // Start inside a resolved promise so that any synchronous failure of the
    // client becomes a rejection the caller already handles: a page must never
    // break because it could not learn which site it is on.
    cached = Promise.resolve()
      .then(() => apiClient.get<SiteApiResponse>("/site/"))
      .then((res) => {
        const mapped = mapSiteInfo(res.data ?? {});
        lastResolvedSite = mapped;
        return mapped;
      })
      .catch((err: unknown) => {
        cached = null;
        throw err;
      });
  }
  return cached;
}

/** Tests only: forget the shared answer. */
export function resetSiteInfoCache(): void {
  cached = null;
  lastResolvedSite = null;
}
