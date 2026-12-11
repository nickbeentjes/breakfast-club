# remember-bot

A small local memory/context service for AI assistants: a SQLite database
behind a FastAPI app, plus three scheduled scripts and an optional MCP wrapper.

A client logs conversation turns to it, and any client can call `GET /context`
at the start of a conversation to get back a profile, memory lines, recent
session summaries, recent dev work and the active "long-running contexts"
(LRCs: named projects or recurring issues with state, attempted fixes and ideas).

It is a single-user tool for one machine. It is not a multi-user service.

## Files

| File | Purpose |
| --- | --- |
| `server.py` | FastAPI app and SQLite schema (sessions, turns, dev work, ideas, crashes, observations, LRCs). |
| `observer.py` | Daily script. Reads the DB and records observations (repeated topics, context gaps, project threads, LRC candidates), archives LRCs past their `end_date`, links sessions to LRCs by each LRC's `keywords`. |
| `tuner.py` | Weekly script. Acts on observations: updates `MEMORY.md`, generates `project_state_*.md` files and LRC state summaries with the Claude CLI, prunes old memory entries, promotes LRC candidates. |
| `session_agent.py` | Frequent script (every ~10 min). Closes idle sessions, summarises closed sessions with the Claude CLI, sends crash notifications. |
| `mcp_server.py` | Optional stdio MCP server exposing a subset of the API as tools. |
| `config.py` | All environment/config lookups, as functions (no import-time side effects). |
| `client.py` | stdlib HTTP client used by the scripts; optional Telegram notification. |
| `claude_cli.py` | Builds and runs the Claude CLI command. |
| `examples/` | Example launchd plist and example LRC seed file (placeholders only). |
| `tests/` | pytest suite. |

`observer.py` and `tuner.py` open the SQLite file directly as well as calling
the API, so they must run on the same machine with the same `REMEMBER_BOT_DB`.
Nothing schedules the scripts for you; use cron or launchd (see `examples/`).

## Install and run

Python 3.11 or newer.

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python server.py            # serves http://127.0.0.1:8766
curl http://127.0.0.1:8766/health
```

Scripts, run from this directory while the server is up:

```sh
.venv/bin/python observer.py
.venv/bin/python tuner.py
.venv/bin/python session_agent.py
```

Optional MCP wrapper: `pip install -r requirements-mcp.txt`, then register
`<venv python> <path>/mcp_server.py` as a stdio MCP server in your client.

Development:

```sh
.venv/bin/pip install -r requirements.txt -r requirements-dev.txt
.venv/bin/ruff check . && .venv/bin/pytest -q
```

Interactive API docs are served at `/docs` while the server is running.

## Configuration

Everything is read from environment variables. The three secrets
(`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `REMEMBER_BOT_API_TOKEN`) may
instead be put in a `KEY=VALUE` secrets file; the environment wins.

| Variable | Default | Meaning |
| --- | --- | --- |
| `REMEMBER_BOT_DB` | `remember.db` next to the code | SQLite database path. |
| `REMEMBER_BOT_HOST` | `127.0.0.1` | Address the server binds to. |
| `REMEMBER_BOT_PORT` | `8766` | Port the server binds to. |
| `REMEMBER_BOT_URL` | `http://<host>:<port>` | Base URL the scripts and MCP wrapper call. |
| `REMEMBER_BOT_API_TOKEN` | unset (no auth) | Shared bearer token, see Security. |
| `REMEMBER_BOT_SECRETS_FILE` | `~/.config/remember-bot/secrets.env` | Secrets file location. |
| `REMEMBER_BOT_MEMORY_DIR` | `~/.remember-bot/memory` | Flat memory files: `USER.md`, `MEMORY.md`, `project_state_*.md`. |
| `REMEMBER_BOT_SEED_FILE` | unset (no seed rows) | JSON list of LRCs inserted at startup if the `lrc` table is empty. See `examples/seed-lrcs.example.json`. |
| `REMEMBER_BOT_TUNER_LOG` | `tuner-log.md` next to the database | The tuner's run log. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | unset | Optional notifications. If either is missing, notifications are skipped with a log line. |
| `CLAUDE_BIN` | `claude` found on `PATH` | Claude CLI used by the tuner and session agent. If none is found, those steps are skipped. |
| `REMEMBER_BOT_WORK_DIR` | unset (inherit) | Working directory for the Claude subprocess. |
| `REMEMBER_BOT_CLAUDE_SKIP_PERMISSIONS` | off | See "Claude invocation". |
| `REMEMBER_BOT_GIT_COMMIT` | off | See "Git". |
| `REMEMBER_BOT_GIT_PUSH` | off | See "Git". `REMEMBER_TUNER_PUSH` is accepted as a legacy alias. |
| `REMEMBER_BOT_GIT_REMOTE`, `REMEMBER_BOT_GIT_BRANCH` | unset | Required for a push. |

Flags are on when set to `1`, `true`, `yes` or `on`.

## Security

- The server binds to `127.0.0.1` by default and has **no authentication by
  default**. Any user or process on the machine can read and write everything
  it stores, including full conversation text.
- Do not expose it through a reverse proxy, tunnel or a non-loopback
  `REMEMBER_BOT_HOST` without setting `REMEMBER_BOT_API_TOKEN`.
- With `REMEMBER_BOT_API_TOKEN` set, every path except `GET /health` requires
  `Authorization: Bearer <token>` (compared with `hmac.compare_digest`). The
  scripts and the MCP wrapper send the header when the variable is set.
- The token is one shared secret, not user authentication: no users, scopes,
  rotation or rate limiting, and the server itself speaks plain HTTP. The
  SQLite file and memory files are not encrypted and are readable by anyone
  with file access.
- Data sent to `GET /context` consumers and to the Claude CLI includes stored
  conversation text. Treat it as untrusted input for any agent that reads it.

### Claude invocation

The tuner and session agent need text back from a prompt and nothing else.
By default they run `claude --print --tools "" --strict-mcp-config` with the
prompt on stdin: no built-in tools and no MCP servers.

`REMEMBER_BOT_CLAUDE_SKIP_PERMISSIONS=1` switches back to the legacy
`claude --print --dangerously-skip-permissions`. **Warning:** that gives the
CLI every tool with no permission checks while it processes prompts built from
stored conversations. Leave it off unless you know you need it.

### Git

The tuner never runs git unless asked to.

- `REMEMBER_BOT_GIT_COMMIT=1`: after a run that changed something, `git add`
  and `git commit` are run inside the memory directory, limited to that
  directory. The memory directory must be inside a git repository you set up.
- `REMEMBER_BOT_GIT_PUSH=1`: additionally `git push <remote> HEAD:refs/heads/<branch>`
  using `REMEMBER_BOT_GIT_REMOTE` and `REMEMBER_BOT_GIT_BRANCH`. It requires
  the commit flag, and if either name is missing the push is skipped. There
  is no bare `git push`.

The tuner's run log can contain topics from your conversations. It is written
to `REMEMBER_BOT_TUNER_LOG`, not to any tracked file; keep it out of version
control.

## Known limitations

- One global "active session"; concurrent clients share it.
- Foreign keys are not enforced by SQLite; the API checks session and LRC ids
  on the paths that take them.
- `/context` only trims memory lines to approach `max_tokens`; the response can
  still be larger. Token counts are a `characters / 4` estimate.
- `/search` is a substring `LIKE` scan, not full-text search.
- The observer's topic detection is plain word n-gram counting and is noisy.
- LRC `status` is free text; only `active` is listed and injected.

## What is tested, and what is not

`pytest` covers: config loading (environment over file, file parsing, missing
values, defaults), the bearer-token check, API smoke tests against a temporary
database through FastAPI's `TestClient`, input bounds, the seed file, the
Claude command construction and opt-in flag, the git opt-ins (with
`subprocess` mocked), the tuner's run log and memory-file edits, the HTTP
client's headers, keyword-based LRC linking, LRC expiry, and the session
agent's summary parsing and crash-notification rule.

Not tested:

- Any real call to the Claude CLI. The restricted flags were chosen from the
  CLI's `--help` output and have not been exercised end to end here.
- Real Telegram delivery and real `git` commands (both are mocked).
- `mcp_server.py` (the `mcp` package is not a test dependency).
- The observer's n-gram detectors and the tuner's Claude-driven steps
  (project state files, LRC candidate promotion, LRC state updates) and the
  `main()` flows of all three scripts.
- Upgrading a database created by an older schema, concurrent writers, load.
- The example launchd plist.
