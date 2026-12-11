# Breakfast Club

[![CI](https://github.com/nickbeentjes/breakfast-club/actions/workflows/ci.yml/badge.svg)](https://github.com/nickbeentjes/breakfast-club/actions/workflows/ci.yml)

An MCP server that serves one person's identity profile (persona, skills,
projects, values) to AI assistants, so that a new session does not start
without context. The profile is stored in MongoDB Atlas, one document per
section, each with an OpenAI embedding for semantic search. **Projections**
are allowlists that decide which sections, sensitivity levels and fields a
given audience may see.

This is a small personal project, not a product. Read "Limitations" and
"Verification status" before relying on it.

## Repository layout

| Path | What it is |
|------|------------|
| `src/` | The MCP server (TypeScript, stdio transport) |
| `src/projection/` | Projection loading and the allowlist filter |
| `src/schema/identity.schema.json` | JSON Schema for identity files |
| `projections/` | The three shipped projection definitions |
| `scripts/` | Seed, validate, index-creation and token-count scripts (run with `tsx`) |
| `seed-data/example-identity.json` | A fictional identity ("Alex Example") used by default and in tests |
| `SKILL.md` | Template instructions for an assistant using the tools |
| `chatbot-worker/` | Separate component: Cloudflare Worker chatbot (see below) |
| `remember-bot/` | Separate component: local Python memory service (see below) |
| `.github/workflows/ci.yml` | Lint, typecheck, test and build for all three components |

## Tools

The server registers exactly five tools.

| Tool | Parameters | What it does |
|------|------------|--------------|
| `identity_context` | `max_tokens` (number, default 1200), `projection_name` (string, default `personal`) | Text summary of persona, skills and active projects. Lists at most 3 active projects. `max_tokens` is an estimate (words x 1.3) and only limits how many projects are listed: the first project is always included and persona/skills are never trimmed. The values section is not included. |
| `identity_query` | `question` (string, required), `limit` (number, default 5, clamped to 1-10), `projection_name` (string, default `personal`) | Embeds the question and runs Atlas `$vectorSearch`. Returns whole sections (there are only four documents), ranked by score. The projection is applied after the search, so fewer than `limit` results may come back. |
| `projects_list` | `include_completed` (boolean, default false), `projection_name` (string, default `personal`) | Active projects with status, description and stack; optionally completed projects. |
| `verify_integrity` | none | Reports the git commit SHA and tree SHA of the checkout the server is installed in, and whether it has uncommitted changes. See below for what this does not do. |
| `breakfast_club_status` | `chatbot_url` (string, optional, http/https) | Checks the MongoDB connection (and counts identity documents), reloads the projection files, and, only if `chatbot_url` is given, fetches that Worker's `/health`. |

### What `verify_integrity` is and is not

It tells you which revision of the server and projection code is checked out
where the server runs. It does **not** verify the identity documents in
MongoDB, it is not signed or attested, and it is not tamper-proofing: anyone
who can change the checkout can change the tool. `build/` is not tracked by
git, so a stale build is not detected either. If the server directory is not
the top level of a git checkout, the tool says the revision is unavailable.

### Default projection

`projection_name` defaults to `personal` on every identity tool, and `personal`
allows every section at every sensitivity level. In other words: **any client
connected to this MCP server can read the whole identity, including data
marked `private`, unless it chooses to pass a narrower projection.** The
projection parameter is a filter the caller selects, not access control. The
stdio server is meant for the owner's own assistants; do not expose it to
third parties.

An unknown projection name matches nothing: the tools return no identity data
(fail closed) rather than falling back to another projection.

## Projections

Defined in `projections/*.json` and loaded at startup (restart the server
after editing). A document is returned only if both its section and its
sensitivity are allowed; a field allowlist then keeps only the named top-level
fields of that section.

| Projection | Sections | Sensitivity levels | Field allowlist |
|------------|----------|--------------------|-----------------|
| `personal` | persona, skills, projects, values | public, professional, personal, private | none (all fields) |
| `professional` | persona, skills, projects | public, professional | persona: `name`, `working_style`, `communication_style` |
| `public` | persona, skills | public | persona: `name`; skills: `primary_stack` |

A malformed projection file, or a field allowlist keyed by a section the
projection does not allow, makes loading fail rather than being ignored.

Sensitivity is one label per section (`_sensitivity` in the identity file),
not per field. For example, a persona section labelled `personal` is invisible
to `professional` and `public` regardless of their field allowlists.

## Setup

### 1. Prerequisites

- Node.js 20.19 or newer (required by the `mongodb` 7 driver; CI is set up for 20 and 22)
- A MongoDB Atlas cluster (Vector Search is an Atlas feature)
- An OpenAI API key (embeddings only, `text-embedding-3-small`)

### 2. Install

```sh
git clone https://github.com/nickbeentjes/breakfast-club.git
cd breakfast-club
npm ci
cp .env.example .env
# edit .env: set MONGODB_URI and OPENAI_API_KEY
```

The server and the scripts load `.env` from the repository root if it exists.
Variables already set in the environment take precedence over the file.

`STUB_EMBEDDINGS=1` (or `true`) makes embedding calls return zero vectors
instead of calling OpenAI. That is only useful for checking the plumbing:
vector search over stub vectors is meaningless.

### 3. Create and validate your identity file

```sh
cp seed-data/example-identity.json seed-data/my-identity.json
# edit seed-data/my-identity.json
npm run validate-seed -- seed-data/my-identity.json
```

Everything in `seed-data/` except the example is git-ignored. The scripts take
the identity file as their first argument, or from `IDENTITY_FILE`, and fall
back to the fictional example, so `npm run validate-seed` with no argument
validates the example.

An identity file has four sections, each with a `_sensitivity` label
(`public`, `professional`, `personal` or `private`):

```json
{
  "schema_version": "0.1.0",
  "identity_created": "2025-01-01T00:00:00+00:00",
  "source": "manual",
  "persona":  { "_sensitivity": "public", "name": "...", "communication_style": { "primary": "..." }, "working_style": { "approach": "..." } },
  "skills":   { "_sensitivity": "professional", "primary_stack": {}, "domain_expertise": {} },
  "projects": { "_sensitivity": "professional", "active": [{ "name": "...", "type": "...", "status": "...", "description": "..." }] },
  "values":   { "_sensitivity": "personal", "professional": ["..."] }
}
```

The authoritative definition is `src/schema/identity.schema.json`.

### 4. Create the vector index

```sh
npm run create-index
```

Or create it in the Atlas UI: collection `identity`, index name
`identity_vector_index`, vector field `embedding` with 1536 dimensions and
cosine similarity, filter fields `doc_type` and `sensitivity`.

### 5. Seed

```sh
npm run seed:dry-run -- seed-data/my-identity.json   # prints what would be written
npm run seed -- seed-data/my-identity.json
```

The dry run needs neither MongoDB nor OpenAI. The real run validates the
file, embeds each section and upserts four documents (one per section).
Running it again overwrites them.

### 6. Build and connect a client

```sh
npm run build
```

For Claude Desktop, add to `claude_desktop_config.json` (use the absolute path
of your checkout):

```json
{
  "mcpServers": {
    "breakfast-club": {
      "command": "node",
      "args": ["/absolute/path/to/breakfast-club/build/index.js"],
      "env": {
        "MONGODB_URI": "your-connection-string",
        "MONGODB_DB_NAME": "breakfast-club",
        "OPENAI_API_KEY": "your-key"
      }
    }
  }
}
```

The `env` block can be left out if the checkout has a `.env` file. Restart the
client afterwards. `SKILL.md` is a template you can adapt to tell an assistant
when to call the tools.

## Development

```sh
npm run lint        # ESLint (flat config), src/ and scripts/
npm run typecheck   # tsc over src/, scripts/ and tests
npm test            # node:test via tsx; needs no MongoDB, OpenAI or network
npm run build       # compiles src/ to build/
```

The server logs to stderr only, because stdout carries the MCP protocol.

## Sibling components

These live in the same repository but are separate programs with their own
dependencies and READMEs. The MCP server does not depend on either.

### chatbot-worker

A Cloudflare Worker that answers questions about a projection of the identity.
Callers must present a bearer token; it also has a CORS allow-list, input size
caps and a best-effort, in-memory rate limit (per isolate, so not a hard
limit). Details and deployment: [chatbot-worker/README.md](chatbot-worker/README.md).

### remember-bot

A separate local Python service: SQLite storage behind a FastAPI app bound to
loopback, with no authentication by default, plus an observer script and a
weekly tuner that can call the Claude CLI. Optional features are opt-in through
environment variables. Details: [remember-bot/README.md](remember-bot/README.md).

## Limitations

- Projections are filters selected by the caller, not authentication or
  authorisation (see "Default projection").
- Projection filtering in `identity_query` happens in the server after the
  vector search, not inside the database query.
- Sensitivity is per section; there is no per-field sensitivity.
- The identity is four documents, so "semantic search" ranks four sections.
- Token budgets are word-count estimates, not tokenizer counts.
- Everything that talks to MongoDB Atlas or OpenAI is untested here (see below).

## Verification status

Checked by following this README in a clean copy of the working tree
(macOS, Node 22.22.0, and again with Node 20.20.2 where noted), without a
database or API key:

| Step | Status |
|------|--------|
| `npm ci`, `cp .env.example .env` | Verified |
| `npm run validate-seed` (example, and a copied file passed as argument) | Verified |
| `npm run seed:dry-run` | Verified |
| `npm run lint`, `npm run typecheck`, `npm test` | Verified on Node 22 and Node 20 |
| `npm run build`, then `node build/index.js` over stdio: MCP `initialize`, `tools/list` (five tools and parameters as in the table), `verify_integrity` and `breakfast_club_status` calls | Verified (server also started with a Node 20 binary) |
| Projection files resolve from the compiled `build/` output | Verified (`breakfast_club_status` reports 3 projections) |
| `verify_integrity` in a git checkout / in a copy without `.git` | Verified: returns commit and tree SHA / reports "revision unavailable" |
| `npm run create-index` against Atlas | **Not verified** (no Atlas cluster available; without `MONGODB_URI` it exits with an error, as expected) |
| `npm run seed` writing to MongoDB with real embeddings | **Not verified** (no MongoDB or OpenAI key) |
| `identity_context`, `projects_list`, `identity_query` against real data, including vector search | **Not verified**; only their pure logic and the error path without `MONGODB_URI` are tested |
| Claude Desktop connection | **Not verified** |
| The GitHub Actions workflow | Verified: passes on GitHub-hosted runners (MCP server and chatbot worker on Node 20 and 22, remember-bot on Python 3.11 and 3.12) |

The automated tests contain no fakes of MongoDB or OpenAI; the tests that
would need them are marked as skipped, with the reason.

## License

MIT - see [LICENSE](LICENSE).
