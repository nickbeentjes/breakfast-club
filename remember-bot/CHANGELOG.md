# Changelog

## 1.1.0

Cleanup for publication. Behaviour changes are marked **(changed)**.

- Configuration moved into `config.py` and read lazily; importing any module no
  longer fails when Telegram variables are missing. Database path, host, port
  and client base URL are configurable.
- Telegram notifications are optional and skipped when not configured.
- Optional bearer token (`REMEMBER_BOT_API_TOKEN`) on every path except `/health`.
- **(changed)** The Claude CLI is invoked with no tools and no MCP servers, with
  the prompt on stdin. The permission-bypass invocation is an explicit opt-in.
- **(changed)** The tuner no longer runs `git` by default. Commit and push are
  separate opt-ins; the commit is made in, and limited to, the memory directory,
  and a push needs an explicitly named remote and branch.
- **(changed)** The tuner writes its run log to `REMEMBER_BOT_TUNER_LOG` instead
  of this file.
- **(changed)** No LRCs are seeded by default; an optional JSON seed file
  replaces the hard-coded rows. Keyword auto-linking of sessions to LRCs is
  driven by a new per-LRC `keywords` column instead of one hard-coded project.
- **(changed)** Request validation: bounded `limit` parameters and text
  lengths, `lrc_type` restricted to `project`/`issue`, `priority` 0-10, typed
  body for `POST /observations`, 404 for unknown session/crash/candidate ids,
  409 for a duplicate LRC name. `/search` matches `%` and `_` literally.
- **(changed)** The session agent marks a crash as recovered only after its
  notification was actually sent.
- Fixed: the tuner's LRC state update crashed on `sqlite3.Row.get`; candidate
  promotion returned a wrong id when the LRC already existed; the `/context`
  size estimate dropped a component while trimming.
- Added `session_agent.py`, `mcp_server.py`, shared `client.py` and
  `claude_cli.py`, tests, ruff configuration, requirements files, examples.

## 1.0.0

- LRC lifespan: `end_date` and `end_condition` columns, automatic archiving of
  expired LRCs by the observer, idea capture per LRC (`lrc_ideas` table,
  `POST /lrc/{id}/idea`, `POST /lrc/by-name/{name}/idea`).
- Long-running contexts (LRCs): `lrc`, `lrc_sessions` and `lrc_candidates`
  tables, `/lrc` endpoints (list, get, create, patch, add fix, candidates,
  promote, dismiss), LRCs returned first in `/context`, candidate and
  issue-loop detection in the observer, candidate promotion and weekly state
  refresh in the tuner.
- Initial version: `/context` endpoint, `context_log` and `observations`
  tables, `source` column on turns, daily observer, weekly tuner.
