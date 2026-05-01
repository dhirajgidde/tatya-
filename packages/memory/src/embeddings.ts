import { createHash } from "node:crypto";
import type Database from "better-sqlite3";

export interface EmbeddingProvider {
  readonly id: string;
  readonly dimensions: number;
  embed(text: string): Promise<Float64Array>;
  embedBatch(texts: string[]): Promise<Float64Array[]>;
}

export interface EmbeddingCacheOptions {
  maxSize?: number;
}

export class EmbeddingCache {
  private lru = new Map<string, Float64Array>();
  private maxSize: number;

  constructor(
    private provider: EmbeddingProvider,
    private db: Database.Database | null,
    options?: EmbeddingCacheOptions,
  ) {
    this.maxSize = options?.maxSize ?? 2000;
  }

  get id(): string {
    return this.provider.id;
  }

  get dimensions(): number {
    return this.provider.dimensions;
  }

  private cacheKey(text: string): string {
    const hash = createHash("sha256").update(text).digest("hex");
    return `${this.provider.id}:${hash}`;
  }

  async embed(text: string): Promise<Float64Array> {
    const key = this.cacheKey(text);

    // Check LRU
    const cached = this.lru.get(key);
    if (cached) {
      // Move to end (most recent)
      this.lru.delete(key);
      this.lru.set(key, cached);
      return cached;
    }

    // Check SQLite cache
    if (this.db) {
      const hash = createHash("sha256").update(text).digest("hex");
      const row = this.db
        .prepare("SELECT embedding FROM embedding_cache WHERE content_hash = ? AND provider = ?")
        .get(hash, this.provider.id) as { embedding: Buffer } | undefined;
      if (row) {
        const vec = new Float64Array(row.embedding.buffer, row.embedding.byteOffset, row.embedding.byteLength / 8);
        this.setLRU(key, vec);
        return vec;
      }
    }

    // Compute
    const vec = await this.provider.embed(text);

    // Store in SQLite cache
    if (this.db) {
      const hash = createHash("sha256").update(text).digest("hex");
      const buf = Buffer.from(vec.buffer);
      this.db
        .prepare("INSERT OR REPLACE INTO embedding_cache (content_hash, embedding, model, provider) VALUES (?, ?, ?, ?)")
        .run(hash, buf, "default", this.provider.id);
    }

    this.setLRU(key, vec);
    return vec;
  }

  async embedBatch(texts: string[]): Promise<Float64Array[]> {
    return Promise.all(texts.map((t) => this.embed(t)));
  }

  private setLRU(key: string, vec: Float64Array): void {
    if (this.lru.size >= this.maxSize) {
      // Delete oldest entry
      const first = this.lru.keys().next().value!;
      this.lru.delete(first);
    }
    this.lru.set(key, vec);
  }
}

export async function createEmbeddingProvider(
  providerName: string,
  options?: {
    openaiApiKey?: string;
    geminiApiKey?: string;
    localModelPath?: string;
  },
): Promise<EmbeddingProvider | null> {
  if (providerName === "openai") {
    if (!options?.openaiApiKey) return null;
    const { OpenAIEmbeddingProvider } = await import("./embeddings-openai.js");
    return new OpenAIEmbeddingProvider(options.openaiApiKey);
  }

  if (providerName === "gemini") {
    if (!options?.geminiApiKey) return null;
    const { GeminiEmbeddingProvider } = await import("./embeddings-gemini.js");
    return new GeminiEmbeddingProvider(options.geminiApiKey);
  }

  if (providerName === "local") {
    try {
      const { LocalEmbeddingProvider } = await import("./embeddings-local.js");
      return new LocalEmbeddingProvider(options?.localModelPath);
    } catch {
      return null;
    }
  }

  if (providerName === "auto") {
    // Try local → gemini (free) → openai
    try {
      const { LocalEmbeddingProvider } = await import("./embeddings-local.js");
      const provider = new LocalEmbeddingProvider(options?.localModelPath);
      // Quick test to verify the model loads
      await provider.embed("test");
      return provider;
    } catch {
      // Local not available, try cloud providers
    }

    if (options?.geminiApiKey) {
      const { GeminiEmbeddingProvider } = await import("./embeddings-gemini.js");
      return new GeminiEmbeddingProvider(options.geminiApiKey);
    }

    if (options?.openaiApiKey) {
      const { OpenAIEmbeddingProvider } = await import("./embeddings-openai.js");
      return new OpenAIEmbeddingProvider(options.openaiApiKey);
    }

    return null;
  }

  return null;
}
