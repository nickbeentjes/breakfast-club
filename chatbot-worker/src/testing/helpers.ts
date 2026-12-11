// Test-only helpers. Nothing here touches the network: OpenAI, MongoDB and
// GitHub are replaced by in-memory fakes passed to createApp().
import { mock } from "node:test";
import type { Hono } from "hono";
import { createApp } from "../app.js";
import type { AppEnv, ChatChunk, Deps, Env, HistoryMessage } from "../types.js";

/** Obviously fake credentials. */
export const TOKEN_A = "test-token-a";
export const TOKEN_B = "test-token-b";

export function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    TOKEN_MAP: JSON.stringify({ [TOKEN_A]: "professional", [TOKEN_B]: "public" }),
    OPENAI_API_KEY: "test-openai-key",
    MONGODB_URI: "mongodb://example.invalid",
    GITHUB_TOKEN: "test-github-token",
    GITHUB_OWNER: "test-owner",
    GITHUB_PRIVATE_REPO: "test-repo",
    ...overrides,
  };
}

export interface ChatCall {
  systemPrompt: string;
  history: HistoryMessage[];
  message: string;
}

export interface Harness {
  app: Hono<AppEnv>;
  /** Arguments of every fake OpenAI call. Empty means no paid call was made. */
  chatCalls: ChatCall[];
  auditCalls: Array<{ query: string; projectionName: string }>;
  /** Mutable fake clock (ms). */
  clock: { now: number };
  /** POST /chat with the given env; resolves background (waitUntil) work first. */
  post(init: PostInit): Promise<Response>;
}

export interface PostInit {
  env?: Env;
  token?: string | null;
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
  path?: string;
}

async function* chunks(parts: string[]): AsyncIterable<ChatChunk> {
  for (const content of parts) yield { choices: [{ delta: { content } }] };
}

export function makeHarness(overrides: Partial<Deps> = {}): Harness {
  const chatCalls: ChatCall[] = [];
  const auditCalls: Harness["auditCalls"] = [];
  const clock = { now: 1_000_000 };
  const deps: Deps = {
    getIdentity: async (projectionName) => `## persona (${projectionName})`,
    createChatStream: async (systemPrompt, history, message) => {
      chatCalls.push({ systemPrompt, history, message });
      return chunks(["Hello", ", ", "world"]);
    },
    appendAudit: async (query, projectionName) => {
      auditCalls.push({ query, projectionName });
    },
    now: () => clock.now,
    ...overrides,
  };
  const app = createApp(deps);

  async function post(init: PostInit): Promise<Response> {
    const headers: Record<string, string> = { "Content-Type": "application/json", ...init.headers };
    const token = init.token === undefined ? TOKEN_A : init.token;
    if (token !== null) headers.Authorization = `Bearer ${token}`;
    const background: Promise<unknown>[] = [];
    const executionCtx = {
      waitUntil: (p: Promise<unknown>) => void background.push(p),
      passThroughOnException: () => undefined,
      props: {},
    };
    const res = await app.request(
      init.path ?? "/chat",
      {
        method: "POST",
        headers,
        body: init.rawBody ?? JSON.stringify(init.body ?? { message: "hello" }),
      },
      init.env ?? makeEnv(),
      executionCtx as unknown as ExecutionContext
    );
    await Promise.all(background);
    return res;
  }

  return { app, chatCalls, auditCalls, clock, post };
}

const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug", "trace"] as const;

/** Replace every console method with a recorder; returns everything logged as one string. */
export function spyOnConsole(): { output: () => string; restore: () => void } {
  const spies = CONSOLE_METHODS.map((name) => mock.method(console, name, () => undefined));
  return {
    output: () =>
      spies
        .flatMap((spy) => spy.mock.calls.flatMap((call) => call.arguments))
        .map((arg) => (arg instanceof Error ? `${arg.stack}` : typeof arg === "string" ? arg : JSON.stringify(arg)))
        .join("\n"),
    restore: () => spies.forEach((spy) => spy.mock.restore()),
  };
}
