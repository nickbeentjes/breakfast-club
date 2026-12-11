import { Hono } from "hono";
import type { AppEnv, Deps } from "./types.js";
import { corsMiddleware } from "./middleware/cors.js";
import { createChatRoute } from "./routes/chat.js";
import { describeError } from "./lib/log.js";

/** Build the app around injected dependencies (real ones in index.ts, fakes in tests). */
export function createApp(deps: Deps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.use("/*", corsMiddleware);

  // Health check: no auth, touches no upstream service.
  app.get("/health", (c) => c.json({ status: "ok", service: "breakfast-club-chatbot" }));

  app.route("/chat", createChatRoute(deps));

  app.onError((error, c) => {
    console.error(`unhandled error (${describeError(error)})`);
    return c.json({ error: "Internal error" }, 500);
  });

  return app;
}
