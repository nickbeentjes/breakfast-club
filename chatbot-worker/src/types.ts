/**
 * Worker bindings. Secrets are set with `wrangler secret put`; plain vars live
 * in wrangler.toml [vars]. Everything optional here has a documented default.
 */
export interface Env {
  // --- secrets ---
  /** JSON object mapping bearer token -> projection name, e.g. {"<token>":"professional"}. */
  TOKEN_MAP?: string;
  OPENAI_API_KEY?: string;
  MONGODB_URI?: string;
  /** Audit log target. If any of the three is missing, auditing is skipped. */
  GITHUB_TOKEN?: string;
  GITHUB_OWNER?: string;
  GITHUB_PRIVATE_REPO?: string;
  /** Optional. If set, audit hashes are HMAC-SHA256 keyed with this value. */
  AUDIT_HMAC_KEY?: string;

  // --- vars ---
  /** Comma-separated exact origins allowed cross-origin. Unset/empty = none. */
  ALLOWED_ORIGINS?: string;
  /** Requests per window, per IP and per token. Default 20. */
  RATE_LIMIT_MAX?: string;
  /** Window length in seconds. Default 60. */
  RATE_LIMIT_WINDOW_SECONDS?: string;
  /** MongoDB database name. Default "breakfast-club". */
  MONGODB_DB?: string;
}

/** Per-request values set by middleware. */
export type Variables = {
  projectionName: string;
  /** SHA-256 hex of the presented token. Used only as a rate-limit key; never logged. */
  tokenId: string;
};

export type AppEnv = { Bindings: Env; Variables: Variables };

export interface HistoryMessage {
  role: "user" | "assistant";
  content: string;
}

/** The only part of an OpenAI streaming chunk this worker reads. */
export interface ChatChunk {
  choices: Array<{ delta?: { content?: string | null } }>;
}

/**
 * Everything that talks to the outside world, injected so tests can run
 * without network access. Production wiring is in src/index.ts.
 */
export interface Deps {
  getIdentity(projectionName: string, env: Env): Promise<string>;
  createChatStream(
    systemPrompt: string,
    history: HistoryMessage[],
    message: string,
    env: Env
  ): Promise<AsyncIterable<ChatChunk>>;
  appendAudit(query: string, projectionName: string, env: Env): Promise<void>;
  /** Milliseconds since epoch. Defaults to Date.now. */
  now?: () => number;
}
