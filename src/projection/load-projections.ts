import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { PROJECTIONS_DIR } from "../paths.js";
import type { ProjectionDefinition } from "./types.js";

const projectionSchema = z
  .object({
    name: z.string().min(1),
    description: z.string(),
    allowed_sections: z
      .array(z.enum(["persona", "skills", "projects", "values"]))
      .min(1),
    allowed_sensitivity: z
      .array(z.enum(["public", "professional", "personal", "private"]))
      .min(1),
    field_allowlist: z.record(z.string(), z.array(z.string())).optional(),
  })
  .superRefine((projection, ctx) => {
    // A field allowlist keyed by a misspelt or non-allowed section would be
    // ignored, leaving that section unfiltered. Reject it at load time instead.
    const allowed: string[] = projection.allowed_sections;
    for (const key of Object.keys(projection.field_allowlist ?? {})) {
      if (!allowed.includes(key)) {
        ctx.addIssue({
          code: "custom",
          path: ["field_allowlist", key],
          message: `field_allowlist key "${key}" is not one of this projection's allowed_sections`,
        });
      }
    }
  });

/**
 * Reads all .json files from projectionsDir, validates each against Zod schema,
 * and returns a Map keyed by projection name.
 *
 * Throws on any invalid JSON syntax or schema validation failure. A malformed
 * projection file is never skipped silently: a projection that quietly failed
 * to load would otherwise look like "no such projection" at request time.
 */
export function loadProjections(
  projectionsDir: string
): Map<string, ProjectionDefinition> {
  const projections = new Map<string, ProjectionDefinition>();

  const files = readdirSync(projectionsDir).filter((f) => f.endsWith(".json"));

  for (const file of files) {
    const filePath = join(projectionsDir, file);
    let raw: string;
    try {
      raw = readFileSync(filePath, "utf8");
    } catch (err) {
      throw new Error(`Failed to read projection file ${file}: ${String(err)}`, { cause: err });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(
        `Invalid JSON in projection file ${file}: ${String(err)}`, { cause: err });
    }

    let validated: ProjectionDefinition;
    try {
      validated = projectionSchema.parse(parsed);
    } catch (err) {
      throw new Error(
        `Projection file ${file} failed schema validation: ${String(err)}`, { cause: err });
    }

    projections.set(validated.name, validated);
  }

  return projections;
}

/**
 * Look up a projection by name. Returns undefined for an unknown name; callers
 * pass that straight to applyProjection, which then returns nothing (fail
 * closed). An unknown name must never fall back to a broader projection.
 */
export function getProjection(
  projections: Map<string, ProjectionDefinition>,
  name: string
): ProjectionDefinition | undefined {
  return projections.get(name);
}

let builtIn: Map<string, ProjectionDefinition> | null = null;

/**
 * The projections shipped in the repository's projections/ directory, loaded
 * once per process. Editing a projection file requires a server restart.
 */
export function getBuiltInProjections(): Map<string, ProjectionDefinition> {
  if (!builtIn) {
    builtIn = loadProjections(PROJECTIONS_DIR);
  }
  return builtIn;
}
