import { describe, it, expect } from "vitest";
import { chunkText, deriveSessionKey, generateId } from "../src/utils.js";

describe("generateId", () => {
  it("returns a string of the specified length", () => {
    const id = generateId(16);
    expect(id).toHaveLength(16);
  });

  it("defaults to 12 characters", () => {
    const id = generateId();
    expect(id).toHaveLength(12);
  });

  it("generates unique ids", () => {
    const ids = new Set(Array.from({ length: 100 }, () => generateId()));
    expect(ids.size).toBe(100);
  });
});

describe("deriveSessionKey", () => {
  it("combines channelId and from", () => {
    expect(deriveSessionKey("telegram", "123")).toBe("telegram:123");
  });
});

describe("chunkText", () => {
  it("returns single chunk if under limit", () => {
    expect(chunkText("hello", 100)).toEqual(["hello"]);
  });

  it("splits on newline when possible", () => {
    const text = "line1\nline2\nline3";
    const chunks = chunkText(text, 10);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join("\n")).toBe(text);
  });

  it("splits on space when no newline", () => {
    const text = "word1 word2 word3 word4";
    const chunks = chunkText(text, 12);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(12);
    }
  });

  it("force-splits long words", () => {
    const text = "a".repeat(20);
    const chunks = chunkText(text, 10);
    expect(chunks[0]).toHaveLength(10);
  });
});
