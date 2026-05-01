import { describe, it, expect, vi, beforeEach } from "vitest";
import { LLMCache } from "../src/cache.js";
import type { LLMResponse, LLMMessage } from "@tatya/core";

function mockResponse(content = "test response"): LLMResponse {
  return {
    content,
    model: "mock-1",
    inputTokens: 10,
    outputTokens: 5,
    stopReason: "end_turn",
  };
}

describe("LLMCache", () => {
  let cache: LLMCache;

  beforeEach(() => {
    cache = new LLMCache(5, 1000); // max 5 entries, 1s TTL
  });

  it("returns undefined for cache miss", () => {
    const key = LLMCache.buildKey("model", "prompt", []);
    expect(cache.get(key)).toBeUndefined();
  });

  it("returns cached response for cache hit", () => {
    const key = LLMCache.buildKey("model", "prompt", []);
    const response = mockResponse();
    cache.set(key, response);

    expect(cache.get(key)).toEqual(response);
  });

  it("tracks hit/miss stats", () => {
    const key = LLMCache.buildKey("model", "prompt", []);
    cache.get(key); // miss
    cache.set(key, mockResponse());
    cache.get(key); // hit

    const stats = cache.stats();
    expect(stats.hits).toBe(1);
    expect(stats.misses).toBe(1);
    expect(stats.size).toBe(1);
  });

  it("evicts oldest entry when max size reached (LRU)", () => {
    for (let i = 0; i < 6; i++) {
      const key = LLMCache.buildKey("model", `prompt-${i}`, []);
      cache.set(key, mockResponse(`response-${i}`));
    }

    expect(cache.stats().size).toBe(5);
    // First entry should be evicted
    const firstKey = LLMCache.buildKey("model", "prompt-0", []);
    expect(cache.get(firstKey)).toBeUndefined();
    // Last entry should still exist
    const lastKey = LLMCache.buildKey("model", "prompt-5", []);
    expect(cache.get(lastKey)).toBeDefined();
  });

  it("expires entries after TTL", async () => {
    const key = LLMCache.buildKey("model", "prompt", []);
    cache.set(key, mockResponse());

    // Wait for TTL to expire
    await new Promise((r) => setTimeout(r, 1100));

    expect(cache.get(key)).toBeUndefined();
  });

  it("clear() removes all entries and resets stats", () => {
    const key = LLMCache.buildKey("model", "prompt", []);
    cache.set(key, mockResponse());
    cache.get(key);
    cache.clear();

    expect(cache.stats().size).toBe(0);
    expect(cache.stats().hits).toBe(0);
    expect(cache.stats().misses).toBe(0);
  });

  it("generates different keys for different inputs", () => {
    const key1 = LLMCache.buildKey("model-a", "prompt", []);
    const key2 = LLMCache.buildKey("model-b", "prompt", []);
    const key3 = LLMCache.buildKey("model-a", "different", []);

    expect(key1).not.toBe(key2);
    expect(key1).not.toBe(key3);
  });

  it("generates consistent keys for same inputs", () => {
    const messages: LLMMessage[] = [{ role: "user", content: "hello" }];
    const key1 = LLMCache.buildKey("model", "prompt", messages);
    const key2 = LLMCache.buildKey("model", "prompt", messages);

    expect(key1).toBe(key2);
  });
});
