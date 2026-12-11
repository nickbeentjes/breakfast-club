# chatbot-worker

A Cloudflare Worker (Hono, TypeScript) that answers questions about a person's
professional profile. A caller presents a bearer token; the token selects a
"projection" (a fixed allow-list of profile sections and fields); the worker
loads the matching profile documents from MongoDB, puts only the allowed fields
into an OpenAI system prompt, and streams the model's reply back as plain text.
A small static chat page in `public/` is served from the same origin.

Read "What has not been verified" at the bottom before relying on any of this.

## Endpoints

| Method | Path      | Auth         | Notes |
| ------ | --------- | ------------ | ----- |
| GET    | `/health` | none         | Returns a static JSON body. Calls no upstream service. |
| POST   | `/chat`   | bearer token | JSON body `{ "message": string, "history"?: [{ "role": "user" \| "assistant", "content": string }] }`. Responds with a `text/plain` stream. |
| GET    | `/`       | none         | Static chat page from `public/` (served by Cloudflare's asset handling, not by the Worker code). |

`POST /chat` status codes: 200 stream, 400 invalid body, 401 missing/unknown
token, 403 token mapped to a forbidden or unknown projection, 413 body too
large, 429 rate limited (with `Retry-After`), 500 `TOKEN_MAP` is malformed (or an unexpected error),
502 MongoDB or OpenAI call failed (generic message, no upstream detail).

If the upstream fails after streaming has started, the status is already 200
and the client just receives a truncated reply.

## Auth model

- `TOKEN_MAP` is a JSON object mapping token to projection name, for example
  `{"<token-1>":"professional","<token-2>":"public"}`. Generate tokens with
  `openssl rand -hex 32`.
- The token is accepted only in `Authorization: Bearer <token>`. A `?token=`
  query parameter is ignored (and so gets a 401).
- No valid token means no OpenAI call. There is no anonymous access to `/chat`.
- Two projections exist: `public` and `professional` (`src/lib/projections.ts`).
  A token mapped to `personal` or `owner`, or to any name that is not defined,
  gets a 403. An unset or empty `TOKEN_MAP` makes every request a 401.
- Token comparison hashes the presented token and each configured token with
  SHA-256 and compares the digests in full, without stopping at the first
  mismatch. This removes the obvious early-exit timing leak. It has not been
  measured and is not a formally constant-time implementation.
- Tokens are long-lived shared secrets. There is no expiry and no revocation
  other than editing `TOKEN_MAP`.

What a projection does and does not guarantee: documents and fields outside
the projection are filtered out before the prompt is built, so the model never
receives them. Within the projection, the "out of scope" rules in the system
prompt are instructions to a model, not an enforcement mechanism; assume a
determined caller can get the model to repeat anything that was placed in its
context.

### Bundled UI and the token

The page expects a link of the form `https://<worker-host>/#token=<token>`. The
fragment is not sent to the server or in `Referer` headers. The script reads it,
removes it from the address bar with `history.replaceState`, and keeps the token
in a JavaScript variable only. Trade-off: reloading the page loses the token
and the visitor needs the original link again. `sessionStorage` would survive a
reload but would leave the token readable by any script on the origin for the
life of the tab, so it is not used. The link itself is still a credential:
anyone who obtains it (chat logs, email, screenshots) can use it, and a browser
may record the full URL in its history before the script runs.

Model output is inserted with `textContent`, never as HTML.

## Configuration

Secrets are set with `wrangler secret put <NAME>`; for local `wrangler dev`
copy `.dev.vars.example` to `.dev.vars`. Plain vars are in `wrangler.toml`.

| Name | Kind | Default | Purpose |
| ---- | ---- | ------- | ------- |
| `TOKEN_MAP` | secret | unset (all requests 401) | JSON object: token -> projection. |
| `OPENAI_API_KEY` | secret | unset (502) | OpenAI key. |
| `MONGODB_URI` | secret | unset (502) | MongoDB connection string. |
| `GITHUB_TOKEN`, `GITHUB_OWNER`, `GITHUB_PRIVATE_REPO` | secret | unset (audit skipped) | Repo that receives the audit file. |
| `AUDIT_HMAC_KEY` | secret | unset | If set, audit hashes are HMAC-SHA256 with this key. |
| `ALLOWED_ORIGINS` | var | empty | Comma-separated exact origins allowed cross-origin. |
| `RATE_LIMIT_MAX` | var | `20` | Requests per window, per IP and per token. |
| `RATE_LIMIT_WINDOW_SECONDS` | var | `60` | Window length. |
| `MONGODB_DB` | var | `breakfast-club` | Database name. |

Invalid rate-limit values (non-numeric, zero, negative) fall back to the
defaults. The model (`gpt-4o-mini`) and the reply cap (`max_completion_tokens`
= 512) are constants in `src/lib/openai.ts`.

## CORS

`ALLOWED_ORIGINS` is an exact-match allow-list (`https://app.example.com`, no
wildcards or patterns; `*` matches nothing). A listed origin is echoed in
`Access-Control-Allow-Origin`; preflights allow only `POST, OPTIONS` and the
`Authorization, Content-Type` headers. Credentials mode is not enabled. With
the variable unset or empty, no `Access-Control-*` header is ever sent, so
browsers on other origins cannot call the API; the same-origin bundled UI does
not need CORS.

CORS is a browser control. It does nothing against curl or a script; the
bearer token is the access control.

## Rate limiting (best effort only)

A fixed-window counter (`src/lib/rateLimit.ts`) is applied to `POST /chat`
twice: per client IP (`CF-Connecting-IP`) before auth, so token guessing is
throttled, and per token after auth. Both use the same limit and window. Over
the limit returns 429 with `Retry-After` in seconds.

Limits of this design, stated plainly:

- Counters live in the memory of one Worker isolate. They reset whenever the
  isolate is recycled, and they are not shared across isolates or Cloudflare
  locations. A client spread over N isolates can get up to N times the limit.
- A fixed window allows up to twice the limit across a window boundary.
- The map holds at most 5000 keys; when full, expired then oldest keys are
  evicted, so a flood of distinct keys can reset a live counter early.
- Requests without `CF-Connecting-IP` (local dev) share one bucket.
- Every `POST /chat` counts against the IP, including ones later rejected.

So this is a brake on casual abuse, not a spending guarantee. For a hard limit
use Cloudflare's Rate Limiting binding or WAF rate-limiting rules, or move the
counters into a Durable Object, and set a spend cap on the OpenAI key.

## Input caps

Enforced in `src/lib/validate.ts` after auth; lengths are JavaScript string
lengths (UTF-16 code units):

- body: 32 KiB, checked against `Content-Length` and against the bytes actually
  read (413)
- `message`: non-blank string, at most 2000 characters
- `history`: optional array, at most 10 items, each exactly
  `{role: "user" | "assistant", content: string <= 2000}`, at most 8000
  characters in total; extra keys are dropped
- any other role, including `system`, rejects the whole request (400)
- malformed JSON or a non-object body: 400

History is supplied by the client, so a client can fabricate earlier
"assistant" turns. It cannot add system messages.

## What is logged and audited

- Console logs contain fixed strings plus, for failures, the error class name
  and an HTTP status if the error has one. Message text, history, tokens and
  upstream error messages are not logged by this code. (Cloudflare's own
  request logging, if enabled on the account, is outside this code.)
- After a successful OpenAI call is started, one line is appended to
  `audit/recruiter-queries.jsonl` in the configured GitHub repo:
  `{"timestamp", "projection", "query_hash", "hash_alg"}`. No message text or
  preview is stored.
- `query_hash` is a plain unsalted SHA-256 of the message unless
  `AUDIT_HMAC_KEY` is set. An unsalted hash of a short question can be
  confirmed by anyone who can read the file and guess the question; set the
  HMAC key if that matters.
- The append is a read-modify-write of one file. Concurrent requests can
  collide; the losing entry is dropped (a failure line is logged) and not
  retried. Audit failures never fail the chat request. The audit log is
  therefore not a complete record.

## Development

```sh
npm ci
npm run typecheck   # tsc --noEmit (strict, noUnused*, noImplicitReturns)
npm test            # node:test via tsx; see scripts/run-tests.mjs
npm run build       # wrangler deploy --dry-run --outdir=dist (bundle only)
```

There is no ESLint setup; `typecheck` is the only static check.

Tests use in-memory fakes for OpenAI, MongoDB access and Octokit, injected
through `createApp(deps)` (`src/app.ts`), and do not touch the network. They
cover auth (401/403/500 paths, query-string token rejected), CORS, the rate
limiter with a fake clock, body validation, audit entry contents, and that no
`console` call receives message text or tokens. The test script lists the test
files itself because the Node 20 test runner does not expand globs.

## What has not been verified

What was run: `npm ci`, `npm run typecheck` and `npm test` from a clean copy on
Node 20 and Node 22 (macOS), and `wrangler deploy --dry-run`, which bundles
successfully.

What was not:

- The worker has not been deployed or run under `wrangler dev` in this
  hardened form. Nothing here was exercised against a real MongoDB, OpenAI,
  GitHub or Cloudflare.
- `src/lib/db.ts`, `src/lib/identity.ts` (the query itself), `src/lib/openai.ts`
  and the real Octokit client are not covered by tests; only their fakes are.
- Whether the MongoDB Node driver works inside the Workers runtime with this
  configuration is untested. The dry-run bundle prints an esbuild warning about
  a `whatwg-url` default import in the driver's dependency chain.
- The chat page has not been tested in a browser. The tests only check its
  source text for a few patterns (no `innerHTML`, fragment handling present).
- Rate limiting has only been tested in-process with a fake clock, never on
  real isolates.
- Token-comparison timing has not been measured.
