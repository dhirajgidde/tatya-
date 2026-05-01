import type { LLMProvider, LLMMessage, LLMResponse, ModelRef, ToolDefinition } from "@tatya/core";
import { buildOpenAIMessages, toOpenAITools, parseOpenAIResponse, streamOpenAIResponse, type OpenAIResponseBody } from "./openai-compat.js";

const BASE_URL = "https://api.sarvam.ai/v1";
const DEFAULT_TIMEOUT_MS = 60_000; // 60s for cloud API calls

export class SarvamProvider implements LLMProvider {
  id = "sarvam";
  models: ModelRef[];
  private apiKey: string;

  constructor(apiKey: string, models: string[] = ["sarvam-30b", "sarvam-105b"]) {
    this.apiKey = apiKey;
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

      const streamController = new AbortController();
      const streamTimeoutId = setTimeout(() => streamController.abort(), DEFAULT_TIMEOUT_MS);
      let streamResponse: Response;
      try {
        streamResponse = await fetch(`${BASE_URL}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify(body),
          signal: streamController.signal,
        });
      } catch (err) {
        clearTimeout(streamTimeoutId);
        if ((err as Error).name === "AbortError") throw new Error("Sarvam API request timed out");
        throw err;
      }
      clearTimeout(streamTimeoutId);

      if (!streamResponse.ok) {
        const text = await streamResponse.text();
        throw new Error(`Sarvam API error (${streamResponse.status}): ${text}`);
      }

      const acc = await streamOpenAIResponse(streamResponse, onPartial);
      return { content: acc.content, model, inputTokens: acc.inputTokens, outputTokens: acc.outputTokens, stopReason: "stop" };
    }

    // Non-streaming
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(`${BASE_URL}/chat/completions`, {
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
      if ((err as Error).name === "AbortError") throw new Error("Sarvam API request timed out");
      throw err;
    }
    clearTimeout(timeoutId);

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Sarvam API error (${response.status}): ${text}`);
    }

    const json = await response.json() as OpenAIResponseBody;
    return parseOpenAIResponse(json, model);
  }
}
