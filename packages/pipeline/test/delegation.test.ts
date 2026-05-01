import { describe, it, expect, vi } from "vitest";
import { delegateToAgent, buildDelegationTool } from "../src/delegation.js";
import type { LLMProvider, LLMResponse, TatyaConfig } from "@tatya/core";

function createMockConfig(agents: Record<string, { identity: { name: string; systemPrompt: string }; model: string }>): TatyaConfig {
  return {
    identity: { name: "TestBot", systemPrompt: "test" },
    llm: { defaultProvider: "mock", defaultModel: "mock-1", providers: {} },
    channels: {},
    gateway: { port: 3777, host: "127.0.0.1" },
    session: { storePath: "", transcriptDir: "" },
    memory: { enabled: false, dbPath: "", embeddingProvider: "" },
    cron: { enabled: false, storePath: "" },
    agents,
  };
}

function createMockLLM(reply = "Sub-agent response"): LLMProvider {
  return {
    id: "mock",
    models: [{ id: "mock-1" }],
    chat: vi.fn().mockResolvedValue({
      content: reply,
      model: "mock-1",
      inputTokens: 15,
      outputTokens: 10,
      stopReason: "end_turn",
    } satisfies LLMResponse),
  };
}

describe("delegateToAgent", () => {
  it("delegates a task to a named sub-agent", async () => {
    const config = createMockConfig({
      researcher: {
        identity: { name: "Researcher", systemPrompt: "You are a research assistant." },
        model: "mock-1",
      },
    });
    const llm = createMockLLM("Found 3 relevant papers.");

    const result = await delegateToAgent("researcher", "Find papers on AI", {
      config,
      llmProvider: llm,
    });

    expect(result.agentName).toBe("researcher");
    expect(result.response).toBe("Found 3 relevant papers.");
    expect(result.inputTokens).toBe(15);
    expect(result.outputTokens).toBe(10);

    expect(llm.chat).toHaveBeenCalledWith(
      expect.objectContaining({
        systemPrompt: "You are a research assistant.",
        messages: [{ role: "user", content: "Find papers on AI" }],
      }),
    );
  });

  it("returns error for unknown agent", async () => {
    const config = createMockConfig({});
    const llm = createMockLLM();

    const result = await delegateToAgent("nonexistent", "task", {
      config,
      llmProvider: llm,
    });

    expect(result.response).toContain("not found");
    expect(llm.chat).not.toHaveBeenCalled();
  });

  it("enforces max delegation depth", async () => {
    const config = createMockConfig({
      helper: {
        identity: { name: "Helper", systemPrompt: "help" },
        model: "mock-1",
      },
    });
    const llm = createMockLLM();

    const result = await delegateToAgent("helper", "task", { config, llmProvider: llm }, 3);

    expect(result.response).toContain("Maximum delegation depth");
    expect(llm.chat).not.toHaveBeenCalled();
  });
});

describe("buildDelegationTool", () => {
  it("returns null when no agents configured", () => {
    const config = createMockConfig({});
    const tool = buildDelegationTool({ config, llmProvider: createMockLLM() });
    expect(tool).toBeNull();
  });

  it("builds a tool with agent names in description", () => {
    const config = createMockConfig({
      coder: { identity: { name: "Coder", systemPrompt: "code" }, model: "m1" },
      writer: { identity: { name: "Writer", systemPrompt: "write" }, model: "m1" },
    });

    const tool = buildDelegationTool({ config, llmProvider: createMockLLM() });

    expect(tool).not.toBeNull();
    expect(tool!.name).toBe("delegate_to_agent");
    expect(tool!.description).toContain("coder");
    expect(tool!.description).toContain("writer");
  });

  it("handler delegates to the specified agent", async () => {
    const config = createMockConfig({
      helper: { identity: { name: "Helper", systemPrompt: "help" }, model: "mock-1" },
    });
    const llm = createMockLLM("Done!");

    const tool = buildDelegationTool({ config, llmProvider: llm });
    const result = await tool!.handler({ agent: "helper", task: "Do something" });

    expect(result).toBe("Done!");
  });
});
