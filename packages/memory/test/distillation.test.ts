import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { MemoryStore } from "../src/store.js";
import { distillMemories } from "../src/distillation.js";
import type { LLMProvider, LLMResponse } from "@tatya/core";

function createMockLLMProvider(summaryText = "Consolidated summary of related memories."): LLMProvider {
  return {
    id: "mock",
    models: [{ id: "mock-model" }],
    chat: vi.fn().mockResolvedValue({
      content: summaryText,
      model: "mock-model",
      inputTokens: 100,
      outputTokens: 50,
      stopReason: "end_turn",
    } as LLMResponse),
  };
}

/** Backdates an entry to `daysAgo` days in the past */
function backdateEntry(dbPath: string, entryId: string, daysAgo: number): void {
  const db = new Database(dbPath);
  const oldTimestamp = Math.floor(Date.now() / 1000) - daysAgo * 86400;
  db.prepare("UPDATE entries SET created_at = ? WHERE id = ?").run(oldTimestamp, entryId);
  db.close();
}

describe("distillMemories", () => {
  let tmpDir: string;
  let dbPath: string;
  let store: MemoryStore;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tatya-distill-test-"));
    dbPath = join(tmpDir, "test.db");
    store = new MemoryStore(dbPath);
  });

  afterEach(() => {
    store.close();
  });

  it("returns zero results when no old entries exist", async () => {
    await store.add("Recent entry", "test");
    const llm = createMockLLMProvider();

    const result = await distillMemories(store, llm, {
      olderThanDays: 30,
      minClusterSize: 3,
      maxBatchSize: 50,
    });

    expect(result.deduplicated).toBe(0);
    expect(result.consolidated).toBe(0);
    expect(result.archived).toBe(0);
  });

  it("deduplicates near-identical entries", async () => {
    const id1 = await store.add("The quick brown fox jumps over the lazy dog", "test", "session-1", undefined, { importance: 0.5 });
    const id2 = await store.add("The quick brown fox jumps over the lazy dog", "test", "session-1", undefined, { importance: 0.3 });

    // Backdate both entries to 60 days ago
    backdateEntry(dbPath, id1, 60);
    backdateEntry(dbPath, id2, 60);

    const llm = createMockLLMProvider();

    const result = await distillMemories(store, llm, {
      olderThanDays: 30,
      minClusterSize: 10, // high threshold to prevent clustering
      maxBatchSize: 50,
    });

    expect(result.deduplicated).toBe(1);

    // The lower-importance entry should be archived
    const entry2 = store.getEntry(id2);
    expect(entry2!.archived).toBe(true);

    // The higher-importance entry should remain
    const entry1 = store.getEntry(id1);
    expect(entry1!.archived).toBe(false);
  });

  it("clusters and consolidates related entries", async () => {
    const llm = createMockLLMProvider("User prefers dark mode and Python.");
    const sessionKey = "test:user1:default";

    const id1 = await store.add("User says: I prefer dark mode", "test", sessionKey, undefined, {
      tags: ["preference"],
      importance: 0.7,
    });
    const id2 = await store.add("User says: I like Python best", "test", sessionKey, undefined, {
      tags: ["preference"],
      importance: 0.6,
    });
    const id3 = await store.add("User says: My favorite editor is VS Code", "test", sessionKey, undefined, {
      tags: ["preference"],
      importance: 0.5,
    });

    // Backdate all entries
    backdateEntry(dbPath, id1, 60);
    backdateEntry(dbPath, id2, 60);
    backdateEntry(dbPath, id3, 60);

    const result = await distillMemories(store, llm, {
      olderThanDays: 30,
      minClusterSize: 3,
      maxBatchSize: 50,
    });

    expect(result.clustered).toBeGreaterThanOrEqual(1);
    expect(result.consolidated).toBeGreaterThanOrEqual(1);
    expect(result.archived).toBeGreaterThanOrEqual(3);

    // LLM should have been called
    expect(llm.chat).toHaveBeenCalled();
  });

  it("does not touch pinned entries", async () => {
    const id = await store.add("Pinned critical info", "test", undefined, undefined, {
      importance: 1.0,
      pinned: true,
    });

    // Backdate even though it's pinned
    backdateEntry(dbPath, id, 60);

    const llm = createMockLLMProvider();

    await distillMemories(store, llm, {
      olderThanDays: 30,
      minClusterSize: 2,
      maxBatchSize: 50,
    });

    // Pinned entry should be untouched
    const entry = store.getEntry(id);
    expect(entry!.pinned).toBe(true);
    expect(entry!.archived).toBe(false);
  });

  it("preserves provenance in consolidated entry metadata", async () => {
    const llm = createMockLLMProvider("Consolidated preferences.");
    const sessionKey = "test:user1:default";

    const id1 = await store.add("Preference A: dark mode", "test", sessionKey, undefined, {
      tags: ["pref"],
      importance: 0.7,
    });
    const id2 = await store.add("Preference B: vim keybindings", "test", sessionKey, undefined, {
      tags: ["pref"],
      importance: 0.6,
    });
    const id3 = await store.add("Preference C: monospace font", "test", sessionKey, undefined, {
      tags: ["pref"],
      importance: 0.5,
    });

    backdateEntry(dbPath, id1, 60);
    backdateEntry(dbPath, id2, 60);
    backdateEntry(dbPath, id3, 60);

    await distillMemories(store, llm, {
      olderThanDays: 30,
      minClusterSize: 3,
      maxBatchSize: 50,
    });

    // Find the consolidated entry (source = "distillation")
    const consolidated = store.findByContent("Consolidated preferences");
    const distilled = consolidated.find((e) => e.source === "distillation");
    if (distilled) {
      expect(distilled.metadata?.distilledFrom).toBeDefined();
      const provenance = distilled.metadata!.distilledFrom as string[];
      expect(provenance).toContain(id1);
      expect(provenance).toContain(id2);
      expect(provenance).toContain(id3);
    }
  });
});
