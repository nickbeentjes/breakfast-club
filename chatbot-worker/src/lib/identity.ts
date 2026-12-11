import { getDb } from "./db.js";
import type { Env } from "../types.js";
import {
  applyProjectionFilter,
  formatIdentity,
  getProjection,
  type IdentityDoc,
} from "./projections.js";

const DEFAULT_DB_NAME = "breakfast-club";

export async function getIdentityForProjection(
  projectionName: string,
  env: Env
): Promise<string> {
  if (!env.MONGODB_URI) throw new Error("MONGODB_URI is not configured");
  const db = await getDb(env.MONGODB_URI, env.MONGODB_DB || DEFAULT_DB_NAME);
  const docs = await db
    .collection("identity")
    .find({ doc_type: "identity" })
    .project({ section: 1, sensitivity: 1, content: 1, _id: 0 })
    .toArray();

  return formatIdentity(
    applyProjectionFilter(docs as IdentityDoc[], getProjection(projectionName))
  );
}
