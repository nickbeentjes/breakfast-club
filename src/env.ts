import { existsSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "./paths.js";

/**
 * Interpret an environment variable as a boolean flag.
 * "1", "true", "yes" and "on" (case-insensitive, surrounding whitespace
 * ignored) are true; anything else, including unset, is false.
 */
export function envFlag(value: string | undefined): boolean {
  if (value === undefined) return false;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

/** True when embeddings should be faked locally instead of calling OpenAI. */
export function stubEmbeddingsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return envFlag(env.STUB_EMBEDDINGS);
}

/**
 * Load `.env` from the repository root if it exists.
 *
 * Variables already present in the environment win (that is how
 * process.loadEnvFile behaves), so values passed by an MCP client or the shell
 * are never overridden by the file. Returns true if a file was loaded.
 * Setting BC_SKIP_DOTENV to a true value disables loading (used by the tests
 * so that a developer's own .env cannot influence them).
 */
export function loadDotEnv(file: string = join(REPO_ROOT, ".env")): boolean {
  if (envFlag(process.env.BC_SKIP_DOTENV)) return false;
  if (!existsSync(file)) return false;
  process.loadEnvFile(file);
  return true;
}
