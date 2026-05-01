import type { LLMMessage, LLMResponse, ToolDefinition, ToolCall } from "@tatya/core";

// --- Wire-format types ---

export interface OpenAIMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }>;
  tool_call_id?: string;
}

export interface OpenAITool {
  type: "function";
  function: { name: string; description: string; parameters: unknown };
}

// --- Converters ---

export function buildOpenAIMessages(messages: LLMMessage[], systemPrompt?: string): OpenAIMessage[] {
  const result: OpenAIMessage[] = [];

  if (systemPrompt) {
    result.push({ role: "system", content: systemPrompt });
  }

  for (const m of messages) {
    if (m.role === "system") continue;

    if (m.role === "assistant" && m.toolCalls?.length) {
      result.push({
        role: "assistant",
        content: m.content || null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function" as const,
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments),
          },
        })),
      });
    } else if (m.role === "tool_result" && m.toolResult) {
      result.push({
        role: "tool",
        tool_call_id: m.toolResult.toolCallId,
        content: m.toolResult.content,
      });
    } else {
      result.push({
        role: m.role as "user" | "assistant",
        content: m.content,
      });
    }
  }

  return result;
}

export function toOpenAITools(tools: ToolDefinition[]): OpenAITool[] {
  return tools.map((t) => ({
    type: "function" as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
    },
  }));
}

// --- Response types ---

export interface OpenAIChoice {
  message: {
    content?: string;
    tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>;
  };
  finish_reason?: string;
}

export interface OpenAIResponseBody {
  choices: OpenAIChoice[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

// --- Response parsing ---

export function parseOpenAIResponse(json: OpenAIResponseBody, model: string): LLMResponse {
  const choice = json.choices[0];
  const toolCalls: ToolCall[] | undefined = choice?.message?.tool_calls?.map((tc) => ({
    id: tc.id,
    name: tc.function.name,
    arguments: JSON.parse(tc.function.arguments),
  }));

  return {
    content: choice?.message?.content ?? "",
    model,
    inputTokens: json.usage?.prompt_tokens ?? 0,
    outputTokens: json.usage?.completion_tokens ?? 0,
    stopReason: choice?.finish_reason ?? undefined,
    toolCalls: toolCalls?.length ? toolCalls : undefined,
  };
}

// --- Streaming ---

export interface StreamAccumulator {
  content: string;
  inputTokens: number;
  outputTokens: number;
}

export function parseOpenAIStreamChunk(data: string, acc: StreamAccumulator, onPartial: (text: string) => void): void {
  if (data === "[DONE]") return;

  try {
    const chunk = JSON.parse(data);
    const delta = chunk.choices?.[0]?.delta?.content;
    if (delta) {
      acc.content += delta;
      onPartial(delta);
    }
    if (chunk.usage) {
      acc.inputTokens = chunk.usage.prompt_tokens ?? 0;
      acc.outputTokens = chunk.usage.completion_tokens ?? 0;
    }
  } catch (err) {
    // Log malformed SSE chunks for debugging instead of silently swallowing
    console.warn("[openai-compat] Malformed SSE chunk skipped:", data.slice(0, 200), err);
  }
}

export async function streamOpenAIResponse(
  response: Response,
  onPartial: (text: string) => void,
): Promise<StreamAccumulator> {
  const acc: StreamAccumulator = { content: "", inputTokens: 0, outputTokens: 0 };
  if (!response.body) throw new Error("Stream response body is null");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop()!;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data: ")) continue;
      parseOpenAIStreamChunk(trimmed.slice(6), acc, onPartial);
    }
  }

  return acc;
}
