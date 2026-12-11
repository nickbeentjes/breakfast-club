/**
 * Validate an identity file against src/schema/identity.schema.json.
 *
 * Usage: npm run validate-seed -- [path/to/identity.json]
 * The path may also be given as IDENTITY_FILE; the default is the bundled
 * fictional example.
 */
import { loadDotEnv } from "../src/env.js";
import { resolveIdentityFile, loadIdentityFile } from "./lib/identity-file.js";

loadDotEnv();

const file = resolveIdentityFile(process.argv.slice(2));

try {
  const result = loadIdentityFile(file);
  if (result.valid) {
    console.error(`VALID: ${file} passes schema validation`);
  } else {
    console.error(`INVALID: ${file} has schema validation errors:`);
    for (const error of result.errors) {
      console.error(`  ${error}`);
    }
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
