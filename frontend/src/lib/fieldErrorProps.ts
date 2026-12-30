/**
 * Ties a form field to the error shown under it (WCAG 1.3.1, 3.3.1, 4.1.2), so
 * a screen reader announces "invalid" and reads the message when the field gets
 * focus, not only sighted users who see the red text.
 *
 * Spread the result on the input (or the button of a custom select) and render
 * the message with <FieldError fieldId=... /> so the ids match.
 */

/** The id of the error message for the field whose id is `fieldId`. */
export function fieldErrorId(fieldId: string): string {
  return `${fieldId}-error`;
}

/**
 * `aria-invalid` while there is an error, and `aria-describedby` naming the
 * error plus any hint ids. Pass a hint id only while that hint is on the page
 * (a falsy value is skipped), so the field never points at a missing element.
 */
export function fieldErrorProps(
  fieldId: string,
  error: string | null | undefined,
  ...hintIds: Array<string | false | null | undefined>
): { "aria-invalid": true | undefined; "aria-describedby": string | undefined } {
  const ids = [error ? fieldErrorId(fieldId) : null, ...hintIds].filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );
  return {
    "aria-invalid": error ? true : undefined,
    "aria-describedby": ids.length > 0 ? ids.join(" ") : undefined,
  };
}
