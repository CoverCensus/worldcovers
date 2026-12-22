/**
 * The control inside `el` that keyboard focus should land on, for a form's
 * "go to this field" links (Trello T136). A custom checkbox keeps a hidden
 * native input for form posts (aria-hidden, tabindex -1); a date group's first
 * such input used to be picked, so focus went nowhere a person could see.
 */
const FIELD_SELECTOR = [
  'input:not([disabled]):not([type="hidden"]):not([aria-hidden="true"]):not([tabindex="-1"])',
  "textarea:not([disabled])",
  "select:not([disabled]):not([aria-hidden='true'])",
  "[role='combobox']:not([disabled])",
].join(", ");

export function focusTargetWithin(el: HTMLElement): HTMLElement {
  if (el.matches(FIELD_SELECTOR)) return el;
  const field = el.querySelector<HTMLElement>(FIELD_SELECTOR);
  if (field) return field;
  return el.querySelector<HTMLElement>("button:not([disabled]), [tabindex]:not([tabindex='-1'])") ?? el;
}
