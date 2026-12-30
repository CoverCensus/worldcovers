import type { MouseEvent } from "react";

/** The id every page puts on its <main> element, so the skip link can find it. */
export const MAIN_CONTENT_ID = "main-content";

/**
 * Finds where the page content starts: the element with MAIN_CONTENT_ID, else the first <main>,
 * else the page title (<h1>) for a page that has no <main> yet.
 */
function findMainContent(): HTMLElement | null {
  return (
    document.getElementById(MAIN_CONTENT_ID) ??
    document.querySelector<HTMLElement>("main") ??
    document.querySelector<HTMLElement>("h1")
  );
}

/**
 * "Skip to main content" (WCAG 2.4.1 Bypass Blocks). Rendered once, first in the app, so it is
 * the first Tab stop on every page. Hidden until it has keyboard focus.
 *
 * The click is handled in code rather than left to the "#main-content" fragment: a fragment
 * change would go through the router (and ScrollToTop), and moving focus is what a keyboard or
 * screen-reader user needs, not only scrolling.
 */
export function SkipLink() {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    const target = findMainContent();
    if (!target) return;
    event.preventDefault();
    // tabindex -1 lets a non-interactive element take focus from script without adding a Tab stop.
    if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
    target.focus();
  };

  return (
    <a
      href={`#${MAIN_CONTENT_ID}`}
      onClick={handleClick}
      className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-primary focus:px-4 focus:py-3 focus:text-base focus:font-semibold focus:text-primary-foreground focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
    >
      Skip to main content
    </a>
  );
}
