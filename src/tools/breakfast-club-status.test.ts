import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { healthCheckUrl } from "./breakfast-club-status.js";

describe("healthCheckUrl", () => {
  it("appends /health to the base URL, with or without a trailing slash", () => {
    assert.equal(healthCheckUrl("https://worker.example"), "https://worker.example/health");
    assert.equal(healthCheckUrl("https://worker.example/"), "https://worker.example/health");
    assert.equal(healthCheckUrl("http://localhost:8787/api/"), "http://localhost:8787/api/health");
  });

  it("drops query string and fragment", () => {
    assert.equal(healthCheckUrl("https://worker.example/?a=1#x"), "https://worker.example/health");
  });

  it("rejects non-http schemes and malformed URLs", () => {
    assert.throws(() => healthCheckUrl("file:///etc/hosts"), /unsupported URL scheme/);
    assert.throws(() => healthCheckUrl("not a url"));
  });
});
