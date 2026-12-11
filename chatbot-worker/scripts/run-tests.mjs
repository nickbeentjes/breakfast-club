// Finds every src/**/*.test.ts and runs them with `tsx --test`.
//
// Why not `tsx --test "src/**/*.test.ts"`: the Node 20 test runner does not
// expand globs (it fails with "Could not find"), and with no arguments it
// reports 0 tests and exits 0. Listing the files explicitly behaves the same
// on Node 20 and 22, and this script fails if it finds no test files.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = readdirSync(join(root, "src"), { recursive: true })
  .map(String)
  .filter((name) => name.endsWith(".test.ts"))
  .sort()
  .map((name) => join("src", name));

if (files.length === 0) {
  console.error("run-tests: no *.test.ts files found under src/");
  process.exit(1);
}

console.log(`run-tests: ${files.length} test files`);
const tsx = join(root, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");
const result = spawnSync(tsx, ["--test", ...files], {
  cwd: root,
  stdio: "inherit",
  shell: process.platform === "win32",
});
process.exit(result.status ?? 1);
