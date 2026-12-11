import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { applyProjectionFilter, formatIdentity, getProjection, type IdentityDoc } from "./projections.js";

const docs: IdentityDoc[] = [
  { section: "persona", sensitivity: "public", content: { name: "Test Person", working_style: "async", home: "x" } },
  { section: "skills", sensitivity: "public", content: { primary_stack: ["ts"], other: 1 } },
  { section: "projects", sensitivity: "professional", content: { title: "p1" } },
  { section: "persona", sensitivity: "personal", content: { name: "private detail" } },
  { section: "finance", sensitivity: "public", content: { salary: 1 } },
];

describe("projections", () => {
  test("only own, defined projections resolve", () => {
    assert.ok(getProjection("public"));
    assert.ok(getProjection("professional"));
    for (const name of ["personal", "owner", "constructor", "__proto__", "toString", ""]) {
      assert.equal(getProjection(name), undefined, name);
    }
  });

  test("an undefined projection yields no documents (fail closed)", () => {
    assert.deepEqual(applyProjectionFilter(docs, undefined), []);
    assert.equal(formatIdentity([]), "No identity data available for this projection scope.");
  });

  test("public: public persona/skills only, restricted to allow-listed fields", () => {
    assert.deepEqual(applyProjectionFilter(docs, getProjection("public")), [
      { section: "persona", sensitivity: "public", content: { name: "Test Person" } },
      { section: "skills", sensitivity: "public", content: { primary_stack: ["ts"] } },
    ]);
  });

  test("professional: adds projects, never personal-sensitivity or unlisted sections", () => {
    const out = applyProjectionFilter(docs, getProjection("professional"));
    assert.deepEqual(
      out.map((d) => `${d.section}/${d.sensitivity}`),
      ["persona/public", "skills/public", "projects/professional"]
    );
    assert.deepEqual(out[0].content, { name: "Test Person", working_style: "async" });
    assert.ok(!formatIdentity(out).includes("private detail"));
  });
});
