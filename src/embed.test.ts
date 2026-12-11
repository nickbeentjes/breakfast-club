import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { embedText, EMBEDDING_DIMENSIONS } from "./embed.js";

// None of these tests may reach the network: fetch is replaced with a function
// that fails the test if it is ever called.
describe("embedText", () => {
  const saved = {
    stub: process.env.STUB_EMBEDDINGS,
    key: process.env.OPENAI_API_KEY,
    fetch: globalThis.fetch,
  };
  let fetchCalls = 0;

  beforeEach(() => {
    fetchCalls = 0;
    globalThis.fetch = (() => {
      fetchCalls++;
      return Promise.reject(new Error("network access is not allowed in unit tests"));
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = saved.fetch;
    if (saved.stub === undefined) delete process.env.STUB_EMBEDDINGS;
    else process.env.STUB_EMBEDDINGS = saved.stub;
    if (saved.key === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = saved.key;
  });

  for (const value of ["1", "true"]) {
    it(`returns a zero vector of the model's dimensions when STUB_EMBEDDINGS=${value}`, async () => {
      process.env.STUB_EMBEDDINGS = value;
      delete process.env.OPENAI_API_KEY;
      const vector = await embedText("any text");
      assert.equal(vector.length, EMBEDDING_DIMENSIONS);
      assert.ok(vector.every((n) => n === 0));
      assert.equal(fetchCalls, 0);
    });
  }

  it("fails with a clear error, without a network call, when stub mode is off and no key is set", async () => {
    process.env.STUB_EMBEDDINGS = "false";
    delete process.env.OPENAI_API_KEY;
    await assert.rejects(() => embedText("any text"), /OPENAI_API_KEY/);
    assert.equal(fetchCalls, 0);
  });

  it("real OpenAI embedding call", {
    skip: "needs a real OPENAI_API_KEY and network access; not exercised by this test suite",
  }, () => {});
});
