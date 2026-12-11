/**
 * Embed each section of an identity file and upsert it into MongoDB.
 *
 * Usage: npm run seed -- [path/to/identity.json] [--dry-run]
 * The path may also be given as IDENTITY_FILE; the default is the bundled
 * fictional example. --dry-run validates the file and prints what would be
 * written without contacting MongoDB or OpenAI.
 */
import { embedText, EMBEDDING_MODEL, EMBEDDING_DIMENSIONS } from "../src/embed.js";
import { getDb, closeDb } from "../src/db.js";
import { loadDotEnv } from "../src/env.js";
import type {
  IdentityDocument,
  IdentitySchema,
  IdentitySection,
  SensitivityLevel,
} from "../src/types.js";
import { isMainModule, loadIdentityFile, resolveIdentityFile } from "./lib/identity-file.js";

export const SECTIONS: IdentitySection[] = ["persona", "skills", "projects", "values"];

/** One section of the identity file, split into what will be stored. */
export interface SeedEntry {
  section: IdentitySection;
  sensitivity: SensitivityLevel;
  /** Section content without the `_sensitivity` label (stored on the document instead). */
  content: Record<string, unknown>;
  /** Text that is sent to the embedding model for this section. */
  text: string;
}

/** Turn a validated identity file into one entry per section. Pure. */
export function planSeed(identity: IdentitySchema): SeedEntry[] {
  return SECTIONS.map((section) => {
    const { _sensitivity, ...content } = identity[section] as Record<string, unknown> & {
      _sensitivity: SensitivityLevel;
    };
    return {
      section,
      sensitivity: _sensitivity,
      content,
      text: `Section: ${section}\n${JSON.stringify(content, null, 2)}`,
    };
  });
}

export interface SeedOptions {
  file: string;
  dryRun: boolean;
  log?: (line: string) => void;
}

/**
 * Validate the identity file, then either describe (dry run) or perform the
 * upserts. Returns the planned entries. Throws if the file is invalid.
 */
export async function runSeed({ file, dryRun, log = console.error }: SeedOptions): Promise<SeedEntry[]> {
  const result = loadIdentityFile(file);
  if (!result.valid) {
    throw new Error(`${file} failed schema validation:\n  ${result.errors.join("\n  ")}`);
  }
  const identity = result.data;
  const entries = planSeed(identity);

  log(`Identity file: ${file}`);

  if (dryRun) {
    log("DRY RUN: nothing is sent to MongoDB or OpenAI");
    for (const entry of entries) {
      log(`[dry run] would embed and upsert section "${entry.section}"`);
      log(`  sensitivity: ${entry.sensitivity}`);
      log(`  schema_version: ${identity.schema_version}`);
      log(`  embedding: ${EMBEDDING_MODEL}, ${EMBEDDING_DIMENSIONS} dimensions, ${entry.text.length} chars of input`);
      log(`  content keys: ${Object.keys(entry.content).join(", ")}`);
    }
    log(`DRY RUN complete: ${entries.length} sections would be upserted`);
    return entries;
  }

  try {
    const db = await getDb();
    const collection = db.collection<IdentityDocument>("identity");
    for (const entry of entries) {
      log(`Embedding section "${entry.section}"...`);
      const embedding = await embedText(entry.text);
      const doc: Omit<IdentityDocument, "_id"> = {
        doc_type: "identity",
        section: entry.section,
        sensitivity: entry.sensitivity,
        schema_version: identity.schema_version,
        content: entry.content,
        embedding,
        embedding_model: EMBEDDING_MODEL,
        updated_at: new Date(),
      };
      await collection.updateOne(
        { doc_type: "identity", section: entry.section },
        { $set: doc },
        { upsert: true }
      );
      log(`Upserted section "${entry.section}"`);
    }
  } finally {
    await closeDb();
  }
  log(`Done: ${entries.length} identity sections written to MongoDB`);
  return entries;
}

if (isMainModule(import.meta.url)) {
  loadDotEnv();
  const args = process.argv.slice(2);
  runSeed({ file: resolveIdentityFile(args), dryRun: args.includes("--dry-run") }).catch(
    (error: unknown) => {
      console.error("Seed failed:", error instanceof Error ? error.message : error);
      process.exitCode = 1;
    }
  );
}
