/**
 * Reads the per-field messages the shared client keeps on a rejected request
 * (lib/api.ts accountError), and sorts them into the ones a form has a field
 * for and the ones it does not (Trello T136).
 */

/** Server field name -> first message, or an empty object when the answer named no field. */
export function serverFieldErrorsOf(err: unknown): Record<string, string> {
  const fields = (err as { fieldErrors?: unknown } | null)?.fieldErrors;
  if (!fields || typeof fields !== "object") return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields as Record<string, unknown>)) {
    if (typeof value === "string" && value) out[key] = value;
  }
  return out;
}

/**
 * Splits server field messages by a form's own field names. `known` maps a
 * server field to the form's key for it; a message about any other field is
 * returned in `unknown` so it is still shown, as a sentence, and never
 * dropped. The server's own field name is left out of it: "reference_work_details"
 * means nothing to the person filling in the form.
 */
export function sortServerFieldErrors<K extends string>(
  err: unknown,
  known: Readonly<Record<string, K>>,
): { mapped: Partial<Record<K, string>>; unknown: string[] } {
  const mapped: Partial<Record<K, string>> = {};
  const unknown: string[] = [];
  for (const [serverField, message] of Object.entries(serverFieldErrorsOf(err))) {
    const formKey = known[serverField];
    if (formKey) mapped[formKey] = message;
    else unknown.push(message);
  }
  return { mapped, unknown };
}
