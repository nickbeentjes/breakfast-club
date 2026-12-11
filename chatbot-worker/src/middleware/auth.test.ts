import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { makeEnv, makeHarness, spyOnConsole, TOKEN_A, TOKEN_B } from "../testing/helpers.js";
import { parseTokenMap } from "./auth.js";

describe("auth on POST /chat", () => {
  test("no Authorization header -> 401 and OpenAI is not called", async () => {
    const h = makeHarness();
    const res = await h.post({ token: null });
    assert.equal(res.status, 401);
    assert.equal(res.headers.get("WWW-Authenticate"), "Bearer");
    assert.equal(h.chatCalls.length, 0);
    assert.equal(h.auditCalls.length, 0);
  });

  test("token in the query string is not accepted", async () => {
    const h = makeHarness();
    const res = await h.post({ token: null, path: `/chat?token=${TOKEN_A}` });
    assert.equal(res.status, 401);
    assert.equal(h.chatCalls.length, 0);
  });

  test("non-Bearer scheme and empty bearer value -> 401", async () => {
    const h = makeHarness();
    for (const value of [`Basic ${TOKEN_A}`, "Bearer ", "Bearer", TOKEN_A]) {
      const res = await h.post({ token: null, headers: { Authorization: value } });
      assert.equal(res.status, 401, `Authorization: ${value}`);
    }
    assert.equal(h.chatCalls.length, 0);
  });

  test("unknown token -> 401", async () => {
    const h = makeHarness();
    const res = await h.post({ token: "test-token-unknown" });
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: "Invalid token" });
    assert.equal(h.chatCalls.length, 0);
  });

  test("a prefix of a valid token is not a match", async () => {
    const h = makeHarness();
    const res = await h.post({ token: TOKEN_A.slice(0, -1) });
    assert.equal(res.status, 401);
  });

  test("valid tokens resolve to their own projection", async () => {
    const h = makeHarness();
    assert.equal((await h.post({ token: TOKEN_A })).status, 200);
    assert.equal((await h.post({ token: TOKEN_B })).status, 200);
    assert.match(h.chatCalls[0].systemPrompt, /professional profile information/);
    assert.match(h.chatCalls[1].systemPrompt, /public profile information/);
    assert.deepEqual(
      h.auditCalls.map((a) => a.projectionName),
      ["professional", "public"]
    );
  });

  test("unset or empty TOKEN_MAP -> 401 for everyone", async () => {
    const h = makeHarness();
    for (const TOKEN_MAP of [undefined, "", "{}"]) {
      const res = await h.post({ env: makeEnv({ TOKEN_MAP }) });
      assert.equal(res.status, 401);
    }
    assert.equal(h.chatCalls.length, 0);
  });

  for (const projection of ["personal", "owner", "admin", "constructor", "__proto__", ""]) {
    test(`token mapped to ${JSON.stringify(projection)} -> 403, no OpenAI call`, async () => {
      const spy = spyOnConsole();
      try {
        const h = makeHarness();
        const TOKEN_MAP = `{"test-token-bad": ${JSON.stringify(projection)}}`;
        const res = await h.post({ env: makeEnv({ TOKEN_MAP }), token: "test-token-bad" });
        assert.equal(res.status, 403);
        assert.deepEqual(await res.json(), { error: "Invalid token configuration" });
        assert.equal(h.chatCalls.length, 0);
        assert.ok(!spy.output().includes("test-token-bad"), "token must not be logged");
      } finally {
        spy.restore();
      }
    });
  }

  test("malformed TOKEN_MAP -> 500 without calling OpenAI", async () => {
    const spy = spyOnConsole();
    try {
      const h = makeHarness();
      for (const TOKEN_MAP of ["not json {{{{", "[]", '"str"', '{"test-token-a": 1}']) {
        const res = await h.post({ env: makeEnv({ TOKEN_MAP }) });
        assert.equal(res.status, 500, TOKEN_MAP);
        assert.deepEqual(await res.json(), { error: "Server configuration error" });
      }
      assert.equal(h.chatCalls.length, 0);
    } finally {
      spy.restore();
    }
  });
});

describe("parseTokenMap", () => {
  test("accepts only an object of strings", () => {
    assert.deepEqual(parseTokenMap('{"a":"public"}'), { a: "public" });
    assert.deepEqual(parseTokenMap(undefined), {});
    assert.equal(parseTokenMap("null"), null);
    assert.equal(parseTokenMap('{"a":{"b":"c"}}'), null);
  });
});
