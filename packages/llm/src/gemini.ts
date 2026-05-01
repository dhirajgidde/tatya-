import { GoogleGenerativeAI, HarmCategory, HarmBlockThreshold, type FunctionDeclarationsTool, type Content, type Part } from "@google/generative-ai";
import type { LLMProvider, LLMMessage, LLMResponse, ModelRef, ToolDefinition, ToolCall } from "@tatya/core";

/**
 * Disable all safety filters — Tatya handles content moderation itself
 * via the Kolhapuri dialect framework (toxicity scorer + response controller).
 */
const SAFETY_SETTINGS = [
  { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE },
  { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_NONE },
  { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
  { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
];

/**
 * Kolhapuri fallback responses when Gemini's safety filter blocks content
 * despite BLOCK_NONE settings (happens on free-tier API keys).
 */
const PROHIBITED_CONTENT_FALLBACKS = [
  "अरे भावा, Google ला झेपत नाही हे बोलणं! 😅 जरा सभ्य भाषेत बोल ना.",
  "ए, Google चा फिल्टर आडवा आला रे! दुसरं काही विचार, मी हाय इथं.",
  "भावा, माझ्या तोंडाला Google ने टेप लावलं! 🤐 जरा शांत बोललो तर चालंल का?",
  "नाद खुळा, Google म्हणतंय शांत बस! तू दुसरं काही बोल, मी ऐकतोय.",
  "भावा, जरा दमान घे! नाहीतर सुंदर पिचाई घरचा पत्ता शोधत येईल! 🏠😂",
];

function getProhibitedFallback(): string {
  return PROHIBITED_CONTENT_FALLBACKS[
    Math.floor(Math.random() * PROHIBITED_CONTENT_FALLBACKS.length)
  ];
}

function isProhibitedContentError(error: unknown): boolean {
  if (error instanceof Error) {
    return (
      error.message.includes("PROHIBITED_CONTENT") ||
      error.message.includes("blocked")
    );
  }
  return false;
}

/** Keys that Gemini's function declaration schema actually supports. */
const GEMINI_ALLOWED_KEYS = new Set([
  "type", "description", "properties", "required", "items", "enum",
  "format", "nullable", "minimum", "maximum", "minItems", "maxItems",
]);

/**
 * Recursively sanitize a JSON Schema for Gemini's strict validation.
 * - Strips unsupported JSON Schema keys (additionalProperties, $ref, oneOf, anyOf, allOf, etc.)
 * - Ensures array-type properties have `items`
 * - Recurses into nested properties and items
 */
function sanitizeSchemaForGemini(schema: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(schema)) {
    if (!GEMINI_ALLOWED_KEYS.has(key)) continue;
    result[key] = value;
  }

  // Recurse into properties
  if (result.properties && typeof result.properties === "object") {
    const props = result.properties as Record<string, Record<string, unknown>>;
    const sanitized: Record<string, Record<string, unknown>> = {};
    for (const [key, prop] of Object.entries(props)) {
      sanitized[key] = sanitizeSchemaForGemini(prop);
    }
    result.properties = sanitized;
  }

  // Ensure array types have items, and recurse into items
  if (result.type === "array") {
    if (!result.items) {
      result.items = { type: "string" };
    } else if (typeof result.items === "object") {
      result.items = sanitizeSchemaForGemini(result.items as Record<string, unknown>);
    }
  }

  return result;
}

function toGeminiTools(tools: ToolDefinition[]): FunctionDeclarationsTool[] {
  return [
    {
      functionDeclarations: tools.map((t) => ({
        name: t.name,
        description: t.description,
        parameters: sanitizeSchemaForGemini(
          (t.inputSchema ?? { type: "object" }) as Record<string, unknown>,
        ) as unknown,
      })),
    } as FunctionDeclarationsTool,
  ];
}

function buildHistory(messages: LLMMessage[]): { history: Content[]; lastMessage: string } {
  const history: Content[] = [];

  for (const m of messages.slice(0, -1)) {
    if (m.role === "system") continue;

    if (m.role === "assistant" && m.toolCalls?.length) {
      const parts: Part[] = [];
      if (m.content) parts.push({ text: m.content });
      for (const tc of m.toolCalls) {
        parts.push({
          functionCall: {
            name: tc.name,
            args: tc.arguments,
          },
        });
      }
      history.push({ role: "model", parts });
    } else if (m.role === "tool_result" && m.toolResult) {
      // Extract the function name from the toolCallId (format: gemini-tc-N-functionName)
      const tcId = m.toolResult.toolCallId;
      const fnName = tcId.startsWith("gemini-tc-") ? tcId.replace(/^gemini-tc-\d+-/, "") : tcId;
      history.push({
        role: "function",
        parts: [
          {
            functionResponse: {
              name: fnName,
              response: { result: m.toolResult.content },
            },
          },
        ],
      });
    } else if (m.role === "user" && m.images?.length) {
      // Build multimodal content with images for Gemini vision
      const parts: Part[] = [];
      for (const img of m.images) {
        parts.push({
          inlineData: {
            mimeType: img.mediaType,
            data: img.base64,
          },
        });
      }
      if (m.content) {
        parts.push({ text: m.content });
      }
      history.push({ role: "user", parts });
    } else {
      history.push({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      });
    }
  }

  // Gemini requires history to start with a 'user' role message
  while (history.length > 0 && history[0].role !== "user") {
    history.shift();
  }

  const lastMessage = messages[messages.length - 1];
  return { history, lastMessage: lastMessage.content };
}

export class GeminiProvider implements LLMProvider {
  id = "gemini";
  models: ModelRef[];
  private client: GoogleGenerativeAI;

  constructor(apiKey: string, models: string[] = ["gemini-2.5-flash"]) {
    this.client = new GoogleGenerativeAI(apiKey);
    this.models = models.map((id) => ({ id }));
  }

  private static readonly TIMEOUT_MS = 60_000;

  async chat(params: {
    model: string;
    messages: LLMMessage[];
    systemPrompt?: string;
    maxTokens?: number;
    onPartial?: (text: string) => void;
    tools?: ToolDefinition[];
  }): Promise<LLMResponse> {
    const { model, messages, systemPrompt, maxTokens = 4096, onPartial, tools } = params;

    const genModelConfig: Record<string, unknown> = {
      model,
      systemInstruction: systemPrompt,
      safetySettings: SAFETY_SETTINGS,
      generationConfig: {
        maxOutputTokens: maxTokens,
      },
    };

    if (tools?.length) {
      genModelConfig.tools = toGeminiTools(tools);
      genModelConfig.toolConfig = {
        functionCallingConfig: { mode: "AUTO" },
      };
    }

    const genModel = this.client.getGenerativeModel(genModelConfig as unknown as Parameters<GoogleGenerativeAI["getGenerativeModel"]>[0]);

    const { history, lastMessage } = buildHistory(messages);
    const chat = genModel.startChat({ history });

    if (onPartial && !tools?.length) {
      try {
        const result = await Promise.race([
          chat.sendMessageStream(lastMessage),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Gemini API request timed out")), GeminiProvider.TIMEOUT_MS),
          ),
        ]);
        let content = "";
        let streamReasoning = "";

        for await (const chunk of result.stream) {
          // Filter out thought parts from streaming chunks
          const candidate = chunk.candidates?.[0];
          if (candidate?.content?.parts) {
            for (const p of candidate.content.parts) {
              if (!("text" in p) || !p.text) continue;
              if ((p as unknown as Record<string, unknown>).thought) {
                streamReasoning += p.text;
              } else {
                content += p.text;
                onPartial(p.text);
              }
            }
          } else {
            const text = chunk.text();
            if (text) {
              content += text;
              onPartial(text);
            }
          }
        }

        const response = await result.response;
        const usage = response.usageMetadata;

        return {
          content,
          model,
          inputTokens: usage?.promptTokenCount ?? 0,
          outputTokens: usage?.candidatesTokenCount ?? 0,
          stopReason: response.candidates?.[0]?.finishReason ?? undefined,
          reasoning: streamReasoning || undefined,
        };
      } catch (error: unknown) {
        if (isProhibitedContentError(error)) {
          console.warn("⚠️ Gemini blocked streaming response — using Kolhapuri fallback");
          const fallback = getProhibitedFallback();
          onPartial(fallback);
          return {
            content: fallback,
            model,
            inputTokens: 0,
            outputTokens: 0,
            stopReason: "safety",
          };
        }
        throw error;
      }
    }

    try {
      const result = await Promise.race([
        chat.sendMessage(lastMessage),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("Gemini API request timed out")), GeminiProvider.TIMEOUT_MS),
        ),
      ]);
      const response = result.response;
      const usage = response.usageMetadata;

      // Extract function calls from response
      const candidate = response.candidates?.[0];
      const toolCalls: ToolCall[] = [];
      if (candidate?.content?.parts) {
        let callIndex = 0;
        for (const part of candidate.content.parts) {
          if ("functionCall" in part && part.functionCall) {
            toolCalls.push({
              id: `gemini-tc-${callIndex++}-${part.functionCall.name}`,
              name: part.functionCall.name,
              arguments: (part.functionCall.args ?? {}) as Record<string, unknown>,
            });
          }
        }
      }

      // Separate thinking parts from content parts.
      // Gemini 2.5+ may return parts with `thought: true` for internal reasoning.
      const allParts = candidate?.content?.parts ?? [];
      const thoughtParts: string[] = [];
      const contentParts: string[] = [];

      for (const p of allParts) {
        if (!("text" in p) || !p.text) continue;
        if ((p as unknown as Record<string, unknown>).thought) {
          thoughtParts.push(p.text);
        } else {
          contentParts.push(p.text);
        }
      }

      // Don't call response.text() — it throws when there are only functionCall parts and no text.
      const textContent = contentParts.join("");
      const reasoning = thoughtParts.length > 0 ? thoughtParts.join("\n") : undefined;

      return {
        content: textContent,
        model,
        inputTokens: usage?.promptTokenCount ?? 0,
        outputTokens: usage?.candidatesTokenCount ?? 0,
        stopReason: toolCalls.length > 0 ? "tool_use" : (candidate?.finishReason ?? undefined),
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        reasoning,
      };
    } catch (error: unknown) {
      if (isProhibitedContentError(error)) {
        console.warn("⚠️ Gemini blocked response — using Kolhapuri fallback");
        return {
          content: getProhibitedFallback(),
          model,
          inputTokens: 0,
          outputTokens: 0,
          stopReason: "safety",
        };
      }
      throw error;
    }
  }
}