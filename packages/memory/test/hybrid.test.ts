import { describe, it, expect } from "vitest";
import { buildFTS5Query, normalizeBM25Score, mergeHybrid, applyTemporalDecay, applyMMR } from "../src/hybrid.js";

describe("buildFTS5Query", () => {
  it("builds OR query from words", () => {
    const q = buildFTS5Query("hello world");
    expect(q).toBe('"hello" OR "world"');
  });

  it("strips punctuation", () => {
    const q = buildFTS5Query("hello, world! how's it?");
    expect(q).toBe('"hello" OR "world" OR "how" OR "it"');
  });

  it("returns empty string for empty input", () => {
    expect(buildFTS5Query("")).toBe("");
    expect(buildFTS5Query("a")).toBe(""); // single char filtered
  });

  it("filters single-character words", () => {
    const q = buildFTS5Query("I am a test");
    expect(q).toBe('"am" OR "test"');
  });
});

describe("normalizeBM25Score", () => {
  it("returns 0 when maxRank is 0", () => {
    expect(normalizeBM25Score(-5, 0)).toBe(0);
  });

  it("normalizes to 0-1 range", () => {
    const score = normalizeBM25Score(-2, -10);
    expect(score).toBeGreaterThanOrEqual(0);
    expect(score).toBeLessThanOrEqual(1);
  });
});

describe("mergeHybrid", () => {
  it("merges vector and BM25 results with weights", () => {
    const vec = [
      { item: { id: "a", text: "hello" }, score: 0.9 },
      { item: { id: "b", text: "world" }, score: 0.7 },
    ];
    const bm25 = [
      { item: { id: "b", text: "world" }, score: 0.8 },
      { item: { id: "c", text: "foo" }, score: 0.5 },
    ];

    const merged = mergeHybrid(vec, bm25, (item) => item.id);
    expect(merged.length).toBe(3);
    // "b" should be boosted since it appears in both
    const bResult = merged.find((r) => r.item.id === "b");
    expect(bResult).toBeDefined();
    expect(bResult!.score).toBeGreaterThan(0);
  });

  it("handles empty inputs", () => {
    const merged = mergeHybrid([], [], (item: { id: string }) => item.id);
    expect(merged).toEqual([]);
  });

  it("respects custom weights", () => {
    const vec = [{ item: { id: "a" }, score: 1.0 }];
    const bm25 = [{ item: { id: "b" }, score: 1.0 }];

    const merged = mergeHybrid(vec, bm25, (item) => item.id, {
      vectorWeight: 0.9,
      bm25Weight: 0.1,
    });

    const aResult = merged.find((r) => r.item.id === "a");
    const bResult = merged.find((r) => r.item.id === "b");
    expect(aResult!.score).toBeGreaterThan(bResult!.score);
  });
});

describe("applyTemporalDecay", () => {
  const DAY_MS = 1000 * 60 * 60 * 24;
  const now = Date.now();

  it("reduces score for older items", () => {
    const results = [
      { item: { id: "recent", createdAt: now - 1 * DAY_MS }, score: 0.8 },
      { item: { id: "old", createdAt: now - 60 * DAY_MS }, score: 0.8 },
    ];

    const decayed = applyTemporalDecay(results, (item) => item.createdAt, { now });
    const recent = decayed.find((r) => r.item.id === "recent")!;
    const old = decayed.find((r) => r.item.id === "old")!;

    expect(recent.score).toBeGreaterThan(old.score);
  });

  it("halves score at half-life", () => {
    const results = [
      { item: { id: "a", createdAt: now - 30 * DAY_MS }, score: 1.0 },
    ];

    const decayed = applyTemporalDecay(results, (item) => item.createdAt, {
      halfLifeDays: 30,
      now,
    });

    expect(decayed[0].score).toBeCloseTo(0.5, 1);
  });

  it("does not decay items with undefined createdAt (evergreen)", () => {
    const results = [
      { item: { id: "evergreen", createdAt: undefined as number | undefined }, score: 0.9 },
    ];

    const decayed = applyTemporalDecay(results, (item) => item.createdAt, { now });
    expect(decayed[0].score).toBe(0.9);
  });

  it("does not increase score for future timestamps", () => {
    const results = [
      { item: { id: "future", createdAt: now + 10 * DAY_MS }, score: 0.8 },
    ];

    const decayed = applyTemporalDecay(results, (item) => item.createdAt, { now });
    // Math.max(0, age) ensures no negative age → no boost
    expect(decayed[0].score).toBe(0.8);
  });

  it("respects custom half-life", () => {
    const results = [
      { item: { id: "a", createdAt: now - 7 * DAY_MS }, score: 1.0 },
    ];

    const decayed = applyTemporalDecay(results, (item) => item.createdAt, {
      halfLifeDays: 7,
      now,
    });

    expect(decayed[0].score).toBeCloseTo(0.5, 1);
  });
});

describe("applyMMR", () => {
  it("picks highest-scoring result first", () => {
    const results = [
      { item: { id: "a", text: "deploy app to AWS" }, score: 0.9 },
      { item: { id: "b", text: "configure database" }, score: 0.7 },
    ];

    const reranked = applyMMR(results, (item) => item.text);
    expect(reranked[0].item.id).toBe("a");
  });

  it("penalizes near-duplicate content", () => {
    const results = [
      { item: { id: "a", text: "deploy the app to AWS using EC2" }, score: 0.92 },
      { item: { id: "b", text: "deployed the app to AWS on EC2" }, score: 0.90 },
      { item: { id: "c", text: "AWS credentials setup and billing config" }, score: 0.78 },
    ];

    const reranked = applyMMR(results, (item) => item.text);
    // First result stays the same (highest score)
    expect(reranked[0].item.id).toBe("a");
    // "c" (diverse) should be promoted over "b" (near-duplicate of "a")
    expect(reranked[1].item.id).toBe("c");
    expect(reranked[2].item.id).toBe("b");
  });

  it("returns single result unchanged", () => {
    const results = [{ item: { id: "a", text: "hello" }, score: 0.9 }];
    const reranked = applyMMR(results, (item) => item.text);
    expect(reranked).toEqual(results);
  });

  it("returns empty array for empty input", () => {
    const reranked = applyMMR([], (item: { text: string }) => item.text);
    expect(reranked).toEqual([]);
  });

  it("preserves original scores", () => {
    const results = [
      { item: { id: "a", text: "hello world" }, score: 0.9 },
      { item: { id: "b", text: "goodbye moon" }, score: 0.7 },
    ];

    const reranked = applyMMR(results, (item) => item.text);
    expect(reranked[0].score).toBe(0.9);
    expect(reranked[1].score).toBe(0.7);
  });

  it("respects lambda parameter", () => {
    const results = [
      { item: { id: "a", text: "deploy app to AWS using EC2 instance" }, score: 0.95 },
      { item: { id: "b", text: "deploy app to AWS using EC2 server" }, score: 0.93 },
      { item: { id: "c", text: "setup nginx reverse proxy" }, score: 0.60 },
    ];

    // High lambda (1.0) = pure relevance, no diversity penalty
    const highLambda = applyMMR(results, (item) => item.text, { lambda: 1.0 });
    expect(highLambda[0].item.id).toBe("a");
    expect(highLambda[1].item.id).toBe("b"); // stays in score order

    // Low lambda (0.1) = heavy diversity penalty
    const lowLambda = applyMMR(results, (item) => item.text, { lambda: 0.1 });
    expect(lowLambda[0].item.id).toBe("a");
    expect(lowLambda[1].item.id).toBe("c"); // diverse result promoted
  });
});
