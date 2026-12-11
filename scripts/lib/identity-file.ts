import { readFileSync, realpathSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { DEFAULT_IDENTITY_FILE, IDENTITY_SCHEMA_FILE } from "../../src/paths.js";
import type { IdentitySchema } from "../../src/types.js";

/**
 * Decide which identity file a script should read.
 *
 * Precedence: first positional CLI argument, then the IDENTITY_FILE environment
 * variable, then the bundled fictional example. Relative paths are resolved
 * against the current working directory. `args` is argv without the node
 * binary and script path; anything starting with "--" is treated as a flag.
 */
export function resolveIdentityFile(
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd()
): string {
  const positional = args.find((arg) => !arg.startsWith("--"));
  const fromEnv = env.IDENTITY_FILE?.trim();
  const chosen = positional ?? (fromEnv ? fromEnv : undefined);
  if (!chosen) return DEFAULT_IDENTITY_FILE;
  return isAbsolute(chosen) ? chosen : resolve(cwd, chosen);
}

export type ValidationResult =
  | { valid: true; data: IdentitySchema }
  | { valid: false; errors: string[] };

/** Validate parsed JSON against src/schema/identity.schema.json. */
export function validateIdentity(data: unknown): ValidationResult {
  const schema = JSON.parse(readFileSync(IDENTITY_SCHEMA_FILE, "utf8")) as object;
  // strict: false because the schema uses "default" next to "$ref" as documentation.
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const validate = ajv.compile<IdentitySchema>(schema);
  if (validate(data)) {
    return { valid: true, data };
  }
  const errors = (validate.errors ?? []).map(
    (error) => `${error.instancePath || "/"}: ${error.message ?? "invalid"}`
  );
  return { valid: false, errors };
}

/** Read, parse and validate an identity file. Throws on unreadable or invalid JSON. */
export function loadIdentityFile(path: string): ValidationResult {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    throw new Error(`Could not read identity file ${path}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Identity file ${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  return validateIdentity(parsed);
}

/** True when the module at `moduleUrl` is the script node was started with. */
export function isMainModule(moduleUrl: string): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return moduleUrl === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}
