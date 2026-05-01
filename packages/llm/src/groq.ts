import Groq from "groq-sdk";
import type { LLMProvider, LLMMessage, LLMResponse, ModelRef, ToolDefinition, ToolCall } from "@tatya/core";

function toOpenAITools(tools: ToolDefinition[]): Groq.Chat.ChatCompletionTool[] {
  return tools.map((t) => ({
    type: "function" as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
    },
  }));
}

function buildMessages(
  messages: LLMMessage[],
  systemPrompt?: string,
): Groq.Chat.ChatCompletionMessageParam[] {
  const result: Groq.Chat.ChatCompletionMessageParam[] = [];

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

export class GroqProvider implements LLMProvider {
  id = "groq";
  models: ModelRef[];
  private client: Groq;

  constructor(apiKey: string, models: string[] = ["llama-3.3-70b-versatile"]) {
    this.client = new Groq({ apiKey, timeout: 60_000 });
    this.models = models.map((id) => ({ id }));
  }

  async chat(params: {
    model: string;
    messages: LLMMessage[];
    systemPrompt?: string;
    maxTokens?: number;
    onPartial?: (text: string) => void;
    tools?: ToolDefinition[];
  }): Promise<LLMResponse> {
    const { model, messages, systemPrompt, maxTokens = 4096, onPartial, tools } = params;

    const groqMessages = buildMessages(messages, systemPrompt);

    const requestParams: Record<string, unknown> = {
      model,
      messages: groqMessages,
      max_tokens: maxTokens,
    };

    if (tools?.length) {
      requestParams.tools = toOpenAITools(tools);
    }

    if (onPartial && !tools?.length) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const stream = await (this.client.chat.completions.create as any)({
        ...requestParams,
        stream: true,
      });

      let content = "";
      let inputTokens = 0;
      let outputTokens = 0;

      for await (const chunk of stream as AsyncIterable<{ choices: Array<{ delta?: { content?: string } }>; x_groq?: { usage?: { prompt_tokens?: number; completion_tokens?: number } } }>) {
        const delta = chunk.choices[0]?.delta?.content;
        if (delta) {
          content += delta;
          onPartial(delta);
        }
        if (chunk.x_groq?.usage) {
          inputTokens = chunk.x_groq.usage.prompt_tokens ?? 0;
          outputTokens = chunk.x_groq.usage.completion_tokens ?? 0;
        }
      }

      return { content, model, inputTokens, outputTokens, stopReason: "stop" };
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const response = await (this.client.chat.completions.create as any)(requestParams);

    const choice = response.choices[0];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const toolCalls: ToolCall[] | undefined = choice?.message?.tool_calls?.map((tc: any) => ({
      id: tc.id,
      name: tc.function.name,
      arguments: JSON.parse(tc.function.arguments),
    }));

    return {
      content: choice?.message?.content ?? "",
      model,
      inputTokens: response.usage?.prompt_tokens ?? 0,
      outputTokens: response.usage?.completion_tokens ?? 0,
      stopReason: choice?.finish_reason ?? undefined,
      toolCalls: toolCalls?.length ? toolCalls : undefined,
    };
  }
}
