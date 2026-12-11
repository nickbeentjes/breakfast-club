"""Runs the Claude Code CLI for one-shot text generation.

The callers (tuner, session agent) only need text back from a prompt, so by
default the CLI is started with no built-in tools and no MCP servers. The
prompt is passed on stdin, never as an argument.
"""

import subprocess

import config

SKIP_PERMISSIONS_FLAG = "--dangerously-skip-permissions"

# `--tools ""` makes no built-in tools available; `--strict-mcp-config` with no
# `--mcp-config` loads no MCP servers.
RESTRICTED_FLAGS = ["--tools", "", "--strict-mcp-config"]


def build_claude_command(claude_bin: str) -> list[str]:
    """Return the argv for a non-interactive, text-only Claude call.

    REMEMBER_BOT_CLAUDE_SKIP_PERMISSIONS=1 switches to the legacy invocation
    that keeps every tool and bypasses all permission checks. It is off by
    default: the prompts contain stored conversation text, which is untrusted
    input for an agent that is allowed to run commands.
    """
    if config.claude_skip_permissions():
        return [claude_bin, "--print", SKIP_PERMISSIONS_FLAG]
    return [claude_bin, "--print", *RESTRICTED_FLAGS]


def run_claude(prompt: str, timeout: int = 120) -> str:
    """Return Claude's stdout for the prompt, or "" on any failure."""
    claude_bin = config.claude_bin()
    if not claude_bin:
        print("[claude] CLI not found (set CLAUDE_BIN or put `claude` on PATH); skipping")
        return ""
    try:
        result = subprocess.run(
            build_claude_command(claude_bin),
            input=prompt,
            capture_output=True,
            text=True,
            timeout=timeout,
            cwd=config.work_dir(),
        )
    except (OSError, subprocess.SubprocessError) as e:
        print(f"[claude] call failed: {e}")
        return ""
    if result.returncode != 0:
        print(f"[claude] exited with {result.returncode}: {result.stderr.strip()[:200]}")
        return ""
    return result.stdout.strip()
