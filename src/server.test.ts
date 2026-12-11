import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { REPO_ROOT } from "./paths.js";

/**
 * Starts the real server over stdio (from source, via tsx) and talks MCP to it.
 * No MongoDB or OpenAI settings are passed, so only behaviour that does not
 * need them is asserted; database-backed tools are expected to report an error.
 */
describe("MCP server over stdio", () => {
  let client: Client;

  before(async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "tsx", join("src", "index.ts")],
      cwd: REPO_ROOT,
      env: { PATH: process.env.PATH ?? "", BC_SKIP_DOTENV: "1" },
      stderr: "ignore",
    });
    client = new Client({ name: "breakfast-club-test", version: "0.0.0" });
    await client.connect(transport);
  });

  after(async () => {
    await client?.close();
  });

  it("lists exactly the five documented tools with their parameters", async () => {
    const { tools } = await client.listTools();
    const params = Object.fromEntries(
      tools.map((tool) => [tool.name, Object.keys(tool.inputSchema.properties ?? {}).sort()])
    );
    assert.deepEqual(params, {
      identity_context: ["max_tokens", "projection_name"],
      projects_list: ["include_completed", "projection_name"],
      identity_query: ["limit", "projection_name", "question"],
      verify_integrity: [],
      breakfast_club_status: ["chatbot_url"],
    });
  });

  it("verify_integrity answers without a database and states its limits", async () => {
    const result = await client.callTool({ name: "verify_integrity", arguments: {} });
    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(text, /## Server code revision/);
    assert.match(text, /Commit SHA: [0-9a-f]{40}|Revision unavailable: /);
    assert.match(text, /not tamper-proofing/);
  });

  it("identity_context reports an error when MONGODB_URI is not set", async () => {
    const result = await client.callTool({ name: "identity_context", arguments: {} });
    assert.equal(result.isError, true);
    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(text, /MONGODB_URI environment variable is not set/);
  });

  it("breakfast_club_status reports MongoDB as failing and projections as loaded", async () => {
    const result = await client.callTool({ name: "breakfast_club_status", arguments: {} });
    const text = (result.content as Array<{ type: string; text: string }>)[0].text;
    assert.match(text, /\[error\] MongoDB/);
    assert.match(text, /\[ok\] Projections: Loaded 3 projections/);
  });
});
