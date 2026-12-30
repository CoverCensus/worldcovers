import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { setPageTitle, setRouteTitle, titleForPath } from "@/lib/pageTitle";

/**
 * T133: sets the browser tab title from the address on every page change. Rendered once, in
 * App.tsx. Renders nothing. See lib/pageTitle.ts for the table of titles.
 */
export function RouteTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    setRouteTitle(titleForPath(pathname));
  }, [pathname]);
  return null;
}

/**
 * T133: lets a page name itself once it knows more than its address does, for example
 * `<PageTitle title={`${town} - Marking`} />`. Renders nothing. While it is on screen with a
 * title, that title replaces the route's; when it leaves (or the title is empty, as while
 * loading) the route's title is back.
 */
export function PageTitle({ title }: { title: string | null | undefined }) {
  useEffect(() => {
    if (!title) return undefined;
    setPageTitle(title);
    return () => setPageTitle(null);
  }, [title]);
  return null;
}
