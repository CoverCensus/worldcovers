import * as React from "react";

/**
 * T133: where focus goes back to when a dialog closes.
 *
 * Radix returns focus to a <DialogTrigger>. Most dialogs in this app have none: they are opened
 * from state (`<Dialog open={...}>`), so on close Radix focused nothing and a keyboard user was
 * dropped at the top of the page (WAI-ARIA dialog pattern: focus returns to the element that
 * opened the dialog, https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/).
 *
 * The fix lives here once, for ui/dialog.tsx and ui/alert-dialog.tsx, instead of in each of the
 * 16 call sites.
 */

/**
 * The control to return to, given what had focus when the dialog opened.
 *
 * A dialog opened from a menu row cannot return to that row: the menu closes and the row leaves
 * the page. Radix labels a menu by its trigger (aria-labelledby), so return to that button.
 */
export function resolveOpener(active: Element | null): HTMLElement | null {
  if (!(active instanceof HTMLElement) || active === document.body) return null;
  const menu = active.closest('[role="menu"]');
  const triggerId = menu?.getAttribute("aria-labelledby");
  const trigger = triggerId ? document.getElementById(triggerId) : null;
  return trigger ?? active;
}

/**
 * Call from a component that is mounted only while the dialog is open (inside the Radix
 * Portal), and pass the result as `onCloseAutoFocus`.
 *
 * The opener is read during the first render, before Radix or an `autoFocus` field moves focus
 * into the dialog. On close:
 * 1. the caller's own `onCloseAutoFocus` runs first, and if it called `preventDefault()` it has
 *    dealt with focus and nothing more happens here;
 * 2. otherwise focus returns to the opener when it is still on the page;
 * 3. otherwise Radix's default applies (its trigger, when the dialog has one).
 */
export function useReturnFocus(
  onCloseAutoFocus?: (event: Event) => void,
): (event: Event) => void {
  const [opener] = React.useState(() => resolveOpener(document.activeElement));
  return (event) => {
    onCloseAutoFocus?.(event);
    if (event.defaultPrevented) return;
    if (opener?.isConnected) {
      event.preventDefault();
      opener.focus();
    }
  };
}
