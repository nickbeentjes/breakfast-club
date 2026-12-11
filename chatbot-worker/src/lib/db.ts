import { MongoClient, type Db } from "mongodb";

// One client per isolate, reused across requests.
let client: MongoClient | null = null;

function newClient(mongoUri: string): MongoClient {
  return new MongoClient(mongoUri, {
    maxPoolSize: 1,
    minPoolSize: 0,
    serverSelectionTimeoutMS: 5000,
  });
}

export async function getDb(mongoUri: string, dbName: string): Promise<Db> {
  client ??= newClient(mongoUri);
  // Replace the client if the connection was dropped while the isolate idled.
  try {
    await client.db("admin").command({ ping: 1 });
  } catch {
    await client.close().catch(() => undefined);
    client = newClient(mongoUri);
  }
  await client.connect();
  return client.db(dbName);
}
