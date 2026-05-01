import type { LLMProvider, LLMMessage, LLMResponse, ModelRef, ToolDefinition, ToolCall } from "@tatya/core";

export interface OllamaOptions {
  keepAlive?: string;     // e.g. "24h", "5m", "-1" (never unload)
  numCtx?: number;        // context window size (default 2048 in Ollama)
  numGpu?: number;        // layers offloaded to GPU
  numThread?: number;     // CPU threads
  timeoutMs?: number;     // override DEFAULT_TIMEOUT_MS
}

interface OllamaTool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

function toOllamaTools(tools: ToolDefinition[]): OllamaTool[] {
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
): Array<{ role: string; content: string; tool_calls?: unknown[] }> {
  const result: Array<{ role: string; content: string; tool_calls?: unknown[] }> = [];

  if (systemPrompt) {
    result.push({ role: "system", content: systemPrompt });
  }

  for (const m of messages) {
    if (m.role === "system") continue;

    if (m.role === "assistant" && m.toolCalls?.length) {
      result.push({
        role: "assistant",
        content: m.content || "",
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: tc.arguments,
          },
        })),
      });
    } else if (m.role === "tool_result" && m.toolResult) {
      result.push({
        role: "tool",
        content: m.toolResult.content,
      });
    } else {
      result.push({ role: m.role, content: m.content });
    }
  }

  return result;
}

const DEFAULT_TIMEOUT_MS = 120_000; // 120s for local Ollama (models can be slow to load)

export class OllamaProvider implements LLMProvider {
  id = "ollama";
  models: ModelRef[];
  private baseUrl: string;
  private options: OllamaOptions;

  constructor(
    baseUrl = "http://localhost:11434",
    models: string[] = ["llama3.2"],
    options: OllamaOptions = {},
  ) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.models = models.map((id) => ({ id }));
    this.options = options;
  }

  async chat(params: {
    model: string;
    messages: LLMMessage[];
    systemPrompt?: string;
    maxTokens?: number;
    onPartial?: (text: string) => void;
    tools?: ToolDefinition[];
  }): Promise<LLMResponse> {
    const { model, messages, systemPrompt, maxTokens, onPartial, tools } = params;

    const ollamaMessages = buildMessages(messages, systemPrompt);

    const body: Record<string, unknown> = {
      model,
      messages: ollamaMessages,
      stream: !!(onPartial && !tools?.length),
    };

    // Merge Ollama-specific options
    const opts: Record<string, unknown> = {};
    if (maxTokens) opts.num_predict = maxTokens;
    if (this.options.numCtx) opts.num_ctx = this.options.numCtx;
    if (this.options.numGpu != null) opts.num_gpu = this.options.numGpu;
    if (this.options.numThread) opts.num_thread = this.options.numThread;
    if (Object.keys(opts).length) body.options = opts;

    if (this.options.keepAlive) body.keep_alive = this.options.keepAlive;

    if (tools?.length) {
      body.tools = toOllamaTools(tools);
    }

    // Increase timeout when tools are present (no streaming, more processing)
    const baseTimeout = this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const effectiveTimeout = tools?.length ? Math.round(baseTimeout * 1.5) : baseTimeout;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), effectiveTimeout);
    let res: Response;
    const startMs = Date.now();
    try {
      res = await fetch(`${this.baseUrl}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timeoutId);
      const elapsedMs = Date.now() - startMs;
      if ((err as Error).name === "AbortError") {
        throw new Error(`Ollama request timed out after ${Math.round(elapsedMs / 1000)}s (limit: ${Math.round(effectiveTimeout / 1000)}s)`);
      }
      throw err;
    }
    clearTimeout(timeoutId);
    const fetchMs = Date.now() - startMs;
    console.warn(`[ollama] ${model} — ${fetchMs}ms${tools?.length ? ` (${tools.length} tools, no-stream)` : body.stream ? " (streaming)" : ""}`);

    if (!res.ok) {
      throw new Error(`Ollama error ${res.status}: ${await res.text()}`);
    }

    if (onPartial && !tools?.length) {
      return this.handleStream(res, model, onPartial);
    }

    const data = await res.json() as {
      message: {
        content: string;
        tool_calls?: Array<{
          function: { name: string; arguments: Record<string, unknown> };
        }>;
      };
      prompt_eval_count?: number;
      eval_count?: number;
      done_reason?: string;
    };

    const toolCalls: ToolCall[] | undefined = data.message.tool_calls?.map((tc, i) => ({
      id: `ollama-tc-${i}`,
      name: tc.function.name,
      arguments: tc.function.arguments,
    }));

    return {
      content: data.message.content,
      model,
      inputTokens: data.prompt_eval_count ?? 0,
      outputTokens: data.eval_count ?? 0,
      stopReason: toolCalls?.length ? "tool_use" : (data.done_reason ?? "stop"),
      toolCalls: toolCalls?.length ? toolCalls : undefined,
    };
  }

  private async handleStream(
    res: Response,
    model: string,
    onPartial: (text: string) => void,
  ): Promise<LLMResponse> {
    if (!res.body) throw new Error("Ollama returned empty stream body");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let content = "";
    let inputTokens = 0;
    let outputTokens = 0;
    let stopReason: string | undefined;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const text = decoder.decode(value, { stream: true });
      const lines = text.split("\n").filter(Boolean);

      for (const line of lines) {
        const chunk = JSON.parse(line) as {
          message?: { content: string };
          done: boolean;
          prompt_eval_count?: number;
          eval_count?: number;
          done_reason?: string;
        };

        if (chunk.message?.content) {
          content += chunk.message.content;
          onPartial(chunk.message.content);
        }

        if (chunk.done) {
          inputTokens = chunk.prompt_eval_count ?? 0;
          outputTokens = chunk.eval_count ?? 0;
          stopReason = chunk.done_reason ?? "stop";
        }
      }
    }

    return { content, model, inputTokens, outputTokens, stopReason };
  }
}
