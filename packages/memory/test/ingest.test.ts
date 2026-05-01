import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { MemoryStore } from "../src/store.js";
import { ingestText, ingestFile } from "../src/ingest.js";

describe("ingest", () => {
  let tmpDir: string;
  let store: MemoryStore;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tatya-ingest-test-"));
    store = new MemoryStore(join(tmpDir, "memory.db"));
  });

  afterEach(() => {
    store.close();
  });

  describe("ingestText", () => {
    it("ingests plain text into memory store", async () => {
      const id = await ingestText("Hello, this is a test document about AI.", store, {
        source: "test",
      });

      expect(id).toBeDefined();
      expect(typeof id).toBe("string");

      // Search should find it
      const results = await store.search("AI document", 5);
      expect(results.length).toBeGreaterThan(0);
    });

    it("stores metadata with the entry", async () => {
      const id = await ingestText("Test content", store, {
        source: "manual",
        metadata: { author: "test-user" },
      });

      expect(id).toBeDefined();
    });
  });

  describe("ingestFile", () => {
    it("ingests a text file", async () => {
      const filePath = join(tmpDir, "test.txt");
      writeFileSync(filePath, "This is a test file with information about machine learning.");

      const id = await ingestFile(filePath, store);

      expect(id).toBeDefined();
      const results = await store.search("machine learning", 5);
      expect(results.length).toBeGreaterThan(0);
    });

    it("ingests a markdown file", async () => {
      const filePath = join(tmpDir, "doc.md");
      writeFileSync(filePath, "# Test Document\n\nThis is markdown content about neural networks.");

      const id = await ingestFile(filePath, store);
      expect(id).toBeDefined();
    });

    it("includes file metadata", async () => {
      const filePath = join(tmpDir, "meta.txt");
      writeFileSync(filePath, "Content for metadata test.");

      const id = await ingestFile(filePath, store, {
        metadata: { category: "test" },
      });

      expect(id).toBeDefined();
    });
  });
});
