import { Octokit } from "@octokit/rest";
import type { Env } from "../types.js";
import { describeError } from "./log.js";

const AUDIT_PATH = "audit/recruiter-queries.jsonl";

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Hash the query for the audit log.
 *
 * With AUDIT_HMAC_KEY set this is HMAC-SHA256, which cannot be reversed by
 * guessing queries without the key. Without it this is a plain, unsalted
 * SHA-256: anyone who can read the audit file can confirm a guessed query
 * (short questions are easy to guess), so treat it as a fingerprint, not as
 * anonymisation.
 */
export async function hashQuery(
  query: string,
  hmacKey: string | undefined
): Promise<{ query_hash: string; hash_alg: "hmac-sha256" | "sha256" }> {
  const data = new TextEncoder().encode(query);
  if (hmacKey) {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(hmacKey),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    return { query_hash: toHex(await crypto.subtle.sign("HMAC", key, data)), hash_alg: "hmac-sha256" };
  }
  return { query_hash: toHex(await crypto.subtle.digest("SHA-256", data)), hash_alg: "sha256" };
}

/** The subset of Octokit this module uses; lets tests pass a fake. */
export type AuditOctokit = { repos: Pick<Octokit["repos"], "getContent" | "createOrUpdateFileContents"> };

/**
 * Append one JSONL entry {timestamp, projection, query_hash, hash_alg} to a
 * file in a GitHub repo. The query text itself is never written or logged.
 *
 * Known limitation: this is read-modify-write on a single file. Two
 * concurrent requests can race; the loser gets a 409 from GitHub and its
 * entry is dropped (logged as a failure, not retried).
 *
 * Never throws: an audit failure must not break the chat response.
 */
export async function appendAuditEntry(
  query: string,
  projectionName: string,
  env: Env,
  octokitOverride?: AuditOctokit
): Promise<void> {
  try {
    const owner = env.GITHUB_OWNER;
    const repo = env.GITHUB_PRIVATE_REPO;
    if (!owner || !repo || (!env.GITHUB_TOKEN && !octokitOverride)) {
      console.error("audit: skipped (GITHUB_* not configured)");
      return;
    }
    const octokit: AuditOctokit = octokitOverride ?? new Octokit({ auth: env.GITHUB_TOKEN });

    let currentContent = "";
    let fileSha: string | undefined;
    try {
      const { data } = await octokit.repos.getContent({ owner, repo, path: AUDIT_PATH });
      if ("content" in data && typeof data.content === "string") {
        currentContent = atob(data.content.replace(/\n/g, ""));
        fileSha = data.sha;
      }
    } catch (error) {
      // Only a missing file means "create it". Any other failure (auth,
      // rate limit, outage) aborts this entry instead of attempting a write.
      if ((error as { status?: unknown }).status !== 404) throw error;
    }

    const entry = JSON.stringify({
      timestamp: new Date().toISOString(),
      projection: projectionName,
      ...(await hashQuery(query, env.AUDIT_HMAC_KEY)),
    });

    await octokit.repos.createOrUpdateFileContents({
      owner,
      repo,
      path: AUDIT_PATH,
      message: "audit: recruiter query [skip ci]",
      content: btoa(currentContent + entry + "\n"),
      sha: fileSha,
    });
  } catch (error) {
    console.error(`audit: write failed, entry dropped (${describeError(error)})`);
  }
}
