import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_IDENTITY_FILE, REPO_ROOT } from "../src/paths.js";
import { loadIdentityFile, resolveIdentityFile, validateIdentity } from "./lib/identity-file.js";
import { planSeed, runSeed, SECTIONS } from "./seed-mongodb.js";

/** Run a script the way the npm scripts do, with no database or API settings. */
function runScript(script: string, args: string[], extraEnv: Record<string, string> = {}) {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extraEnv };
  delete env.MONGODB_URI;
  delete env.OPENAI_API_KEY;
  if (!("IDENTITY_FILE" in extraEnv)) delete env.IDENTITY_FILE;
  return spawnSync(process.execPath, ["--import", "tsx", join("scripts", script), ...args], {
    cwd: REPO_ROOT,
    env,
    encoding: "utf8",
    timeout: 60000,
  });
}

describe("resolveIdentityFile", () => {
  it("defaults to the bundled example", () => {
    assert.equal(resolveIdentityFile([], {}, "/work"), DEFAULT_IDENTITY_FILE);
    assert.equal(resolveIdentityFile(["--dry-run"], { IDENTITY_FILE: "  " }, "/work"), DEFAULT_IDENTITY_FILE);
  });

  it("uses IDENTITY_FILE, resolved against the working directory", () => {
    assert.equal(resolveIdentityFile([], { IDENTITY_FILE: "data/me.json" }, "/work"), "/work/data/me.json");
    assert.equal(resolveIdentityFile([], { IDENTITY_FILE: "/abs/me.json" }, "/work"), "/abs/me.json");
  });

  it("prefers a positional argument over IDENTITY_FILE and skips flags", () => {
    assert.equal(
      resolveIdentityFile(["--dry-run", "arg.json"], { IDENTITY_FILE: "env.json" }, "/work"),
      "/work/arg.json"
    );
  });
});

describe("example identity file", () => {
  it("validates against the identity schema", () => {
    const result = loadIdentityFile(DEFAULT_IDENTITY_FILE);
    assert.deepEqual(result.valid ? [] : result.errors, []);
  });

  it("is rejected once a required field is removed", () => {
    const data = JSON.parse(readFileSync(DEFAULT_IDENTITY_FILE, "utf8")) as {
      projects: { active: Array<Record<string, unknown>> };
    };
    delete data.projects.active[0].type;
    const result = validateIdentity(data);
    assert.equal(result.valid, false);
    assert.match(result.valid ? "" : result.errors.join("\n"), /\/projects\/active\/0: .*'type'/);
  });
});

describe("planSeed", () => {
  it("produces one entry per section, with _sensitivity moved out of the content", () => {
    const result = loadIdentityFile(DEFAULT_IDENTITY_FILE);
    assert.ok(result.valid);
    const entries = planSeed(result.data);
    assert.deepEqual(entries.map((e) => e.section), SECTIONS);
    for (const entry of entries) {
      assert.ok(!("_sensitivity" in entry.content));
      assert.ok(!entry.text.includes("_sensitivity"));
      assert.ok(entry.text.startsWith(`Section: ${entry.section}\n`));
    }
    assert.equal(entries.find((e) => e.section === "values")?.sensitivity, "personal");
  });
});

describe("runSeed dry run", () => {
  it("describes four upserts without needing MongoDB or OpenAI settings", async () => {
    const saved = { uri: process.env.MONGODB_URI, key: process.env.OPENAI_API_KEY };
    delete process.env.MONGODB_URI;
    delete process.env.OPENAI_API_KEY;
    const lines: string[] = [];
    try {
      const entries = await runSeed({
        file: DEFAULT_IDENTITY_FILE,
        dryRun: true,
        log: (line) => lines.push(line),
      });
      assert.equal(entries.length, 4);
      assert.ok(lines.some((line) => line.includes("DRY RUN complete: 4 sections")));
    } finally {
      if (saved.uri !== undefined) process.env.MONGODB_URI = saved.uri;
      if (saved.key !== undefined) process.env.OPENAI_API_KEY = saved.key;
    }
  });

  it("refuses an invalid identity file before doing anything else", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bc-seed-test-"));
    const file = join(dir, "bad.json");
    writeFileSync(file, JSON.stringify({ schema_version: "0.1.0" }));
    try {
      await assert.rejects(() => runSeed({ file, dryRun: true, log: () => {} }), /failed schema validation/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("real seeding into MongoDB", {
    skip: "needs a MongoDB instance (MONGODB_URI); the write path is not exercised by this test suite",
  }, () => {});
});

describe("scripts run from the command line", () => {
  it("seed --dry-run succeeds on the default example and writes nothing to stdout", () => {
    const result = runScript("seed-mongodb.ts", ["--dry-run"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /example-identity\.json/);
    assert.match(result.stderr, /DRY RUN complete: 4 sections/);
    assert.equal(result.stdout, "");
  });

  it("seed without --dry-run fails cleanly when MONGODB_URI is not set", () => {
    // IDENTITY_FILE also proves the env route; BC_SKIP_DOTENV keeps a developer's .env out of it.
    const result = runScript("seed-mongodb.ts", [], {
      IDENTITY_FILE: DEFAULT_IDENTITY_FILE,
      BC_SKIP_DOTENV: "1",
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /MONGODB_URI environment variable is not set/);
  });

  it("validate-seed accepts the example and rejects a broken file given as an argument", () => {
    assert.equal(runScript("validate-seed.ts", []).status, 0);
    const dir = mkdtempSync(join(tmpdir(), "bc-validate-test-"));
    const file = join(dir, "bad.json");
    writeFileSync(file, JSON.stringify({ schema_version: "not-semver" }));
    try {
      const result = runScript("validate-seed.ts", [file]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /INVALID/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
