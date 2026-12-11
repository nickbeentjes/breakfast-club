/**
 * Fixed-window rate limiter held in an in-memory Map.
 *
 * READ THIS BEFORE RELYING ON IT. The state lives in one Worker isolate:
 *   - it is lost whenever Cloudflare recycles the isolate (deploys, idle
 *     eviction, memory pressure), which resets every counter;
 *   - it is not shared between isolates or between Cloudflare locations, so a
 *     client whose requests land on N isolates gets up to N times the limit;
 *   - a fixed window allows up to 2x the limit across a window boundary;
 *   - when the map is full the oldest key is evicted, so a flood of distinct
 *     keys can push a live counter out early.
 * It is a best-effort brake on casual abuse and token guessing, not a
 * guarantee. For a hard limit use Cloudflare's Rate Limiting binding or WAF
 * rate-limiting rules, or keep the counters in a Durable Object.
 */
export interface RateLimitResult {
  allowed: boolean;
  /** Whole seconds until the current window ends (at least 1). */
  retryAfterSeconds: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

export const DEFAULT_MAX_KEYS = 5000;

export class FixedWindowLimiter {
  private readonly buckets = new Map<string, Bucket>();

  constructor(private readonly maxKeys: number = DEFAULT_MAX_KEYS) {}

  /** Count one request against `key` and report whether it is within `max`. */
  hit(key: string, max: number, windowMs: number, now: number): RateLimitResult {
    let bucket = this.buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      this.buckets.delete(key);
      this.makeRoom(now);
      bucket = { count: 0, resetAt: now + windowMs };
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;
    return {
      allowed: bucket.count <= max,
      retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    };
  }

  get size(): number {
    return this.buckets.size;
  }

  /** Keep the map below maxKeys: drop expired buckets, then the oldest ones. */
  private makeRoom(now: number): void {
    if (this.buckets.size < this.maxKeys) return;
    for (const [key, bucket] of this.buckets) {
      if (now >= bucket.resetAt) this.buckets.delete(key);
    }
    // Map iterates in insertion order, so the first key is the oldest window.
    for (const key of this.buckets.keys()) {
      if (this.buckets.size < this.maxKeys) break;
      this.buckets.delete(key);
    }
  }
}
