import { createHash } from "node:crypto";
import type { LLMResponse, LLMMessage, ToolDefinition } from "@tatya/core";

interface CacheEntry {
  response: LLMResponse;
  createdAt: number;
}

export interface CacheStats {
  hits: number;
  misses: number;
  size: number;
  maxSize: number;
}

export class LLMCache {
  private cache = new Map<string, CacheEntry>();
  private hits = 0;
  private misses = 0;

  constructor(
    private maxSize: number = 500,
    private ttlMs: number = 5 * 60 * 1000,
  ) {}

  static buildKey(
    model: string,
    systemPrompt: string,
    messages: LLMMessage[],
    tools?: ToolDefinition[],
  ): string {
    const payload = JSON.stringify({ model, systemPrompt, messages, tools });
    return createHash("sha256").update(payload).digest("hex");
  }

  get(key: string): LLMResponse | undefined {
    const entry = this.cache.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }
    if (Date.now() - entry.createdAt > this.ttlMs) {
      this.cache.delete(key);
      this.misses++;
      return undefined;
    }
    this.hits++;
    // Move to end for LRU
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.response;
  }

  set(key: string, response: LLMResponse): void {
    // Evict oldest if at capacity
    if (this.cache.size >= this.maxSize) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { response, createdAt: Date.now() });
  }

  clear(): void {
    this.cache.clear();
    this.hits = 0;
    this.misses = 0;
  }

  stats(): CacheStats {
    return {
      hits: this.hits,
      misses: this.misses,
      size: this.cache.size,
      maxSize: this.maxSize,
    };
  }
}
