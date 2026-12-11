import type { HistoryMessage } from "../types.js";

/**
 * Input caps for POST /chat. "Chars" are JavaScript string length (UTF-16
 * code units), not bytes or tokens.
 */
export const LIMITS = {
  bodyBytes: 32 * 1024,
  messageChars: 2000,
  historyItems: 10,
  historyItemChars: 2000,
  historyTotalChars: 8000,
} as const;

export type ParseResult =
  | { ok: true; value: { message: string; history: HistoryMessage[] } }
  | { ok: false; error: string };

const fail = (error: string): ParseResult => ({ ok: false, error });

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Read the request body as text, giving up once it exceeds `maxBytes`.
 * Content-Length is checked first as a cheap reject, but is not trusted: the
 * stream is counted as it is read, so a missing or false header cannot make
 * the worker buffer an unbounded body. Returns null when the cap is exceeded.
 */
export async function readBodyCapped(req: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!req.body) return "";

  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

/**
 * Validate the JSON body of POST /chat. Error strings are fixed text and never
 * echo any part of the input.
 *
 * Only "user" and "assistant" history roles are accepted; anything else,
 * including "system", rejects the whole request, so a client cannot add
 * system messages to the prompt. (History is still client-supplied: a client
 * can invent earlier assistant turns. The system prompt and the projection
 * filter, not the history, are what bound which data the model is given.)
 */
export function parseChatBody(text: string): ParseResult {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return fail("Body must be valid JSON");
  }
  if (!isPlainObject(body)) return fail("Body must be a JSON object");

  const { message, history } = body;
  if (typeof message !== "string" || message.trim().length === 0) {
    return fail("message is required");
  }
  if (message.length > LIMITS.messageChars) {
    return fail(`message exceeds ${LIMITS.messageChars} characters`);
  }

  const validated: HistoryMessage[] = [];
  if (history !== undefined) {
    if (!Array.isArray(history)) return fail("history must be an array");
    if (history.length > LIMITS.historyItems) {
      return fail(`history exceeds ${LIMITS.historyItems} items`);
    }
    let total = 0;
    for (const item of history as unknown[]) {
      if (!isPlainObject(item)) return fail("history items must be objects");
      const { role, content } = item;
      if (role !== "user" && role !== "assistant") {
        return fail('history role must be "user" or "assistant"');
      }
      if (typeof content !== "string") return fail("history content must be a string");
      if (content.length > LIMITS.historyItemChars) {
        return fail(`history item exceeds ${LIMITS.historyItemChars} characters`);
      }
      total += content.length;
      // Rebuild the object so unknown keys are not forwarded upstream.
      validated.push({ role, content });
    }
    if (total > LIMITS.historyTotalChars) {
      return fail(`history exceeds ${LIMITS.historyTotalChars} characters in total`);
    }
  }

  return { ok: true, value: { message, history: validated } };
}
