import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getDb } from "../db.js";
import { embedText } from "../embed.js";
import { applyProjection } from "../projection/apply-projection.js";
import { getBuiltInProjections, getProjection } from "../projection/load-projections.js";
import type { IdentitySection, SensitivityLevel } from "../types.js";

/**
 * identity_query: semantic search over the owner's identity documents.
 *
 * Embeds the question with OpenAI text-embedding-3-small and runs a
 * $vectorSearch aggregation against the identity collection (pre-filtered to
 * doc_type "identity"). The projection is applied to the search results before
 * anything is returned, so a result outside the projection is dropped rather
 * than replaced: a restrictive projection can return fewer than `limit` items.
 *
 * The identity is stored as one document per section, so results are whole
 * sections ranked by relevance, not individual facts.
 */

/** Shape of one $vectorSearch result after the $project stage below. */
interface SearchHit {
  section: IdentitySection;
  sensitivity: SensitivityLevel;
  content: Record<string, unknown>;
  score: number;
}

export function registerIdentityQueryTool(server: McpServer): void {
  server.registerTool(
    "identity_query",
    {
      description:
        "Semantic search over the owner's identity sections (persona, skills, projects, values) using a natural-language question, filtered by a projection. Returns whole sections ranked by relevance.",
      inputSchema: {
        question: z
          .string()
          .describe("Natural-language question about the owner's identity"),
        limit: z
          .number()
          .optional()
          .default(5)
          .describe("Number of results to return (clamped to 1-10)"),
        projection_name: z
          .string()
          .optional()
          .default("personal")
          .describe(
            "Projection to apply. Defaults to 'personal' (everything). An unknown name returns no identity data."
          ),
      },
    },
    async ({ question, limit, projection_name }) => {
      const effectiveLimit = Math.max(1, Math.min(10, limit ?? 5));

      try {
        const queryEmbedding = await embedText(question);
        const db = await getDb();

        const results = await db
          .collection("identity")
          .aggregate<SearchHit>([
            {
              $vectorSearch: {
                index: "identity_vector_index",
                path: "embedding",
                queryVector: queryEmbedding,
                numCandidates: 50,
                limit: effectiveLimit,
                filter: { doc_type: "identity" },
              },
            },
            {
              $project: {
                _id: 0,
                section: 1,
                content: 1,
                sensitivity: 1,
                score: { $meta: "vectorSearchScore" },
              },
            },
          ])
          .toArray();

        const projection = getProjection(getBuiltInProjections(), projection_name);
        const filtered = applyProjection(results, projection);

        console.error(
          `identity_query: projection=${projection_name}, "${question.slice(0, 60)}" -> ${filtered.length} results (${results.length} before projection)`
        );

        if (filtered.length === 0) {
          return {
            content: [
              {
                type: "text" as const,
                text: "No identity data available for this question and projection.",
              },
            ],
          };
        }

        const lines: string[] = [
          `## Identity Search Results for: "${question}"`,
          "",
        ];

        for (const hit of filtered) {
          const score = typeof hit.score === "number" ? hit.score : 0;
          lines.push(
            `### ${hit.section} (relevance: ${score.toFixed(3)}, sensitivity: ${hit.sensitivity})`
          );
          lines.push(JSON.stringify(hit.content, null, 2));
          lines.push("---");
          lines.push("");
        }

        return {
          content: [{ type: "text" as const, text: lines.join("\n").trim() }],
        };
      } catch (error) {
        console.error("identity_query tool error:", error);
        throw error;
      }
    }
  );
}
