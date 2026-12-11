import OpenAI from "openai";
import type { ChatChunk, Env, HistoryMessage } from "../types.js";

export const OPENAI_MODEL = "gpt-4o-mini";
/** Upper bound on generated tokens per reply, to bound cost per request. */
export const MAX_COMPLETION_TOKENS = 512;

/**
 * `history` has already been validated by parseChatBody: at most 10 items,
 * roles limited to user/assistant. The only system message is the one built
 * here from server-side data.
 */
export async function createChatStream(
  systemPrompt: string,
  history: HistoryMessage[],
  message: string,
  env: Env
): Promise<AsyncIterable<ChatChunk>> {
  if (!env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not configured");
  const openai = new OpenAI({ apiKey: env.OPENAI_API_KEY });

  return openai.chat.completions.create({
    model: OPENAI_MODEL,
    stream: true,
    max_completion_tokens: MAX_COMPLETION_TOKENS,
    messages: [
      { role: "system", content: systemPrompt },
      ...history,
      { role: "user", content: message },
    ],
  });
}
