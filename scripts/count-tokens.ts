/**
 * Rough size check for SKILL.md (or any file given as the first argument).
 * Estimates tokens as whitespace-separated words x 1.3 and fails if the
 * estimate is not below the budget. This is a heuristic, not a tokenizer.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const BUDGET = 600;
const MULTIPLIER = 1.3;

const filePath = process.argv[2] ?? "SKILL.md";
const absolutePath = resolve(filePath);

let content: string;
try {
  content = readFileSync(absolutePath, "utf-8");
} catch (err) {
  console.error(`Error: Could not read file "${filePath}"`);
  console.error(err);
  process.exit(1);
}

const words = content.split(/\s+/).filter((w) => w.length > 0).length;
const estimatedTokens = Math.ceil(words * MULTIPLIER);
const status = estimatedTokens < BUDGET ? "PASS" : "FAIL";

console.error(`File: ${filePath}`);
console.error(`Words: ${words}`);
console.error(`Estimated tokens: ${estimatedTokens}`);
console.error(`Budget: ${BUDGET}`);
console.error(`Status: ${status}`);

process.exit(status === "PASS" ? 0 : 1);
