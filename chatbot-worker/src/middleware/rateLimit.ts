import { createMiddleware } from "hono/factory";
import type { Context } from "hono";
import type { AppEnv } from "../types.js";
import type { FixedWindowLimiter } from "../lib/rateLimit.js";
import { positiveInt } from "../lib/log.js";

export const DEFAULT_RATE_LIMIT_MAX = 20;
export const DEFAULT_RATE_LIMIT_WINDOW_SECONDS = 60;

/**
 * Apply the shared limiter to a key derived from the request. See
 * lib/rateLimit.ts for what this limiter does and does not guarantee.
 */
export function rateLimit(
  limiter: FixedWindowLimiter,
  now: () => number,
  keyOf: (c: Context<AppEnv>) => string
) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const max = positiveInt(c.env.RATE_LIMIT_MAX, DEFAULT_RATE_LIMIT_MAX);
    const windowSeconds = positiveInt(
      c.env.RATE_LIMIT_WINDOW_SECONDS,
      DEFAULT_RATE_LIMIT_WINDOW_SECONDS
    );
    const result = limiter.hit(keyOf(c), max, windowSeconds * 1000, now());
    if (!result.allowed) {
      return c.json({ error: "Too many requests" }, 429, {
        "Retry-After": String(result.retryAfterSeconds),
      });
    }
    return next();
  });
}

/**
 * Cloudflare sets CF-Connecting-IP at the edge and overwrites any value the
 * client sends. Outside Cloudflare (local dev, tests) the header is absent or
 * client-controlled; requests without it share the single key "ip:unknown".
 */
export const ipKey = (c: Context<AppEnv>): string =>
  `ip:${c.req.header("CF-Connecting-IP") ?? "unknown"}`;

export const tokenKey = (c: Context<AppEnv>): string => `tok:${c.get("tokenId")}`;
