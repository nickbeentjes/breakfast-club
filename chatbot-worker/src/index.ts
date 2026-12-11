import { createApp } from "./app.js";
import { getIdentityForProjection } from "./lib/identity.js";
import { createChatStream } from "./lib/openai.js";
import { appendAuditEntry } from "./lib/audit.js";

// Production wiring. The app (and its in-memory rate limiter) is created once
// per isolate.
export default createApp({
  getIdentity: getIdentityForProjection,
  createChatStream,
  appendAudit: (query, projectionName, env) => appendAuditEntry(query, projectionName, env),
});
