import { describe, it, expect, vi } from "vitest";
import { summarizeIfNeeded } from "../src/summarize.js";
import type { LLMMessage, LLMProvider, LLMResponse } from "@tatya/core";

function createMockLLM(summaryText = "Summary of conversation"): LLMProvider {
  return {
    id: "mock",
    models: [{ id: "mock-1" }],
    chat: vi.fn().mockResolvedValue({
      content: summaryText,
      model: "mock-1",
      inputTokens: 10,
      outputTokens: 20,
      stopReason: "end_turn",
    } satisfies LLMResponse),
  };
}

function makeMessages(count: number, charsPerMessage = 200): LLMMessage[] {
  return Array.from({ length: count }, (_, i) => ({
    role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
    content: `Message ${i}: ${"x".repeat(charsPerMessage)}`,
  }));
}

describe("summarizeIfNeeded", () => {
  it("returns messages unchanged when below threshold", async () => {
    const messages = makeMessages(5, 10); // ~50 chars total, well under 4000 tokens
    const llm = createMockLLM();

    const result = await summarizeIfNeeded(messages, llm, "mock-1");

    expect(result).toBe(messages);
    expect(llm.chat).not.toHaveBeenCalled();
  });

  it("returns messages unchanged when count <= preserveRecent", async () => {
    const messages = makeMessages(8, 10);
    const llm = createMockLLM();

    const result = await summarizeIfNeeded(messages, llm, "mock-1", { preserveRecent: 10 });

    expect(result).toBe(messages);
    expect(llm.chat).not.toHaveBeenCalled();
  });

  it("summarizes when above threshold and has enough messages", async () => {
    // 30 messages * 200 chars / 4 chars per token = ~1500 tokens per message
    const messages = makeMessages(30, 200);
    const llm = createMockLLM("This is a summary.");

    const result = await summarizeIfNeeded(messages, llm, "mock-1", {
      tokenThreshold: 500,
      preserveRecent: 5,
    });

    expect(llm.chat).toHaveBeenCalledOnce();
    // Result should be: 1 summary + 5 recent = 6
    expect(result).toHaveLength(6);
    expect(result[0].role).toBe("system");
    expect(result[0].content).toContain("Summary of earlier conversation");
    expect(result[0].content).toContain("This is a summary.");
  });

  it("preserves the correct number of recent messages", async () => {
    const messages = makeMessages(20, 200);
    const llm = createMockLLM();

    const result = await summarizeIfNeeded(messages, llm, "mock-1", {
      tokenThreshold: 100,
      preserveRecent: 8,
    });

    // Last 8 messages should be preserved
    expect(result).toHaveLength(9); // 1 summary + 8 recent
    expect(result[1].content).toBe(messages[12].content); // 20 - 8 = 12
    expect(result[8].content).toBe(messages[19].content);
  });

  it("uses custom config values", async () => {
    const messages = makeMessages(15, 400);
    const llm = createMockLLM();

    const result = await summarizeIfNeeded(messages, llm, "mock-1", {
      tokenThreshold: 200,
      preserveRecent: 3,
    });

    expect(result).toHaveLength(4); // 1 summary + 3 recent
  });
});
