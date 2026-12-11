import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getDb } from "../db.js";
import type { IdentityDocument, PersonaSection, SkillsSection, ProjectsSection } from "../types.js";
import { applyProjection, type ProjectableDocument } from "../projection/apply-projection.js";
import { getBuiltInProjections, getProjection } from "../projection/load-projections.js";

export const DEFAULT_MAX_TOKENS = 1200;

/** At most this many active projects are listed, whatever the budget. */
export const MAX_CONTEXT_PROJECTS = 3;

/**
 * Rough token estimate: whitespace-separated words x 1.3. This is a heuristic,
 * not a tokenizer; treat max_tokens as approximate.
 */
export function estimateTokens(text: string): number {
  const words = text.split(/\s+/).filter((word) => word.length > 0).length;
  return Math.ceil(words * 1.3);
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/**
 * Build the context text from already-projected documents. Pure.
 *
 * Persona and skills summaries are always included in full. Active projects are
 * then appended while the estimated total stays within maxTokens, with two
 * fixed rules: the first project is always included, and never more than
 * MAX_CONTEXT_PROJECTS are listed. The values section is not part of the
 * context. Fields removed by a projection are simply absent from the output.
 */
export function buildIdentityContext(docs: ProjectableDocument[], maxTokens: number): string {
  const bySection = new Map(docs.map((doc) => [doc.section, doc.content]));

  const persona = bySection.get("persona") as Partial<PersonaSection> | undefined;
  const skills = bySection.get("skills") as Partial<SkillsSection> | undefined;
  const projects = bySection.get("projects") as Partial<ProjectsSection> | undefined;

  const lines: string[] = ["## Identity Context", ""];

  if (persona) {
    lines.push("### Persona");
    if (persona.name) lines.push(`Name: ${String(persona.name)}`);
    if (persona.communication_style?.primary) {
      lines.push(`Style: ${String(persona.communication_style.primary)}`);
    }
    if (persona.working_style?.approach) {
      lines.push(`Approach: ${String(persona.working_style.approach)}`);
    }
    if (persona.working_style?.tools) {
      lines.push(`Tools: ${String(persona.working_style.tools)}`);
    }
    const strengths = stringList(persona.working_style?.strengths);
    if (strengths.length > 0) {
      lines.push(`Key strengths: ${strengths.join(", ")}`);
    }
    lines.push("");
  }

  if (skills) {
    lines.push("### Skills");
    const stack = skills.primary_stack;
    if (stack) {
      const stackParts = [
        ...stringList(stack["languages"]),
        ...stringList(stack["databases"]),
        ...stringList(stack["infrastructure"]),
      ];
      if (stackParts.length > 0) {
        lines.push(`Primary stack: ${stackParts.join(", ")}`);
      }
    }
    if (skills.domain_expertise) {
      const domainParts = Object.entries(skills.domain_expertise).map(
        ([domain, info]) => `${domain} (${String(info?.depth ?? "unspecified")})`
      );
      if (domainParts.length > 0) {
        lines.push(`Domain expertise: ${domainParts.join(", ")}`);
      }
    }
    lines.push("");
  }

  if (projects) {
    lines.push("### Active Projects");
    const active = Array.isArray(projects.active) ? projects.active : [];
    let used = estimateTokens(lines.join("\n"));
    let added = 0;
    for (const project of active) {
      if (added >= MAX_CONTEXT_PROJECTS) break;
      const line = `- ${String(project.name)} (${String(project.status)}): ${String(project.description)}`;
      const cost = estimateTokens(line);
      if (added > 0 && used + cost > maxTokens) break;
      lines.push(line);
      used += cost;
      added++;
    }
    lines.push("");
  }

  return lines.join("\n").trim();
}

export function registerIdentityContextTool(server: McpServer): void {
  server.registerTool(
    "identity_context",
    {
      description:
        "Return a short text summary of the owner's persona, skills and up to 3 active projects, " +
        "filtered by a projection. Intended to be read at the start of a conversation.",
      inputSchema: {
        max_tokens: z
          .number()
          .optional()
          .default(DEFAULT_MAX_TOKENS)
          .describe(
            "Approximate token budget (words x 1.3). Only limits how many projects are listed; persona and skills are not trimmed."
          ),
        projection_name: z
          .string()
          .optional()
          .default("personal")
          .describe(
            "Projection to apply. Defaults to 'personal' (everything). An unknown name returns no identity data."
          ),
      },
    },
    async ({ max_tokens, projection_name }) => {
      try {
        const db = await getDb();
        const docs = await db
          .collection<IdentityDocument>("identity")
          .find({ doc_type: "identity" })
          .toArray();

        const projection = getProjection(getBuiltInProjections(), projection_name);
        const filteredDocs = applyProjection(docs, projection);
        const contextString = buildIdentityContext(filteredDocs, max_tokens);

        console.error(
          `identity_context: projection=${projection_name}, ${filteredDocs.length} sections, ~${estimateTokens(contextString)} tokens`
        );

        return { content: [{ type: "text" as const, text: contextString }] };
      } catch (error) {
        console.error("identity_context tool error:", error);
        throw error;
      }
    }
  );
}
