/**
 * Create the Atlas Vector Search index used by the identity_query tool.
 *
 * Usage: npm run create-index
 * Requires MONGODB_URI (from the environment or .env) pointing at an Atlas
 * cluster; plain MongoDB without Atlas Search does not support this command.
 */
import { MongoClient } from "mongodb";
import { EMBEDDING_DIMENSIONS } from "../src/embed.js";
import { loadDotEnv } from "../src/env.js";

loadDotEnv();

async function main(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI not set");
  const dbName = process.env.MONGODB_DB_NAME ?? "breakfast-club";

  const client = new MongoClient(uri);
  await client.connect();
  console.error("Connected to MongoDB Atlas");

  const db = client.db(dbName);
  // createSearchIndex needs the collection to exist; creating it is a no-op if it does.
  const existing = await db.listCollections({ name: "identity" }).toArray();
  if (existing.length === 0) {
    await db.createCollection("identity");
  }
  const collection = db.collection("identity");

  try {
    const result = await collection.createSearchIndex({
      name: "identity_vector_index",
      type: "vectorSearch",
      definition: {
        fields: [
          { type: "vector", path: "embedding", numDimensions: EMBEDDING_DIMENSIONS, similarity: "cosine" },
          { type: "filter", path: "doc_type" },
          { type: "filter", path: "sensitivity" },
        ],
      },
    });
    console.error("Vector search index created:", result);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes("already exists")) {
      console.error("Index already exists, nothing to do");
    } else {
      throw e;
    }
  } finally {
    await client.close();
    console.error("Done");
  }
}

main().catch((err: unknown) => {
  console.error("Failed:", err);
  process.exit(1);
});
