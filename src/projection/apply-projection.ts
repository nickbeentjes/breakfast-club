import type { IdentityDocument } from "../types.js";
import type { ProjectionDefinition } from "./types.js";

/** The fields a projection needs in order to filter a document. */
export type ProjectableDocument = Pick<IdentityDocument, "section" | "sensitivity" | "content">;

/**
 * Allowlist filter: the single place where audience filtering happens.
 *
 * Keeps only documents whose section AND sensitivity are both allowed by the
 * projection, then, where the projection has a field allowlist for a section,
 * keeps only those top-level content keys.
 *
 * Fails closed: a missing projection (null/undefined, e.g. an unknown
 * projection name) yields an empty array, never the unfiltered input.
 *
 * Generic over the document type so callers can pass search results that carry
 * extra fields (such as a relevance score) and get them back unchanged.
 * Input documents are not mutated.
 */
export function applyProjection<T extends ProjectableDocument>(
  docs: T[],
  projection: ProjectionDefinition | null | undefined
): T[] {
  if (!projection) {
    return [];
  }

  return docs
    .filter((doc) => projection.allowed_sections.includes(doc.section))
    .filter((doc) => projection.allowed_sensitivity.includes(doc.sensitivity))
    .map((doc) => ({
      ...doc,
      content: filterContent(doc.content, projection.field_allowlist?.[doc.section]),
    }));
}

function filterContent(
  content: Record<string, unknown>,
  allowlist?: string[]
): Record<string, unknown> {
  if (!allowlist) {
    return content;
  }
  return Object.fromEntries(
    Object.entries(content).filter(([key]) => allowlist.includes(key))
  );
}
