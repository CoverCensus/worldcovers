/**
 * The HTTP status of a failed request, or undefined when there was no answer at all (offline,
 * timed out). The shared client (lib/api.ts) rejects with a plain Error carrying `status`; a
 * raw axios error carries it under `response`.
 */
export function httpStatusOf(err: unknown): number | undefined {
  const failure = err as { status?: unknown; response?: { status?: unknown } } | null;
  const status = failure?.status ?? failure?.response?.status;
  return typeof status === "number" ? status : undefined;
}
