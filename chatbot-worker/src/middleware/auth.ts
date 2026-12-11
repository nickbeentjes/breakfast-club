import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../types.js";
import { FORBIDDEN_PROJECTIONS, getProjection } from "../lib/projections.js";

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** Compare two equal-length digests without returning at the first difference. */
function digestsEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

/** TOKEN_MAP must be a JSON object of string -> string. Returns null if not. */
export function parseTokenMap(raw: string | undefined): Record<string, string> | null {
  if (raw === undefined || raw.trim() === "") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  for (const value of Object.values(parsed)) {
    if (typeof value !== "string") return null;
  }
  return parsed as Record<string, string>;
}

/**
 * Bearer-token auth. Fails closed at every step:
 *   - no/malformed Authorization header, or unknown token -> 401
 *   - token mapped to "personal"/"owner", or to a projection this worker does
 *     not define -> 403
 *   - TOKEN_MAP unset -> every request is 401; TOKEN_MAP malformed -> 500
 *
 * The token is read from the Authorization header only. Query-string tokens
 * are not accepted because URLs end up in logs, history and Referer headers.
 *
 * Matching hashes the presented token and every configured token with
 * SHA-256 and compares the digests over their full length, visiting every
 * entry. That removes the early-exit of a plain string compare; it is not a
 * formally verified constant-time implementation (timing still depends on the
 * number of configured tokens and on the JS engine).
 */
export const authMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  const tokenMap = parseTokenMap(c.env.TOKEN_MAP);
  if (tokenMap === null) {
    console.error("auth: TOKEN_MAP is not a JSON object of string values");
    return c.json({ error: "Server configuration error" }, 500);
  }

  const match = /^Bearer ([^\s]+)$/i.exec(c.req.header("Authorization") ?? "");
  if (!match) {
    return c.json({ error: "Missing bearer token" }, 401, { "WWW-Authenticate": "Bearer" });
  }

  const presented = await sha256(match[1]);
  let projectionName: string | undefined;
  for (const [candidate, projection] of Object.entries(tokenMap)) {
    if (candidate.length === 0) continue; // an empty key can never be presented
    if (digestsEqual(presented, await sha256(candidate))) projectionName = projection;
  }
  if (projectionName === undefined) {
    return c.json({ error: "Invalid token" }, 401, { "WWW-Authenticate": "Bearer" });
  }

  // NEVER serve "owner" or "personal" - locked decision - and never serve a
  // projection name this worker has no definition for.
  if (FORBIDDEN_PROJECTIONS.includes(projectionName) || !getProjection(projectionName)) {
    console.error("auth: blocked - token is mapped to a forbidden or unknown projection");
    return c.json({ error: "Invalid token configuration" }, 403);
  }

  c.set("projectionName", projectionName);
  c.set("tokenId", toHex(presented));
  return next();
});
