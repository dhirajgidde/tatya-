import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { MemoryStore } from "../src/store.js";

describe("MemoryStore", () => {
  let tmpDir: string;
  let store: MemoryStore;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tatya-memory-test-"));
    store = new MemoryStore(join(tmpDir, "test.db"));
  });

  afterEach(() => {
    store.close();
  });

  it("adds and retrieves content via FTS search", async () => {
    await store.add("The quick brown fox jumps over the lazy dog", "test");
    const results = await store.search("brown fox");
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].chunkText).toContain("brown fox");
  });

  it("chunks long content into multiple pieces", async () => {
    const longContent = Array.from({ length: 50 }, (_, i) =>
      `Paragraph ${i}: ${"word ".repeat(100)}`
    ).join("\n\n");

    const id = await store.add(longContent, "test");
    expect(id).toBeTruthy();

    // Search should still find content
    const results = await store.search("Paragraph");
    expect(results.length).toBeGreaterThan(0);
  });

  it("stores metadata correctly", async () => {
    await store.add("Test content", "test", "session-1", { key: "value" });
    const results = await store.search("Test content");
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].entry.metadata).toEqual({ key: "value" });
  });

  it("returns empty results for no matches", async () => {
    await store.add("Hello world");
    const results = await store.search("xyznonexistent");
    expect(results).toEqual([]);
  });

  it("works without embedding provider (FTS only)", async () => {
    const ftsStore = new MemoryStore(join(tmpDir, "fts-only.db"), null);
    await ftsStore.add("Testing FTS-only mode");
    const results = await ftsStore.search("FTS-only");
    expect(results.length).toBeGreaterThan(0);
    ftsStore.close();
  });

  // --- Enhanced memory tests ---

  it("adds entries with tags and importance", async () => {
    const id = await store.add("My favorite color is blue", "test", undefined, undefined, {
      tags: ["preference", "color"],
      importance: 0.9,
    });

    const entry = store.getEntry(id);
    expect(entry).toBeDefined();
    expect(entry!.tags).toEqual(["preference", "color"]);
    expect(entry!.importance).toBe(0.9);
    expect(entry!.pinned).toBe(false);
    expect(entry!.archived).toBe(false);
  });

  it("adds pinned entries", async () => {
    const id = await store.add("Critical info", "test", undefined, undefined, {
      importance: 1.0,
      pinned: true,
    });

    const entry = store.getEntry(id);
    expect(entry!.pinned).toBe(true);
  });

  it("search with tag filter", async () => {
    await store.add("I like pizza for dinner", "test", undefined, undefined, {
      tags: ["food", "preference"],
      importance: 0.8,
    });
    await store.add("The weather is sunny today", "test", undefined, undefined, {
      tags: ["weather"],
      importance: 0.5,
    });

    const results = await store.search("like", { tags: ["food"] });
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((r) => r.entry.tags.includes("food"))).toBe(true);
  });

  it("search with importance filter", async () => {
    await store.add("Trivial greeting hello", "test", undefined, undefined, { importance: 0.2 });
    await store.add("Important decision about architecture", "test", undefined, undefined, { importance: 0.9 });

    const results = await store.search("decision architecture", { minImportance: 0.5 });
    for (const r of results) {
      expect(r.entry.importance).toBeGreaterThanOrEqual(0.5);
    }
  });

  it("excludes archived entries from default search", async () => {
    const id = await store.add("Archived secret content", "test");
    store.updateEntry(id, { archived: true });

    const results = await store.search("Archived secret");
    // Archived entry should not appear in default search
    const found = results.find((r) => r.entry.id === id);
    expect(found).toBeUndefined();
  });

  it("includes archived entries when includeArchived is true", async () => {
    const id = await store.add("Archived but searchable content", "test");
    store.updateEntry(id, { archived: true });

    const results = await store.search("Archived searchable", { includeArchived: true });
    const found = results.find((r) => r.entry.id === id);
    expect(found).toBeDefined();
  });

  it("backward-compatible search(query, number)", async () => {
    await store.add("Backward compatible search test", "test");
    const results = await store.search("backward compatible", 3);
    expect(results.length).toBeLessThanOrEqual(3);
  });

  it("updateEntry changes tags and importance", async () => {
    const id = await store.add("Updatable entry", "test");

    store.updateEntry(id, { tags: ["updated", "test"], importance: 0.95 });

    const entry = store.getEntry(id);
    expect(entry!.tags).toEqual(["updated", "test"]);
    expect(entry!.importance).toBe(0.95);
  });

  it("deleteEntry removes entry", async () => {
    const id = await store.add("To be deleted", "test");
    expect(store.getEntry(id)).toBeDefined();

    const deleted = store.deleteEntry(id);
    expect(deleted).toBe(true);
    expect(store.getEntry(id)).toBeUndefined();
  });

  it("listTags aggregates tags from non-archived entries", async () => {
    await store.add("Entry A", "test", undefined, undefined, { tags: ["food", "preference"] });
    await store.add("Entry B", "test", undefined, undefined, { tags: ["food", "health"] });
    await store.add("Entry C", "test", undefined, undefined, { tags: ["work"] });

    const tags = store.listTags();
    const foodTag = tags.find((t) => t.tag === "food");
    expect(foodTag).toBeDefined();
    expect(foodTag!.count).toBe(2);

    const workTag = tags.find((t) => t.tag === "work");
    expect(workTag).toBeDefined();
    expect(workTag!.count).toBe(1);
  });

  it("findByContent returns matching entries", async () => {
    await store.add("Unique findable content about elephants", "test");
    const entries = store.findByContent("elephants");
    expect(entries.length).toBeGreaterThan(0);
    expect(entries[0].content).toContain("elephants");
  });

  it("getEntriesByAge returns old entries", async () => {
    const id = await store.add("Old entry from the past", "test");
    // Backdate the entry to 60 days ago
    const db = new Database(join(tmpDir, "test.db"));
    const oldTimestamp = Math.floor(Date.now() / 1000) - 60 * 86400;
    db.prepare("UPDATE entries SET created_at = ? WHERE id = ?").run(oldTimestamp, id);
    db.close();

    const entries = store.getEntriesByAge(30); // older than 30 days
    expect(entries.length).toBeGreaterThan(0);
    expect(entries[0].id).toBe(id);
  });
});
