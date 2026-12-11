import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildIdentityContext, estimateTokens, MAX_CONTEXT_PROJECTS } from "./identity-context.js";
import { applyProjection, type ProjectableDocument } from "../projection/apply-projection.js";
import { getBuiltInProjections } from "../projection/load-projections.js";
import { DEFAULT_IDENTITY_FILE } from "../paths.js";
import type { IdentitySection, SensitivityLevel } from "../types.js";

/** The example identity file as the documents the seed script would store. */
function exampleDocs(): ProjectableDocument[] {
  const identity = JSON.parse(readFileSync(DEFAULT_IDENTITY_FILE, "utf8")) as Record<
    IdentitySection,
    Record<string, unknown> & { _sensitivity: SensitivityLevel }
  >;
  return (["persona", "skills", "projects", "values"] as const).map((section) => {
    const { _sensitivity, ...content } = identity[section];
    return { section, sensitivity: _sensitivity, content };
  });
}

function project(n: number) {
  return { name: `Project ${n}`, type: "test", status: "active", description: "one two three four five" };
}

function projectsDoc(count: number): ProjectableDocument {
  return {
    section: "projects",
    sensitivity: "public",
    content: { active: Array.from({ length: count }, (_, i) => project(i + 1)) },
  };
}

describe("estimateTokens", () => {
  it("is ceil(words x 1.3) and ignores surrounding whitespace", () => {
    assert.equal(estimateTokens(""), 0);
    assert.equal(estimateTokens("  one  "), 2);
    assert.equal(estimateTokens("one two three four five six seven eight nine ten"), 13);
  });
});

describe("buildIdentityContext", () => {
  it("summarises persona, skills and projects of the example identity, but not values", () => {
    const text = buildIdentityContext(exampleDocs(), 1200);
    assert.match(text, /^## Identity Context/);
    assert.match(text, /Name: Alex Example/);
    assert.match(text, /Primary stack: TypeScript, Python, PostgreSQL, MongoDB, Docker/);
    assert.match(text, /web_development \(advanced\)/);
    assert.match(text, /- Widget Tracker \(active\)/);
    assert.doesNotMatch(text, /Boring technology/);
  });

  it(`never lists more than ${MAX_CONTEXT_PROJECTS} projects, however large the budget`, () => {
    const text = buildIdentityContext([projectsDoc(6)], 100000);
    assert.equal(text.split("\n").filter((line) => line.startsWith("- ")).length, MAX_CONTEXT_PROJECTS);
  });

  it("always lists the first project, even with a budget of zero", () => {
    const text = buildIdentityContext([projectsDoc(3)], 0);
    assert.deepEqual(text.split("\n").filter((line) => line.startsWith("- ")).length, 1);
  });

  it("stops adding projects once the estimated total would exceed the budget", () => {
    const header = buildIdentityContext([projectsDoc(0)], 1000);
    const oneProjectLine = "- Project 1 (active): one two three four five";
    const budgetForTwo = estimateTokens(header) + 2 * estimateTokens(oneProjectLine);
    const text = buildIdentityContext([projectsDoc(3)], budgetForTwo);
    assert.equal(text.split("\n").filter((line) => line.startsWith("- ")).length, 2);
  });

  it("returns only the heading when there are no documents (e.g. unknown projection)", () => {
    assert.equal(buildIdentityContext(applyProjection(exampleDocs(), undefined), 1200), "## Identity Context");
  });

  it("under the public projection shows only the name and the stack", () => {
    const projection = getBuiltInProjections().get("public");
    const text = buildIdentityContext(applyProjection(exampleDocs(), projection), 1200);
    assert.match(text, /Name: Alex Example/);
    assert.doesNotMatch(text, /Style:|Approach:|Tools:/);
    assert.doesNotMatch(text, /Primary stack|Active Projects|Widget Tracker/);
  });
});

describe("identity_context against a live database", () => {
  it("reads identity documents from MongoDB", {
    skip: "needs a MongoDB instance (MONGODB_URI); only the pure context builder is tested here",
  }, () => {});
});
