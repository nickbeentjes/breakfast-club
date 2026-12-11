#!/usr/bin/env python3
"""
MCP wrapper for remember-bot: exposes the HTTP API as tools and resources to
MCP clients over stdio (the client starts this script as a subprocess).

Optional: needs the `mcp` package (see requirements-mcp.txt) and a running
remember-bot server. Sends the bearer token when REMEMBER_BOT_API_TOKEN is set.
"""

import json
from urllib.parse import quote, urlencode

from mcp.server.fastmcp import FastMCP

import client

mcp = FastMCP("remember-bot")

UNREACHABLE = {"error": "remember-bot request failed (is the server running?)"}


def _get(path: str, params: dict | None = None) -> dict:
    if params:
        path = f"{path}?{urlencode(params)}"
    return client.get(path) or UNREACHABLE


def _post(path: str, body: dict | None = None) -> dict:
    return client.post(path, body) or UNREACHABLE


# ── Tools ───────────────────────────────────────────────────────────────────────

@mcp.tool()
def get_context(source: str = "mcp") -> dict:
    """Get the stored context: long-running contexts (LRCs), profile, memory
    lines, recent session summaries and recent dev work.
    Call this at the start of a conversation."""
    return _get("/context", {"source": source})


@mcp.tool()
def get_lrcs() -> list:
    """Get all active long-running contexts (ongoing projects and issues)."""
    result = _get("/lrc")
    return result.get("lrcs", [result])


@mcp.tool()
def add_lrc_idea(lrc_name: str, content: str, source: str = "mcp") -> dict:
    """Capture an idea against a long-running context.
    lrc_name must match an existing LRC name (case-insensitive)."""
    return _post(f"/lrc/by-name/{quote(lrc_name, safe='')}/idea", {"content": content, "source": source})


@mcp.tool()
def log_turn(role: str, content: str, source: str = "mcp") -> dict:
    """Append a conversation turn (role: user or assistant) to the active session."""
    return _post("/turns", {"role": role, "content": content, "source": source})


@mcp.tool()
def log_observation(observation: str, observation_type: str = "pattern") -> dict:
    """Log an observation about recurring patterns or the system itself."""
    return _post("/observations", {
        "observation_type": observation_type,
        "detail": observation,
        "severity": "info",
    })


@mcp.tool()
def get_recent_sessions(limit: int = 5) -> list:
    """Get recent conversation sessions with their summaries."""
    result = _get("/sessions", {"limit": limit})
    return result.get("sessions", [result])


@mcp.tool()
def search_memory(query: str, limit: int = 20) -> dict:
    """Substring search over stored turns, dev-work entries and ideas."""
    return _get("/search", {"q": query, "limit": limit})


# ── Resources ───────────────────────────────────────────────────────────────────

@mcp.resource("remember://context")
def context_resource() -> str:
    """Current stored context as JSON."""
    return json.dumps(_get("/context", {"source": "mcp-resource"}), indent=2)


@mcp.resource("remember://lrcs")
def lrcs_resource() -> str:
    """Active long-running contexts as JSON."""
    return json.dumps(_get("/lrc"), indent=2)


if __name__ == "__main__":
    mcp.run()
