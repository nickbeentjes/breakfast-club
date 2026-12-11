/**
 * Reduce an unknown error to a short label that is safe to log.
 *
 * Error messages from upstream SDKs can echo request content (the user's
 * message) or connection strings, so only the error class name and, when
 * present, a numeric HTTP status are kept.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? `${error.name} status=${status}` : error.name;
}

/** Parse a positive integer env var, falling back to a default on anything else. */
export function positiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return fallback;
  const n = Number(raw.trim());
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}
