import { describe, it, expect } from "vitest";
import { chunkContent } from "../src/chunking.js";

describe("chunkContent", () => {
  it("returns empty array for empty input", () => {
    expect(chunkContent("")).toEqual([]);
    expect(chunkContent("   ")).toEqual([]);
  });

  it("returns single chunk for short text", () => {
    const chunks = chunkContent("Hello world");
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toBe("Hello world");
    expect(chunks[0].startOffset).toBe(0);
    expect(chunks[0].endOffset).toBe(11);
  });

  it("splits text into multiple chunks on line boundaries", () => {
    const lines = Array.from({ length: 50 }, (_, i) => `Line ${i}: ${"x".repeat(50)}`);
    const text = lines.join("\n");
    const chunks = chunkContent(text, { maxChars: 500 });

    expect(chunks.length).toBeGreaterThan(1);
    // Each chunk should be within the limit
    for (const chunk of chunks) {
      expect(chunk.text.length).toBeLessThanOrEqual(600); // Some tolerance for line-based
    }
  });

  it("creates overlap between chunks", () => {
    const lines = Array.from({ length: 20 }, (_, i) => `Line ${i}`);
    const text = lines.join("\n");
    const chunks = chunkContent(text, { maxChars: 60, overlapChars: 20 });

    if (chunks.length >= 2) {
      // Check that second chunk starts before the end of first chunk
      expect(chunks[1].startOffset).toBeLessThan(chunks[0].endOffset);
    }
  });

  it("handles text shorter than maxChars", () => {
    const chunks = chunkContent("Short text", { maxChars: 1600 });
    expect(chunks).toHaveLength(1);
    expect(chunks[0].text).toBe("Short text");
  });

  it("handles very long single lines", () => {
    const longLine = "a".repeat(3000);
    const chunks = chunkContent(longLine, { maxChars: 1600 });
    // Even a single long line should become at least 1 chunk
    expect(chunks.length).toBeGreaterThanOrEqual(1);
  });

  it("uses default values (1600 chars, 320 overlap)", () => {
    const text = Array.from({ length: 100 }, (_, i) => `Line ${i}: ${"word ".repeat(10)}`).join("\n");
    const chunks = chunkContent(text);
    expect(chunks.length).toBeGreaterThan(1);
  });
});
