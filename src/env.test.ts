import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { envFlag, loadDotEnv, stubEmbeddingsEnabled } from "./env.js";

describe("envFlag", () => {
  it("treats 1/true/yes/on as true, ignoring case and whitespace", () => {
    for (const value of ["1", "true", "TRUE", " True ", "yes", "on"]) {
      assert.equal(envFlag(value), true, `expected ${JSON.stringify(value)} to be true`);
    }
  });

  it("treats everything else, including unset and empty, as false", () => {
    for (const value of [undefined, "", "0", "false", "no", "off", "2", "enabled"]) {
      assert.equal(envFlag(value), false, `expected ${JSON.stringify(value)} to be false`);
    }
  });
});

describe("stubEmbeddingsEnabled", () => {
  it("reads STUB_EMBEDDINGS from the given environment", () => {
    assert.equal(stubEmbeddingsEnabled({ STUB_EMBEDDINGS: "true" }), true);
    assert.equal(stubEmbeddingsEnabled({ STUB_EMBEDDINGS: "1" }), true);
    assert.equal(stubEmbeddingsEnabled({ STUB_EMBEDDINGS: "false" }), false);
    assert.equal(stubEmbeddingsEnabled({}), false);
  });
});

describe("loadDotEnv", () => {
  it("returns false and does nothing when the file does not exist", () => {
    assert.equal(loadDotEnv(join(tmpdir(), "bc-no-such-dir", ".env")), false);
  });

  it("loads variables but does not override ones already set", () => {
    const dir = mkdtempSync(join(tmpdir(), "bc-env-test-"));
    const file = join(dir, ".env");
    writeFileSync(file, "BC_TEST_FROM_FILE=from-file\nBC_TEST_ALREADY_SET=from-file\n");
    process.env.BC_TEST_ALREADY_SET = "from-environment";
    try {
      assert.equal(loadDotEnv(file), true);
      assert.equal(process.env.BC_TEST_FROM_FILE, "from-file");
      assert.equal(process.env.BC_TEST_ALREADY_SET, "from-environment");
    } finally {
      delete process.env.BC_TEST_FROM_FILE;
      delete process.env.BC_TEST_ALREADY_SET;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
