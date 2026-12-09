/**
 * Props for a button while actions are running (Trello T136).
 *
 * The button whose own action is running must not become `disabled`: a
 * disabled button drops keyboard focus in some browsers, and its new label
 * ("Rejecting...") is then never read out. It is marked `aria-disabled` and
 * `aria-busy` instead and stays focusable; the caller's handler ignores a
 * press while its action runs. Every other button is plainly disabled.
 */
export function workingButtonProps(
  working: boolean,
  blocked: boolean,
): { disabled: boolean; "aria-disabled": true | undefined; "aria-busy": true | undefined } {
  return {
    disabled: blocked && !working,
    "aria-disabled": working || undefined,
    "aria-busy": working || undefined,
  };
}
