import { Hono } from "hono";
import { streamText } from "hono/streaming";
import type { AppEnv, ChatChunk, Deps } from "../types.js";
import { authMiddleware } from "../middleware/auth.js";
import { ipKey, rateLimit, tokenKey } from "../middleware/rateLimit.js";
import { FixedWindowLimiter } from "../lib/rateLimit.js";
import { buildSystemPrompt } from "../lib/prompt.js";
import { LIMITS, parseChatBody, readBodyCapped } from "../lib/validate.js";
import { describeError } from "../lib/log.js";

/**
 * POST /chat. Order matters:
 *   1. per-IP rate limit  - before auth, so token guessing is throttled
 *   2. bearer auth        - nothing below runs without a valid token
 *   3. per-token rate limit
 *   4. body size cap and validation
 *   5. identity lookup + OpenAI call (the only paid step)
 *
 * The message text is never logged here; only error class names are.
 */
export function createChatRoute(deps: Deps): Hono<AppEnv> {
  const route = new Hono<AppEnv>();
  const limiter = new FixedWindowLimiter();
  const now = deps.now ?? Date.now;

  route.post(
    "/",
    rateLimit(limiter, now, ipKey),
    authMiddleware,
    rateLimit(limiter, now, tokenKey),
    async (c) => {
      const text = await readBodyCapped(c.req.raw, LIMITS.bodyBytes);
      if (text === null) return c.json({ error: "Request body too large" }, 413);

      const parsed = parseChatBody(text);
      if (!parsed.ok) return c.json({ error: parsed.error }, 400);
      const { message, history } = parsed.value;
      const projectionName = c.get("projectionName");

      let completion: AsyncIterable<ChatChunk>;
      try {
        const identityContext = await deps.getIdentity(projectionName, c.env);
        completion = await deps.createChatStream(
          buildSystemPrompt(identityContext, projectionName),
          history,
          message,
          c.env
        );
      } catch (error) {
        console.error(`chat: upstream failure (${describeError(error)})`);
        return c.json({ error: "Upstream service error" }, 502);
      }

      // Audit in the background; never block or break the streaming response.
      c.executionCtx.waitUntil(deps.appendAudit(message, projectionName, c.env));

      c.header("Cache-Control", "no-store");
      c.header("X-Content-Type-Options", "nosniff");
      return streamText(
        c,
        async (stream) => {
          for await (const chunk of completion) {
            const delta = chunk.choices[0]?.delta?.content ?? "";
            if (delta) await stream.write(delta);
          }
        },
        async (error) => {
          // Headers are already sent, so the client just sees a short reply.
          console.error(`chat: stream interrupted (${describeError(error)})`);
        }
      );
    }
  );

  return route;
}
