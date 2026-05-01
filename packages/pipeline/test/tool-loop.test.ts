import { describe, it, expect, vi, beforeEach } from "vitest";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import type { InboundMessage, LLMProvider, LLMResponse, TatyaConfig, ToolCall } from "@tatya/core";
import { SessionStore, TranscriptStore } from "@tatya/sessions";
import { dispatch, type PipelineServices, type ToolRegistry } from "../src/dispatch.js";

function createMockConfig(): TatyaConfig {
  return {
    identity: { name: "TestBot", systemPrompt: "You are a test bot." },
    llm: { defaultProvider: "mock", defaultModel: "mock-1", providers: {} },
    channels: {},
    gateway: { port: 3777, host: "127.0.0.1" },
    session: { storePath: "", transcriptDir: "" },
    memory: { enabled: false, dbPath: "", embeddingProvider: "" },
    cron: { enabled: false, storePath: "" },
  };
}

function createMsg(text = "Hello"): InboundMessage {
  return {
    id: `test-${Date.now()}`,
    channelId: "test",
    from: "user1",
    text,
    timestamp: Date.now(),
  };
}

describe("tool loop", () => {
  let tmpDir: string;
  let baseServices: Omit<PipelineServices, "llmProvider">;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tatya-tool-test-"));
    const config = createMockConfig();
    config.session.storePath = join(tmpDir, "sessions.json");
    config.session.transcriptDir = join(tmpDir, "transcripts");
    baseServices = {
      config,
      sessionStore: new SessionStore(config.session.storePath),
      transcriptStore: new TranscriptStore(config.session.transcriptDir),
    };
  });

  it("completes without tools when no tool registry is provided", async () => {
    const mockLLM: LLMProvider = {
      id: "mock",
      models: [{ id: "mock-1" }],
      chat: vi.fn().mockResolvedValue({
        content: "Hello back!",
        model: "mock-1",
        inputTokens: 10,
        outputTokens: 5,
        stopReason: "end_turn",
      } satisfies LLMResponse),
    };

    const result = await dispatch(createMsg(), { ...baseServices, llmProvider: mockLLM });
    expect(result.reply).toBe("Hello back!");
    expect(mockLLM.chat).toHaveBeenCalledOnce();
  });

  it("executes tool calls and loops back to LLM", async () => {
    const weatherToolCall: ToolCall = {
      id: "tc-001",
      name: "get_weather",
      arguments: { location: "SF" },
    };

    let callCount = 0;
    const mockLLM: LLMProvider = {
      id: "mock",
      models: [{ id: "mock-1" }],
      chat: vi.fn().mockImplementation(async () => {
        callCount++;
        if (callCount === 1) {
          return {
            content: "",
            model: "mock-1",
            inputTokens: 10,
            outputTokens: 5,
            stopReason: "tool_use",
            toolCalls: [weatherToolCall],
          } satisfies LLMResponse;
        }
        return {
          content: "The weather in SF is 72°F and sunny.",
          model: "mock-1",
          inputTokens: 15,
          outputTokens: 10,
          stopReason: "end_turn",
        } satisfies LLMResponse;
      }),
    };

    const weatherHandler = vi.fn().mockResolvedValue("72°F, sunny in San Francisco");

    const toolRegistry: ToolRegistry = {
      getTool: (name) => name === "get_weather" ? { handler: weatherHandler } : undefined,
      listTools: () => [{
        name: "get_weather",
        description: "Get weather",
        schema: {
          type: "object" as const,
          properties: { location: { type: "string" } },
          required: ["location"],
        },
      }],
    };

    const result = await dispatch(createMsg("What's the weather in SF?"), {
      ...baseServices,
      llmProvider: mockLLM,
      toolRegistry,
    });

    expect(result.reply).toBe("The weather in SF is 72°F and sunny.");
    expect(mockLLM.chat).toHaveBeenCalledTimes(2);
    expect(weatherHandler).toHaveBeenCalledWith(expect.objectContaining({ location: "SF" }));
    expect(result.inputTokens).toBe(25);
    expect(result.outputTokens).toBe(15);
  });

  it("handles unknown tool gracefully", async () => {
    let callCount = 0;
    const mockLLM: LLMProvider = {
      id: "mock",
      models: [{ id: "mock-1" }],
      chat: vi.fn().mockImplementation(async () => {
        callCount++;
        if (callCount === 1) {
          return {
            content: "",
            model: "mock-1",
            inputTokens: 10,
            outputTokens: 5,
            stopReason: "tool_use",
            toolCalls: [{ id: "tc-x", name: "nonexistent", arguments: {} }],
          } satisfies LLMResponse;
        }
        return {
          content: "Sorry, I couldn't find that tool.",
          model: "mock-1",
          inputTokens: 15,
          outputTokens: 8,
          stopReason: "end_turn",
        } satisfies LLMResponse;
      }),
    };

    const toolRegistry: ToolRegistry = {
      getTool: () => undefined,
      listTools: () => [],
    };

    const result = await dispatch(createMsg("Use a tool"), {
      ...baseServices,
      llmProvider: mockLLM,
      toolRegistry,
    });

    expect(result.reply).toBe("Sorry, I couldn't find that tool.");
    expect(mockLLM.chat).toHaveBeenCalledTimes(2);
  });

  it("handles tool execution errors gracefully", async () => {
    let callCount = 0;
    const mockLLM: LLMProvider = {
      id: "mock",
      models: [{ id: "mock-1" }],
      chat: vi.fn().mockImplementation(async () => {
        callCount++;
        if (callCount === 1) {
          return {
            content: "",
            model: "mock-1",
            inputTokens: 10,
            outputTokens: 5,
            stopReason: "tool_use",
            toolCalls: [{ id: "tc-err", name: "broken_tool", arguments: {} }],
          } satisfies LLMResponse;
        }
        return {
          content: "The tool encountered an error.",
          model: "mock-1",
          inputTokens: 15,
          outputTokens: 8,
          stopReason: "end_turn",
        } satisfies LLMResponse;
      }),
    };

    const toolRegistry: ToolRegistry = {
      getTool: (name) =>
        name === "broken_tool"
          ? { handler: async () => { throw new Error("Tool crashed"); } }
          : undefined,
      listTools: () => [{ name: "broken_tool", description: "A broken tool" }],
    };

    const result = await dispatch(createMsg("Use broken tool"), {
      ...baseServices,
      llmProvider: mockLLM,
      toolRegistry,
    });

    expect(result.reply).toBe("The tool encountered an error.");
    expect(mockLLM.chat).toHaveBeenCalledTimes(2);
  });

  it("respects max iterations guard", async () => {
    const mockLLM: LLMProvider = {
      id: "mock",
      models: [{ id: "mock-1" }],
      chat: vi.fn().mockResolvedValue({
        content: "",
        model: "mock-1",
        inputTokens: 5,
        outputTokens: 5,
        stopReason: "tool_use",
        toolCalls: [{ id: "tc-loop", name: "loop_tool", arguments: {} }],
      } satisfies LLMResponse),
    };

    const toolRegistry: ToolRegistry = {
      getTool: () => ({ handler: async () => "result" }),
      listTools: () => [{ name: "loop_tool", description: "loops forever" }],
    };

    const result = await dispatch(createMsg("loop"), {
      ...baseServices,
      llmProvider: mockLLM,
      toolRegistry,
    });

    // Should stop at MAX_TOOL_ITERATIONS (15)
    expect(mockLLM.chat).toHaveBeenCalledTimes(15);
    // When LLM returns empty content after tool use, falls back to last tool result
    expect(result.reply).toBe("result");
  });

  it("sends tools parameter to LLM when registry has tools", async () => {
    const mockLLM: LLMProvider = {
      id: "mock",
      models: [{ id: "mock-1" }],
      chat: vi.fn().mockResolvedValue({
        content: "Done",
        model: "mock-1",
        inputTokens: 10,
        outputTokens: 5,
        stopReason: "end_turn",
      } satisfies LLMResponse),
    };

    const toolRegistry: ToolRegistry = {
      getTool: () => undefined,
      listTools: () => [{
        name: "my_tool",
        description: "A test tool",
        schema: { type: "object" as const, properties: { x: { type: "string" } } },
      }],
    };

    await dispatch(createMsg("hello"), {
      ...baseServices,
      llmProvider: mockLLM,
      toolRegistry,
    });

    const chatCall = (mockLLM.chat as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(chatCall.tools).toBeDefined();
    expect(chatCall.tools).toHaveLength(1);
    expect(chatCall.tools[0].name).toBe("my_tool");
  });

  it("calls typing callback before each LLM call", async () => {
    let callCount = 0;
    const mockLLM: LLMProvider = {
      id: "mock",
      models: [{ id: "mock-1" }],
      chat: vi.fn().mockImplementation(async () => {
        callCount++;
        if (callCount === 1) {
          return {
            content: "",
            model: "mock-1",
            inputTokens: 5,
            outputTokens: 5,
            stopReason: "tool_use",
            toolCalls: [{ id: "tc-1", name: "t", arguments: {} }],
          } satisfies LLMResponse;
        }
        return {
          content: "done",
          model: "mock-1",
          inputTokens: 5,
          outputTokens: 5,
          stopReason: "end_turn",
        } satisfies LLMResponse;
      }),
    };

    const toolRegistry: ToolRegistry = {
      getTool: () => ({ handler: async () => "ok" }),
      listTools: () => [{ name: "t", description: "t" }],
    };

    const typingFn = vi.fn();
    await dispatch(createMsg("go"), {
      ...baseServices,
      llmProvider: mockLLM,
      toolRegistry,
    }, typingFn);

    // Once before first LLM call, once before second
    expect(typingFn).toHaveBeenCalledTimes(2);
  });
});
