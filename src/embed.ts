import OpenAI from "openai";
import { stubEmbeddingsEnabled } from "./env.js";

export const EMBEDDING_MODEL = "text-embedding-3-small";
export const EMBEDDING_DIMENSIONS = 1536;

let openaiClient: OpenAI | null = null;

function getOpenAI(): OpenAI {
  if (!openaiClient) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error("OPENAI_API_KEY environment variable is not set");
    openaiClient = new OpenAI({ apiKey });
  }
  return openaiClient;
}

/**
 * Embed text with OpenAI, or return a zero vector when STUB_EMBEDDINGS is on.
 *
 * Stub vectors carry no meaning: they let the seed pipeline run without an
 * OpenAI key, but vector search over them is useless (and a zero vector is not
 * a valid cosine-similarity query), so stub mode is for plumbing checks only.
 */
export async function embedText(text: string): Promise<number[]> {
  if (stubEmbeddingsEnabled()) {
    console.error(`[STUB_EMBEDDINGS] returning a zero vector (${text.length} chars of input)`);
    return new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  }
  const openai = getOpenAI();
  const response = await openai.embeddings.create({
    model: EMBEDDING_MODEL,
    input: text,
  });
  return response.data[0].embedding;
}
