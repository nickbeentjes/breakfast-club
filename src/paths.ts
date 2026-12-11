import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Root of the installed server.
 *
 * This module lives at src/paths.ts in the sources and build/paths.js after
 * compilation; in both cases the parent directory is the repository root, so
 * the same expression works under tsx and under `node build/index.js`.
 */
export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Directory holding the projection definitions (one JSON file each). */
export const PROJECTIONS_DIR = join(REPO_ROOT, "projections");

/** Identity file used by the scripts when none is given. Fictional data. */
export const DEFAULT_IDENTITY_FILE = join(REPO_ROOT, "seed-data", "example-identity.json");

export const IDENTITY_SCHEMA_FILE = join(REPO_ROOT, "src", "schema", "identity.schema.json");
