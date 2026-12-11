import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getDb } from "../db.js";
import { loadProjections } from "../projection/load-projections.js";
import { PROJECTIONS_DIR } from "../paths.js";

/**
 * Build the /health URL for a chatbot Worker base URL. Only http and https are
 * accepted so the tool cannot be pointed at other URL schemes. Pure.
 */
export function healthCheckUrl(baseUrl: string): string {
  const url = new URL(baseUrl);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`unsupported URL scheme "${url.protocol}" (expected http or https)`);
  }
  url.pathname = url.pathname.replace(/\/+$/, "") + "/health";
  url.search = "";
  url.hash = "";
  return url.toString();
}

export function registerBreakfastClubStatusTool(server: McpServer): void {
  server.registerTool(
    "breakfast_club_status",
    {
      description:
        "Health check: MongoDB connectivity and identity document count, whether the projection files load, and (only if chatbot_url is given) the chatbot Worker's /health endpoint.",
      inputSchema: {
        chatbot_url: z
          .string()
          .optional()
          .describe(
            "Optional base URL (http or https) of a deployed chatbot Worker; its /health endpoint is fetched with a 5 second timeout"
          ),
      },
    },
    async ({ chatbot_url }) => {
      const checks: Array<{ name: string; status: "ok" | "error"; detail: string }> = [];

      // Check 1: MongoDB connection
      try {
        const db = await getDb();
        const count = await db.collection("identity").countDocuments({ doc_type: "identity" });
        checks.push({
          name: "MongoDB",
          status: "ok",
          detail: `Connected, ${count} identity documents`,
        });
      } catch (error) {
        checks.push({
          name: "MongoDB",
          status: "error",
          detail: `Connection failed: ${error instanceof Error ? error.message : String(error)}`,
        });
      }

      // Check 2: Projection engine
      try {
        // Re-read from disk (not the cached copy) so a broken file shows up here.
        const projections = loadProjections(PROJECTIONS_DIR);
        checks.push({
          name: "Projections",
          status: "ok",
          detail: `Loaded ${projections.size} projections: ${Array.from(projections.keys()).join(", ")}`,
        });
      } catch (error) {
        checks.push({
          name: "Projections",
          status: "error",
          detail: `Load failed: ${error instanceof Error ? error.message : String(error)}`,
        });
      }

      // Check 3: chatbot Worker (only if a URL was provided)
      if (chatbot_url) {
        try {
          const healthUrl = healthCheckUrl(chatbot_url);
          const res = await fetch(healthUrl, {
            signal: AbortSignal.timeout(5000),
            redirect: "error",
          });
          if (res.ok) {
            const data = await res.json() as { status?: string; service?: string };
            checks.push({
              name: "Chatbot Worker",
              status: "ok",
              detail: `${data.service ?? "unknown"}, status: ${data.status ?? "unknown"}`,
            });
          } else {
            checks.push({
              name: "Chatbot Worker",
              status: "error",
              detail: `HTTP ${res.status}: ${res.statusText}`,
            });
          }
        } catch (error) {
          checks.push({
            name: "Chatbot Worker",
            status: "error",
            detail: `Unreachable: ${error instanceof Error ? error.message : String(error)}`,
          });
        }
      }

      const allOk = checks.every((c) => c.status === "ok");
      const summary = checks
        .map((c) => `[${c.status}] ${c.name}: ${c.detail}`)
        .join("\n");

      const header = allOk
        ? "## Breakfast Club status: all checks passed"
        : "## Breakfast Club status: one or more checks failed";

      console.error(`breakfast_club_status: ${allOk ? "all ok" : "issues detected"}`);

      return {
        content: [{ type: "text" as const, text: `${header}\n\n${summary}` }],
      };
    }
  );
}
