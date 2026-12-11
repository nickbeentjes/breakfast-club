import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { appendAuditEntry, type AuditOctokit } from "./audit.js";
import { makeEnv, spyOnConsole } from "../testing/helpers.js";

const env = makeEnv();

function makeOctokit(opts: {
  existing?: { content: string; sha: string };
  getContentStatus?: number;
  writeStatus?: number;
}) {
  const getContent = mock.fn(async (_params: unknown) => {
    if (!opts.existing) {
      throw Object.assign(new Error("get failed"), { status: opts.getContentStatus ?? 404 });
    }
    return { data: { content: btoa(opts.existing.content), sha: opts.existing.sha } };
  });
  const createOrUpdateFileContents = mock.fn(async (_params: Record<string, unknown>) => {
    if (opts.writeStatus) {
      throw Object.assign(new Error("write failed"), { status: opts.writeStatus });
    }
    return { data: {} };
  });
  const octokit = { repos: { getContent, createOrUpdateFileContents } } as unknown as AuditOctokit;
  const written = () => {
    const args = createOrUpdateFileContents.mock.calls[0].arguments[0];
    return { args, text: atob(args.content as string) };
  };
  return { octokit, getContent, createOrUpdateFileContents, written };
}

describe("appendAuditEntry", () => {
  it("creates the file when it does not exist (404)", async () => {
    const o = makeOctokit({});
    await appendAuditEntry("What is your availability?", "professional", env, o.octokit);

    assert.equal(o.createOrUpdateFileContents.mock.calls.length, 1);
    const { args } = o.written();
    assert.equal(args.sha, undefined);
    assert.equal(args.owner, "test-owner");
    assert.equal(args.repo, "test-repo");
    assert.equal(args.path, "audit/recruiter-queries.jsonl");
  });

  it("appends to an existing file and passes its SHA", async () => {
    const existing = '{"timestamp":"2026-01-01T00:00:00.000Z","projection":"professional"}\n';
    const o = makeOctokit({ existing: { content: existing, sha: "abc123sha" } });
    await appendAuditEntry("What stack do you use?", "professional", env, o.octokit);

    const { args, text } = o.written();
    assert.equal(args.sha, "abc123sha");
    assert.ok(text.startsWith(existing));
    assert.equal(text.trimEnd().split("\n").length, 2);
  });

  it("entry is exactly {timestamp, projection, query_hash, hash_alg} with no message text", async () => {
    const o = makeOctokit({});
    const query = "Tell me about the zebra-crossing project, please.";
    await appendAuditEntry(query, "professional", env, o.octokit);

    const { args, text } = o.written();
    const entry = JSON.parse(text.trim());
    assert.deepEqual(Object.keys(entry).sort(), ["hash_alg", "projection", "query_hash", "timestamp"]);
    assert.equal(entry.projection, "professional");
    assert.equal(entry.hash_alg, "sha256");
    assert.equal(entry.query_hash, createHash("sha256").update(query).digest("hex"));
    assert.ok(!Number.isNaN(Date.parse(entry.timestamp)));

    // Nothing sent to GitHub (file content or commit message) contains query text.
    for (const fragment of ["zebra", "Tell me", query.slice(0, 20)]) {
      assert.ok(!text.includes(fragment));
      assert.ok(!JSON.stringify(args).includes(fragment));
    }
  });

  it("uses HMAC-SHA256 when AUDIT_HMAC_KEY is set", async () => {
    const o = makeOctokit({});
    const query = "Any query";
    await appendAuditEntry(query, "public", makeEnv({ AUDIT_HMAC_KEY: "test-hmac-key" }), o.octokit);

    const entry = JSON.parse(o.written().text.trim());
    assert.equal(entry.hash_alg, "hmac-sha256");
    assert.equal(entry.query_hash, createHmac("sha256", "test-hmac-key").update(query).digest("hex"));
  });

  it("does not write when reading the existing file fails with a non-404 error", async () => {
    const spy = spyOnConsole();
    try {
      const o = makeOctokit({ getContentStatus: 500 });
      await appendAuditEntry("Any query", "public", env, o.octokit);
      assert.equal(o.createOrUpdateFileContents.mock.calls.length, 0);
    } finally {
      spy.restore();
    }
  });

  it("skips without calling GitHub when the repo is not configured", async () => {
    const spy = spyOnConsole();
    try {
      const o = makeOctokit({});
      await appendAuditEntry("Any query", "public", makeEnv({ GITHUB_OWNER: undefined }), o.octokit);
      assert.equal(o.getContent.mock.calls.length, 0);
      assert.equal(o.createOrUpdateFileContents.mock.calls.length, 0);
    } finally {
      spy.restore();
    }
  });

  it("swallows a write failure (409 conflict) and logs neither query nor token", async () => {
    const spy = spyOnConsole();
    try {
      const o = makeOctokit({ writeStatus: 409 });
      const query = "a very distinctive audit question";
      await assert.doesNotReject(() => appendAuditEntry(query, "public", env, o.octokit));
      const logged = spy.output();
      assert.match(logged, /audit: write failed/);
      assert.ok(!logged.includes("distinctive"));
      assert.ok(!logged.includes("test-github-token"));
    } finally {
      spy.restore();
    }
  });
});
