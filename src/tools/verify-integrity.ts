import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { REPO_ROOT } from "../paths.js";

/**
 * verify_integrity: report which git revision of this server's code (including
 * the projection definitions) is checked out where the server is installed.
 *
 * What it is NOT: it does not inspect or verify the identity documents in
 * MongoDB, it is not signed, and a process that can modify the checkout can
 * also modify this file. It answers "which revision am I talking to?", nothing
 * more. The tool name is kept for compatibility with existing client configs.
 */

export type GitRunner = (args: string[], cwd: string) => string;

export type RevisionInfo =
  | { ok: true; commit: string; tree: string; dirty: boolean }
  | { ok: false; reason: string };

const SHA_PATTERN = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/* Arguments are passed as an array and no shell is involved. */
const runGit: GitRunner = (args, cwd) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 5000,
    stdio: ["ignore", "pipe", "pipe"],
  });

function sameDirectory(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

/**
 * Read the commit and tree SHA of the git checkout rooted at `repoDir`.
 *
 * Refuses to answer if `repoDir` is not itself the top level of a work tree:
 * otherwise an install nested inside some unrelated repository would report
 * that repository's revision.
 */
export function readRevision(repoDir: string, git: GitRunner = runGit): RevisionInfo {
  let lines: string[];
  let status: string;
  try {
    lines = git(["rev-parse", "--show-toplevel", "HEAD", "HEAD^{tree}"], repoDir)
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    status = git(["status", "--porcelain"], repoDir);
  } catch (error) {
    const detail = error instanceof Error ? error.message.split("\n")[0] : String(error);
    return { ok: false, reason: `git could not read a revision (${detail})` };
  }

  const [topLevel, commit, tree] = lines;
  if (lines.length !== 3 || !SHA_PATTERN.test(commit) || !SHA_PATTERN.test(tree)) {
    return { ok: false, reason: "unexpected output from git rev-parse" };
  }
  if (!sameDirectory(topLevel, repoDir)) {
    return {
      ok: false,
      reason: "the server directory is not the top level of a git checkout",
    };
  }
  return { ok: true, commit, tree, dirty: status.trim().length > 0 };
}

const DISCLAIMER =
  "This identifies the checked-out server and projection code only. It does not " +
  "check the identity documents in MongoDB, is not signed, and is not tamper-proofing.";

/** Render a RevisionInfo as the tool's text output. Pure. */
export function formatRevisionReport(info: RevisionInfo, timestamp: string): string {
  const lines = ["## Server code revision", ""];
  if (info.ok) {
    lines.push(
      `Commit SHA: ${info.commit}`,
      `Tree SHA: ${info.tree}`,
      `Working tree: ${info.dirty ? "has uncommitted changes (running code may differ from the commit)" : "clean"}`
    );
  } else {
    lines.push(`Revision unavailable: ${info.reason}`);
  }
  lines.push(
    `Checked at: ${timestamp}`,
    "",
    "The compiled output in build/ is not tracked by git, so this reports the checkout, " +
      "not a hash of the files actually loaded.",
    DISCLAIMER
  );
  return lines.join("\n");
}

export function registerVerifyIntegrityTool(server: McpServer): void {
  server.registerTool(
    "verify_integrity",
    {
      description:
        "Report the git commit SHA and tree SHA of the checkout this server (and its projection " +
        "definitions) is installed in, and whether that checkout has uncommitted changes. " +
        "Takes no arguments. Does not verify identity data in MongoDB and is not tamper-proofing.",
    },
    async () => {
      const info = readRevision(REPO_ROOT);
      console.error(
        `verify_integrity: ${info.ok ? `commit=${info.commit.slice(0, 8)} dirty=${info.dirty}` : info.reason}`
      );
      return {
        content: [
          { type: "text" as const, text: formatRevisionReport(info, new Date().toISOString()) },
        ],
      };
    }
  );
}
