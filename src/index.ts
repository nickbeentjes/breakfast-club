#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { closeDb } from "./db.js";
import { loadDotEnv } from "./env.js";
import { registerIdentityContextTool } from "./tools/identity-context.js";
import { registerProjectsListTool } from "./tools/projects-list.js";
import { registerIdentityQueryTool } from "./tools/identity-query.js";
import { registerVerifyIntegrityTool } from "./tools/verify-integrity.js";
import { registerBreakfastClubStatusTool } from "./tools/breakfast-club-status.js";

// stdout is the MCP stdio channel: all logging in this server goes to stderr.

// Values already set by the MCP client or shell take precedence over .env.
loadDotEnv();

const server = new McpServer({
  name: "breakfast-club-identity",
  version: "0.1.0",
});

registerIdentityContextTool(server);
registerProjectsListTool(server);
registerIdentityQueryTool(server);
registerVerifyIntegrityTool(server);
registerBreakfastClubStatusTool(server);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Breakfast Club MCP server running on stdio");
}

async function shutdown(): Promise<void> {
  console.error("Shutting down...");
  try {
    await closeDb();
  } finally {
    process.exit(0);
  }
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

main().catch((error: unknown) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
