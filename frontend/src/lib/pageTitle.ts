/**
 * T133: the browser tab title, one per page (WCAG 2.4.2 Page Titled, level A).
 *
 * Every page used to carry the same title, set once from the site brand, so tabs, bookmarks, the
 * Back menu and a screen reader's first words could not tell a Marking from the search list.
 *
 * The title is "<Page> - <Site name>", page first, because a tab strip and a screen reader both
 * give the start of the title. The home page keeps the full site title.
 *
 * Three sources feed one writer, so they cannot overwrite each other out of order:
 * - the site brand (lib/siteTheme.ts, from the server bootstrap or GET /api/v2/site/);
 * - the route (components/PageTitle.tsx <RouteTitle />, from ROUTE_TITLES below);
 * - a page that knows more once its data has loaded (<PageTitle title="..." />), for example
 *   the town of a Marking. It wins over the route while that page is on screen.
 *
 * No library: document.title is a plain property
 * (https://developer.mozilla.org/en-US/docs/Web/API/Document/title).
 */
import { matchPath } from "react-router-dom";
import { DEFAULT_SITE_BRAND, type SiteBrand } from "@/services/site";

type SiteTitle = Pick<SiteBrand, "appName" | "appLongName">;
type RouteParams = Record<string, string | undefined>;
type RouteTitleSource = string | ((params: RouteParams) => string);

/**
 * Route patterns as in App.tsx, most specific first; the first match wins. "" means the home
 * page, which shows the site title alone. A new route added to App.tsx needs a line here; until
 * it has one it reads NOT_FOUND_TITLE, which the test for this table would show.
 */
export const ROUTE_TITLES: ReadonlyArray<readonly [pattern: string, title: RouteTitleSource]> = [
  ["/", ""],
  ["/search", "Catalog Search"],
  ["/record/:id/cover/new", "Add a cover"],
  ["/record/:id/cover/:coverId/edit", "Edit cover"],
  ["/record/:id/cover/:coverId", "Cover"],
  ["/record/:id", "Marking"],
  ["/covers/:coverId/edit", "Edit cover"],
  ["/covers/:coverId", "Cover"],
  ["/submission/:id", (params) => `Submission #${params.id ?? ""}`.trim()],
  ["/contribution/:id", (params) => `Submission #${params.id ?? ""}`.trim()],
  ["/contribute", "Submit New Marking"],
  ["/edit/:id", "Edit a marking"],
  ["/dashboard", "Dashboard"],
  ["/auth", "Sign in"],
  ["/verify-email", "Verify your email"],
  ["/reset-password", "Reset your password"],
  ["/editors", "Editors"],
  ["/reference-works", "Reference Works"],
  ["/about", "About"],
  ["/help", "Help"],
  ["/help/:docSlug", "Help"],
  ["/acknowledgements", "Acknowledgements"],
  ["/admin/collections", "Collection Administration"],
  ["/post-office/:id", "Post office"],
];

export const NOT_FOUND_TITLE = "Page not found";

/** The page part of the title for a pathname: "" for the home page. */
export function titleForPath(pathname: string): string {
  for (const [pattern, title] of ROUTE_TITLES) {
    const match = matchPath({ path: pattern, end: true }, pathname);
    if (match) return typeof title === "function" ? title(match.params) : title;
  }
  return NOT_FOUND_TITLE;
}

export function formatDocumentTitle(page: string | null, site: SiteTitle): string {
  const trimmed = page?.trim();
  return trimmed ? `${trimmed} - ${site.appName}` : `${site.appName} - ${site.appLongName}`;
}

let siteTitle: SiteTitle = DEFAULT_SITE_BRAND;
let routeTitle: string | null = null;
let pageTitle: string | null = null;

function write(): void {
  document.title = formatDocumentTitle(pageTitle ?? routeTitle, siteTitle);
}

/** The site name, known at startup or when GET /site/ answers. Keeps the page part. */
export function setSiteTitle(site: SiteTitle): void {
  siteTitle = { appName: site.appName, appLongName: site.appLongName };
  write();
}

/** The title that follows from the address alone. */
export function setRouteTitle(title: string | null): void {
  routeTitle = title;
  write();
}

/** A page's own title from its loaded data; null hands the title back to the route. */
export function setPageTitle(title: string | null): void {
  pageTitle = title?.trim() ? title : null;
  write();
}

/** Tests only: forget everything set so far (module state outlives a test). */
export function resetDocumentTitleState(): void {
  siteTitle = DEFAULT_SITE_BRAND;
  routeTitle = null;
  pageTitle = null;
}
