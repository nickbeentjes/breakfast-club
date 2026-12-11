import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatRevisionReport, readRevision, type GitRunner } from "./verify-integrity.js";

const COMMIT = "a".repeat(40);
const TREE = "b".repeat(40);

/** Fake git: answers rev-parse with the given top-level dir, and status with `status`. */
function fakeGit(topLevel: string, status = ""): GitRunner {
  return (args) => {
    if (args[0] === "rev-parse") return `${topLevel}\n${COMMIT}\n${TREE}\n`;
    if (args[0] === "status") return status;
    throw new Error(`unexpected git call: ${args.join(" ")}`);
  };
}

describe("readRevision", () => {
  const dir = tmpdir();

  it("returns commit and tree SHA for a clean checkout", () => {
    assert.deepEqual(readRevision(dir, fakeGit(dir)), {
      ok: true,
      commit: COMMIT,
      tree: TREE,
      dirty: false,
    });
  });

  it("asks git for the commit and the tree separately, in the given directory", () => {
    const calls: Array<{ args: string[]; cwd: string }> = [];
    const git: GitRunner = (args, cwd) => {
      calls.push({ args, cwd });
      return fakeGit(dir)(args, cwd);
    };
    readRevision(dir, git);
    assert.deepEqual(calls[0], {
      args: ["rev-parse", "--show-toplevel", "HEAD", "HEAD^{tree}"],
      cwd: dir,
    });
    assert.deepEqual(calls[1], { args: ["status", "--porcelain"], cwd: dir });
  });

  it("reports uncommitted changes", () => {
    const info = readRevision(dir, fakeGit(dir, " M src/index.ts\n"));
    assert.equal(info.ok && info.dirty, true);
  });

  it("refuses when the directory is nested inside some other checkout", () => {
    const nested = mkdtempSync(join(dir, "bc-nested-"));
    try {
      const info = readRevision(nested, fakeGit(dir));
      assert.equal(info.ok, false);
      assert.match(info.ok ? "" : info.reason, /not the top level/);
    } finally {
      rmSync(nested, { recursive: true, force: true });
    }
  });

  it("reports failure instead of throwing when git fails", () => {
    const info = readRevision(dir, () => {
      throw new Error("fatal: not a git repository\nmore detail");
    });
    assert.deepEqual(info, {
      ok: false,
      reason: "git could not read a revision (fatal: not a git repository)",
    });
  });

  it("rejects output that does not look like SHAs", () => {
    const info = readRevision(dir, (args) => (args[0] === "status" ? "" : `${dir}\nHEAD\nHEAD^{tree}\n`));
    assert.deepEqual(info, { ok: false, reason: "unexpected output from git rev-parse" });
  });

  it("with the real git binary, a fresh temp directory is not reported as a checkout", () => {
    const empty = mkdtempSync(join(dir, "bc-not-a-repo-"));
    try {
      assert.equal(readRevision(empty).ok, false);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});

describe("formatRevisionReport", () => {
  const timestamp = "2026-01-01T00:00:00.000Z";

  it("prints both SHAs, labelled correctly, and the clean state", () => {
    const text = formatRevisionReport({ ok: true, commit: COMMIT, tree: TREE, dirty: false }, timestamp);
    assert.match(text, new RegExp(`Commit SHA: ${COMMIT}`));
    assert.match(text, new RegExp(`Tree SHA: ${TREE}`));
    assert.match(text, /Working tree: clean/);
    assert.match(text, /Checked at: 2026-01-01T00:00:00.000Z/);
  });

  it("flags a dirty working tree", () => {
    const text = formatRevisionReport({ ok: true, commit: COMMIT, tree: TREE, dirty: true }, timestamp);
    assert.match(text, /uncommitted changes/);
  });

  it("explains an unavailable revision", () => {
    const text = formatRevisionReport({ ok: false, reason: "no git here" }, timestamp);
    assert.match(text, /Revision unavailable: no git here/);
    assert.doesNotMatch(text, /Commit SHA/);
  });

  it("always states its limits and makes no attestation claims", () => {
    for (const info of [
      { ok: true as const, commit: COMMIT, tree: TREE, dirty: false },
      { ok: false as const, reason: "x" },
    ]) {
      const text = formatRevisionReport(info, timestamp);
      assert.match(text, /does not\s+check the identity documents in MongoDB/);
      assert.match(text, /not tamper-proofing/);
      assert.doesNotMatch(text, /attestation/i);
    }
  });
});
