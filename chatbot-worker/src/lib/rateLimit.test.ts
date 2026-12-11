import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { FixedWindowLimiter } from "./rateLimit.js";

describe("FixedWindowLimiter", () => {
  test("allows max hits per window, then blocks with the time left", () => {
    const limiter = new FixedWindowLimiter();
    for (let i = 0; i < 3; i++) assert.equal(limiter.hit("k", 3, 60_000, 1000 + i).allowed, true);
    assert.deepEqual(limiter.hit("k", 3, 60_000, 31_000), { allowed: false, retryAfterSeconds: 30 });
  });

  test("a new window starts once the old one ends", () => {
    const limiter = new FixedWindowLimiter();
    limiter.hit("k", 1, 60_000, 0);
    assert.equal(limiter.hit("k", 1, 60_000, 59_999).allowed, false);
    assert.equal(limiter.hit("k", 1, 60_000, 60_000).allowed, true);
  });

  test("keys are independent", () => {
    const limiter = new FixedWindowLimiter();
    limiter.hit("a", 1, 60_000, 0);
    assert.equal(limiter.hit("a", 1, 60_000, 1).allowed, false);
    assert.equal(limiter.hit("b", 1, 60_000, 1).allowed, true);
  });

  test("size never exceeds maxKeys; expired keys go first, then the oldest", () => {
    const limiter = new FixedWindowLimiter(3);
    limiter.hit("old", 1, 1_000, 0); // expires at 1000
    limiter.hit("a", 1, 60_000, 10);
    limiter.hit("b", 1, 60_000, 20);
    limiter.hit("c", 1, 60_000, 2_000); // evicts expired "old"
    assert.equal(limiter.size, 3);
    assert.equal(limiter.hit("a", 1, 60_000, 2_001).allowed, false, "live key a survived");

    limiter.hit("d", 1, 60_000, 2_002); // nothing expired: evicts oldest live key "a"
    assert.equal(limiter.size, 3);
    for (let i = 0; i < 100; i++) limiter.hit(`flood-${i}`, 1, 60_000, 3_000);
    assert.equal(limiter.size, 3);
    // Documented weakness: the evicted key's counter is gone.
    assert.equal(limiter.hit("a", 1, 60_000, 3_001).allowed, true);
  });
});
