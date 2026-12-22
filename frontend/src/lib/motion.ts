/**
 * T133: "reduce motion" for code that scrolls by script.
 *
 * The stylesheet's prefers-reduced-motion block (src/index.css) covers CSS animations and
 * transitions. A script call such as `el.scrollIntoView({ behavior: "smooth" })` asks for smooth
 * scrolling outright, which a CSS rule cannot take back, so the call site asks here instead.
 */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** "smooth" normally; "auto" (jump there at once) when the person has asked for less motion. */
export function scrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? "auto" : "smooth";
}
