import { describe, it, expect } from "vitest";
import type { ToolDefinition, ToolCall, LLMMessage } from "@tatya/core";

const sampleTools: ToolDefinition[] = [
  {
    name: "get_weather",
    description: "Get the current weather for a location",
    inputSchema: {
      type: "object",
      properties: {
        location: { type: "string", description: "City name" },
      },
      required: ["location"],
    },
  },
];

const sampleToolCall: ToolCall = {
  id: "tc-001",
  name: "get_weather",
  arguments: { location: "San Francisco" },
};

describe("tool calling — type contracts", () => {
  it("ToolDefinition has correct shape", () => {
    const tool = sampleTools[0];
    expect(tool.name).toBe("get_weather");
    expect(tool.description).toContain("weather");
    expect(tool.inputSchema.type).toBe("object");
    expect(tool.inputSchema.properties).toBeDefined();
    expect(tool.inputSchema.required).toEqual(["location"]);
  });

  it("ToolCall has correct shape", () => {
    expect(sampleToolCall.id).toBe("tc-001");
    expect(sampleToolCall.name).toBe("get_weather");
    expect(sampleToolCall.arguments).toEqual({ location: "San Francisco" });
  });

  it("LLMMessage supports tool_use role with toolCalls", () => {
    const msg: LLMMessage = {
      role: "assistant",
      content: "",
      toolCalls: [sampleToolCall],
    };
    expect(msg.toolCalls).toHaveLength(1);
    expect(msg.toolCalls![0].name).toBe("get_weather");
  });

  it("LLMMessage supports tool_result role with toolResult", () => {
    const msg: LLMMessage = {
      role: "tool_result",
      content: "72°F, sunny",
      toolResult: {
        toolCallId: "tc-001",
        content: "72°F, sunny",
        isError: false,
      },
    };
    expect(msg.role).toBe("tool_result");
    expect(msg.toolResult!.toolCallId).toBe("tc-001");
    expect(msg.toolResult!.isError).toBe(false);
  });
});

describe("tool calling — OpenAI-compatible wire format (Groq/Ollama)", () => {
  it("maps ToolDefinition to OpenAI tools param format", () => {
    const openaiTool = {
      type: "function" as const,
      function: {
        name: sampleTools[0].name,
        description: sampleTools[0].description,
        parameters: sampleTools[0].inputSchema,
      },
    };
    expect(openaiTool.type).toBe("function");
    expect(openaiTool.function.name).toBe("get_weather");
  });

  it("parses message.tool_calls into ToolCall[]", () => {
    const messageToolCalls = [
      {
        id: "call_123",
        type: "function",
        function: {
          name: "get_weather",
          arguments: '{"location":"San Francisco"}',
        },
      },
    ];

    const toolCalls: ToolCall[] = messageToolCalls.map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      arguments: JSON.parse(tc.function.arguments),
    }));

    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].name).toBe("get_weather");
    expect(toolCalls[0].arguments).toEqual({ location: "San Francisco" });
  });
});

describe("tool calling — Gemini wire format", () => {
  it("maps ToolDefinition to functionDeclarations format", () => {
    const geminiTools = {
      functionDeclarations: sampleTools.map((t) => ({
        name: t.name,
        description: t.description,
        parameters: t.inputSchema,
      })),
    };
    expect(geminiTools.functionDeclarations).toHaveLength(1);
    expect(geminiTools.functionDeclarations[0].name).toBe("get_weather");
  });

  it("parses functionCall parts into ToolCall[]", () => {
    const parts = [
      { text: "Let me check." },
      {
        functionCall: {
          name: "get_weather",
          args: { location: "San Francisco" },
        },
      },
    ];

    const toolCalls: ToolCall[] = parts
      .filter((p): p is { functionCall: { name: string; args: Record<string, unknown> } } =>
        "functionCall" in p)
      .map((p) => ({
        id: p.functionCall.name,
        name: p.functionCall.name,
        arguments: p.functionCall.args,
      }));

    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0].name).toBe("get_weather");
    expect(toolCalls[0].arguments).toEqual({ location: "San Francisco" });
  });
});

describe("tool calling — LLMResponse with tool calls", () => {
  it("includes toolCalls and tool_use stopReason", () => {
    const response = {
      content: "",
      model: "mock-1",
      inputTokens: 100,
      outputTokens: 50,
      stopReason: "tool_use",
      toolCalls: [sampleToolCall],
    };

    expect(response.stopReason).toBe("tool_use");
    expect(response.toolCalls).toHaveLength(1);
    expect(response.toolCalls[0].name).toBe("get_weather");
  });

  it("omits toolCalls for normal end_turn", () => {
    const response = {
      content: "Hello!",
      model: "mock-1",
      inputTokens: 50,
      outputTokens: 10,
      stopReason: "end_turn",
    };

    expect(response.stopReason).toBe("end_turn");
    expect(response).not.toHaveProperty("toolCalls");
  });
});
