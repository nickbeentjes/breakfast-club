import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../types.js";

const ALLOW_METHODS = "POST, OPTIONS";
const ALLOW_HEADERS = "Authorization, Content-Type";

/** Split ALLOWED_ORIGINS into exact origins. No wildcard or pattern support. */
export function parseAllowedOrigins(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
}

/**
 * CORS with an exact-match allow-list from ALLOWED_ORIGINS.
 *
 * Unset or empty means no cross-origin access: no Access-Control-* headers
 * are ever sent, so browsers refuse to expose responses to other origins and
 * fail the preflight that an Authorization header triggers. Same-origin
 * requests from the bundled UI do not need CORS and are unaffected.
 *
 * CORS is enforced by browsers. It does not stop non-browser clients; the
 * bearer token does that.
 */
export const corsMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const origin = c.req.header("Origin");
  const allowed =
    origin !== undefined && parseAllowedOrigins(c.env.ALLOWED_ORIGINS).includes(origin);

  const isPreflight =
    c.req.method === "OPTIONS" && c.req.header("Access-Control-Request-Method") !== undefined;
  if (isPreflight) {
    const headers: Record<string, string> = { Vary: "Origin" };
    if (allowed) {
      headers["Access-Control-Allow-Origin"] = origin;
      headers["Access-Control-Allow-Methods"] = ALLOW_METHODS;
      headers["Access-Control-Allow-Headers"] = ALLOW_HEADERS;
      headers["Access-Control-Max-Age"] = "600";
    }
    return c.body(null, 204, headers);
  }

  await next();
  c.header("Vary", "Origin", { append: true });
  if (allowed) c.header("Access-Control-Allow-Origin", origin);
  return undefined;
});
