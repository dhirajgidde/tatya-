import type { LLMProvider, LLMMessage, LLMResponse, ModelRef, ToolDefinition } from "@tatya/core";
import { buildOpenAIMessages, toOpenAITools, parseOpenAIResponse, streamOpenAIResponse, type OpenAIResponseBody } from "./openai-compat.js";

const DEFAULT_BASE_URL = "https://api.openai.com/v1";
const DEFAULT_TIMEOUT_MS = 60_000; // 60s for cloud API calls

const DEFAULT_MODELS = [
  "gpt-4.1",
  "gpt-4.1-mini",
  "gpt-4.1-nano",
  "o3",
  "o4-mini",
  "codex-mini-latest",
];

export class OpenAIProvider implements LLMProvider {
  id = "openai";
  models: ModelRef[];
  private apiKey: string;
  private baseUrl: string;

  constructor(apiKey: string, models: string[] = DEFAULT_MODELS, baseUrl?: string) {
    this.apiKey = apiKey;
    this.baseUrl = baseUrl ?? DEFAULT_BASE_URL;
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

    const body: Record<string, unknown> = {
      model,
      messages: buildOpenAIMessages(messages, systemPrompt),
      max_tokens: maxTokens,
    };

    if (tools?.length) {
      body.tools = toOpenAITools(tools);
    }

    // Streaming (only when no tools — tool calls need full response)
    if (onPartial && !tools?.length) {
      body.stream = true;

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
      let response: Response;
      try {
        response = await fetch(`${this.baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } catch (err) {
        clearTimeout(timeoutId);
        if ((err as Error).name === "AbortError") throw new Error("OpenAI API request timed out");
        throw err;
      }
      clearTimeout(timeoutId);

      if (!response.ok) {
        const text = await response.text();
        throw new Error(`OpenAI API error (${response.status}): ${text}`);
      }

      const acc = await streamOpenAIResponse(response, onPartial);
      return { content: acc.content, model, inputTokens: acc.inputTokens, outputTokens: acc.outputTokens, stopReason: "stop" };
    }

    // Non-streaming
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timeoutId);
      if ((err as Error).name === "AbortError") throw new Error("OpenAI API request timed out");
      throw err;
    }
    clearTimeout(timeoutId);

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`OpenAI API error (${response.status}): ${text}`);
    }

    const json = await response.json() as OpenAIResponseBody;
    return parseOpenAIResponse(json, model);
  }
}
