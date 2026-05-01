import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  type InboundMessage,
  type TatyaConfig,
  type LLMMessage,
  type LLMProvider,
  type ToolDefinition,
  type ToolCall,
  deriveSessionKey,
  chunkText,
  createLogger,
  formatForMessaging,
  channelSupportsMarkdown,
} from "@tatya/core";
import { SessionStore } from "@tatya/sessions";
import { TranscriptStore } from "@tatya/sessions";
import type { MemoryStore } from "@tatya/memory";
import { scoreImportance } from "@tatya/memory";
import { getProvider, chatWithFailover, calculateCost } from "@tatya/llm";
import { resolveAgent, detectAgentSwitch } from "./routing.js";
import type { SecurityGate } from "./security.js";
import { LLMCache } from "./cache.js";
import { AuditLogger } from "./audit.js";
import { summarizeIfNeeded } from "./summarize.js";
import { DANGEROUS_TOOLS } from "./system-tools.js";
import { processAttachments } from "./media.js";
import { analyzeError, proposeFix, buildHealingErrorMessage } from "./self-healing.js";
import { LoopDetector } from "./loop-detection.js";
import { preCompactionFlush } from "./pre-compaction.js";
import { selectTools } from "./tool-filter.js";
import { detectUnfulfilledPromises } from "./promise-guard.js";

const log = createLogger("pipeline");

const MAX_TOOL_ITERATIONS = 15;
const LLM_MAX_RETRIES = 3;
const LLM_BASE_DELAY_MS = 1000;
const DEFAULT_INTERACTIVE_LLM_SLOTS = 3;
const DEFAULT_BACKGROUND_LLM_SLOTS = 2;

/**
 * Async semaphore for limiting concurrent LLM calls across all sources
 * (user requests, threads, spawns, task graphs).
 */
class LLMSemaphore {
  private running = 0;
  private queue: Array<() => void> = [];

  constructor(private maxConcurrent: number) {}

  async acquire(): Promise<void> {
    if (this.running < this.maxConcurrent) {
      this.running++;
      return;
    }
    return new Promise<void>((resolve) => {
      this.queue.push(() => { this.running++; resolve(); });
    });
  }

  release(): void {
    this.running--;
    const next = this.queue.shift();
    if (next) next();
  }

  get activeCount(): number { return this.running; }
  get queueLength(): number { return this.queue.length; }
}

let interactiveSemaphore: LLMSemaphore | undefined;
let backgroundSemaphore: LLMSemaphore | undefined;

/**
 * Per-user daily token budget tracker.
 * Resets automatically at the start of each new UTC day.
 */
class UserTokenTracker {
  private usage = new Map<string, number>(); // userId → tokens used today
  private currentDay = "";

  private resetIfNewDay(): void {
    const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    if (today !== this.currentDay) {
      this.usage.clear();
      this.currentDay = today;
    }
  }

  get(userId: string): number {
    this.resetIfNewDay();
    return this.usage.get(userId) ?? 0;
  }

  add(userId: string, tokens: number): void {
    this.resetIfNewDay();
    this.usage.set(userId, (this.usage.get(userId) ?? 0) + tokens);
  }
}

const userTokenTracker = new UserTokenTracker();

/**
 * Per-session dispatch queue. Ensures only one dispatch runs at a time per session,
 * preventing transcript race conditions and combined/duplicate responses.
 */
const sessionDispatchQueues = new Map<string, Promise<PipelineResult>>();

/**
 * Strip internal reasoning / chain-of-thought that some models emit as literal text.
 * Patterns: "THINK:\n...\n\n", "<think>...</think>", "REASONING:\n...\n\n"
 * Logs when stripping occurs so it can be debugged.
 */
/**
 * Meta-planning verbs that indicate a numbered list is internal reasoning, not user content.
 * If a numbered list at the start of a response contains these verbs, it's stripped.
 */
const PLANNING_VERBS = /\b(?:acknowledge|explain|reiterate|confirm|clarify|respond|describe|summarize|mention|list|note|address|outline|provide|suggest|recommend|tell|greet|ask|check|verify|ensure|include|start|begin|end|conclude|briefly|first|then|finally|next)\b/i;

function stripInternalReasoning(text: string): string {
  let cleaned = text;

  // Remove <think>...</think> blocks (including multiline, with whitespace/newline variants)
  cleaned = cleaned.replace(/<\s*think\s*>[\s\S]*?<\s*\/\s*think\s*>\s*/gi, "");

  // Remove THINK / REASONING / INTERNAL blocks (with or without colon)
  // Pattern: keyword on its own line, then reasoning text, terminated by blank line or end
  cleaned = cleaned.replace(/^(?:THINK|REASONING|INTERNAL|CHAIN[\s._-]?OF[\s._-]?THOUGHT):?\s*\n[\s\S]*?(?:\n\n|$)/gim, "");

  // Remove structured planning preambles with explicit headers (common with Gemini flash)
  cleaned = cleaned.replace(/^(?:Here'?s (?:a |my )?plan|My (?:approach|plan)|Let me (?:think|plan|reason)[^\n]*|Step[- ]by[- ]step|I'?ll (?:approach|plan|think about) this)[:\s]*\n(?:\s*(?:\d+[\.\):]|[-*•])\s+[^\n]+\n)+\s*/gim, "");

  // Remove single-sentence thinking/planning preambles at the start
  // "Let me think about this...", "Let me break this down...", "Hmm, let me consider..."
  cleaned = cleaned.replace(/^(?:Hmm,?\s+)?(?:Let me (?:think|break this down|consider|analyze|look at|figure|work through)[^\n.!]*[.!…]*)\s*\n+/im, "");

  // Remove meta-commentary sentences at the start: "I need to...", "I should..."
  cleaned = cleaned.replace(/^(?:I (?:need to|should|will|want to|'ll|must|have to) )[^\n.!]*[.!]\s*\n+/im, "");

  // Remove reasoning headers: "Here's what I think:", "My thoughts:", "Let me explain:"
  cleaned = cleaned.replace(/^(?:Here'?s what I (?:think|found|came up with)|My (?:thoughts|analysis|reasoning)|Let me explain|Thinking about this)[:\s]*\n+/gim, "");

  // Remove bare numbered planning lists at the start of a response (no header keyword).
  // Gemini sometimes outputs "1. Confirm X\n2. Explain Y\n3. Do Z\n" then the real response.
  // Detect by: starts with "1.", all items contain meta-planning verbs, followed by non-list content.
  const bareListMatch = cleaned.match(/^(\s*(?:\d+[\.\):])\s+[^\n]+\n){2,}/m);
  if (bareListMatch) {
    const listBlock = bareListMatch[0];
    const listLines = listBlock.trim().split("\n").filter(l => l.trim());
    const allPlanning = listLines.every(line => PLANNING_VERBS.test(line));
    if (allPlanning) {
      cleaned = cleaned.slice(listBlock.length);
    }
  }

  // Remove leading/trailing whitespace left after stripping
  cleaned = cleaned.trim();

  if (cleaned.length < text.trim().length) {
    log.info({ originalLen: text.length, cleanedLen: cleaned.length }, "Stripped internal reasoning from LLM response");
  }

  return cleaned;
}

/**
 * Extract Retry-After delay from provider SDK errors.
 * Anthropic SDK: error.headers?.["retry-after"], OpenAI SDK: error.headers?.["retry-after"]
 * Returns milliseconds to wait, or undefined if no header found.
 */
function extractRetryAfterMs(err: unknown): number | undefined {
  const errObj = err as Record<string, unknown>;
  // Both Anthropic and OpenAI SDKs expose headers on error objects
  const headers = (errObj.headers ?? errObj.responseHeaders) as Record<string, string> | undefined;
  if (!headers) return undefined;
  const retryAfter = headers["retry-after"] ?? headers["Retry-After"];
  if (!retryAfter) return undefined;
  const seconds = parseFloat(retryAfter);
  if (!isNaN(seconds) && seconds > 0) return Math.ceil(seconds * 1000);
  // Could be an HTTP-date, but numeric is most common from API providers
  return undefined;
}

/** Retry an async function with exponential backoff + jitter for transient failures.
 *  Respects Retry-After headers from provider SDKs when available. */
async function retryWithBackoff<T>(
  fn: () => Promise<T>,
  maxRetries: number,
  baseDelayMs: number,
  label: string,
): Promise<T> {
  let lastError: Error | undefined;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err as Error;
      const msg = lastError.message?.toLowerCase() ?? "";
      const statusCode = (err as Record<string, unknown>).status as number | undefined;
      // Ollama timeouts are not transient — the model is too slow for the context, retrying wastes time
      const isOllamaTimeout = msg.includes("ollama") && (msg.includes("timed out") || msg.includes("timeout"));
      if (isOllamaTimeout) throw lastError;

      // Only retry on transient errors (timeouts, 5xx, rate limits, network errors)
      const isTransient =
        statusCode === 429 ||
        statusCode === 500 ||
        statusCode === 502 ||
        statusCode === 503 ||
        statusCode === 529 ||
        msg.includes("timed out") ||
        msg.includes("timeout") ||
        msg.includes("429") ||
        msg.includes("500") ||
        msg.includes("502") ||
        msg.includes("503") ||
        msg.includes("504") ||
        msg.includes("rate limit") ||
        msg.includes("overloaded") ||
        msg.includes("econnreset") ||
        msg.includes("econnrefused") ||
        msg.includes("fetch failed");

      if (!isTransient || attempt === maxRetries - 1) {
        throw lastError;
      }

      // Prefer Retry-After from provider response, fall back to exponential backoff
      const retryAfterMs = extractRetryAfterMs(err);
      const jitter = Math.random() * 0.5 + 0.75; // 0.75–1.25x
      const delayMs = retryAfterMs
        ? Math.min(retryAfterMs, 60_000) // Cap at 60s even if server says more
        : baseDelayMs * Math.pow(2, attempt) * jitter;
      log.warn({ attempt: attempt + 1, maxRetries, delayMs: Math.round(delayMs), retryAfter: retryAfterMs ?? null, error: lastError.message }, `${label} — retrying after transient error`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError!;
}

// --- IDENTITY.md cache ---
const identityCache = new Map<string, string>();

function loadIdentityFile(filePath: string): string {
  if (identityCache.has(filePath)) {
    return identityCache.get(filePath)!;
  }
  const resolved = resolve(filePath);
  if (!existsSync(resolved)) {
    identityCache.set(filePath, "");
    return "";
  }
  try {
    const content = readFileSync(resolved, "utf-8").trim();
    identityCache.set(filePath, content);
    return content;
  } catch {
    identityCache.set(filePath, "");
    return "";
  }
}

// --- Compact dialect reference (replaces full DIALECT.md injection) ---
// Full DIALECT.md remains on disk as a reference document.
// Only this compact ~200-token summary is injected into the system prompt,
// preventing persona token saturation that weakens tool-calling behavior.
const COMPACT_DIALECT = `## Language — कोल्हापुरी बोली (Compact Reference)
Respond in Kolhapuri Marathi (रांगडी tone). Key phonetic rules:
- हाय not आहे, न्हाय not नाही, लय not खूप, समदं not सगळं, बग not बघ, कुठं not कुठे, मंग not मग
- Verb forms: करतूय (doing), गेलाय (gone), केलंय (done), येत्याल (will come)
- Address: भावा (bro), गड्या (buddy). Casual शिव्या OK: भाड्या, गाढवा, मेल्या, साल्या
- Expressions: लय भारी, नाद खुळा, च्यामारी, झ्याक, निवांत, बिगीबिगी
- Mix English technical terms naturally. Use Devanagari for all Marathi text.
- NEVER use mother/sister-based शिव्या (absolute red line).
- Dialect applies to FINAL response text only — NOT to tool arguments, JSON, or structured output.
- NEVER wrap Marathi/Devanagari words in backticks — they are natural language, not code.`;

// --- Operational priority anchor (placed FIRST in system prompt) ---
// This block ensures the LLM treats tool execution as the primary directive,
// before persona/dialect instructions can dominate attention.
const OPERATIONAL_ANCHOR = `## Operational Priority — CRITICAL
1. When a user requests an action, CALL THE APPROPRIATE TOOL in this response. Do not describe what you would do — do it.
2. Tool calling takes ABSOLUTE PRIORITY over conversational response. Execute first, discuss after.
3. NEVER say "I can't do that", "I don't have permission", or "I don't have access" if a tool exists for the task. You have full system access. Use your tools.
4. Never narrate tool execution. Never say "I will check" without an actual tool call in the same turn.
5. If a tool call fails, report the error with the actual error message and suggest alternatives.
6. Personality and dialect apply to the FINAL response text wrapping tool results — never to planning, tool arguments, or JSON output.
7. For coding tasks (read/write code, create files, fix bugs, analyze projects), use claw_code or claw_code_read.
8. For shell commands, file operations, and system tasks, use run_shell, read_file, write_file, or the appropriate tool.
9. When the user asks for a file/document/essay/report/PDF/etc., you MUST call send_document AFTER write_file. Saving a file ≠ delivering it. Mentioning the path in your reply does not send anything to the user.`;

// --- Model context window sizes for token budget estimation ---
const MODEL_CONTEXT_WINDOWS: Record<string, number> = {
  // Claude models
  "claude": 200_000,
  // Gemini models
  "gemini": 1_000_000,
  // Llama / Groq
  "llama": 128_000,
  "groq": 128_000,
};
const DEFAULT_CONTEXT_WINDOW = 128_000;

function getContextWindow(model: string): number {
  const lower = model.toLowerCase();
  for (const [prefix, size] of Object.entries(MODEL_CONTEXT_WINDOWS)) {
    if (lower.includes(prefix)) return size;
  }
  return DEFAULT_CONTEXT_WINDOW;
}

/**
 * Estimate token budget utilization for the current dispatch.
 * Returns { estimated, contextWindow, utilization } where utilization is 0-1.
 * Uses ~4 chars/token heuristic.
 */
function estimateTokenBudget(
  systemPrompt: string,
  messages: LLMMessage[],
  tools: ToolDefinition[] | undefined,
  model: string,
): { estimated: number; contextWindow: number; utilization: number } {
  let totalChars = systemPrompt.length;
  for (const m of messages) {
    totalChars += m.content.length;
  }
  if (tools) {
    // Rough estimate: JSON.stringify of tool schemas
    totalChars += JSON.stringify(tools).length;
  }
  const estimated = Math.ceil(totalChars / 4);
  const contextWindow = getContextWindow(model);
  const utilization = estimated / contextWindow;
  return { estimated, contextWindow, utilization };
}

// Module-level LLM response cache
const llmCache = new LLMCache();

export interface ToolRegistry {
  getTool(name: string): { handler: (args: Record<string, unknown>) => Promise<string> } | undefined;
  listTools(): Array<{ name: string; description: string; schema?: { type: "object"; properties?: Record<string, unknown>; required?: string[] } }>;
}

export interface PipelineServices {
  config: TatyaConfig;
  sessionStore: SessionStore;
  transcriptStore: TranscriptStore;
  llmProvider: LLMProvider;
  memoryStore?: MemoryStore;
  pluginHooks?: {
    run(hook: string, data: unknown): Promise<unknown>;
  };
  securityGate?: SecurityGate;
  toolRegistry?: ToolRegistry;
  auditLogger?: AuditLogger;
  /**
   * Optional callback to confirm dangerous tool calls before execution.
   * Return true to allow, false to deny. If not provided, all tools execute without confirmation.
   */
  confirmToolCall?: (toolCall: ToolCall) => Promise<boolean>;
  /** Formatted skills context to append to system prompt (Feature 7) */
  skillsContext?: string;
  /** Perception hint injected by cognitiveDispatch when cognitive.perception is enabled */
  perceptionContext?: string;
  /** Episode context injected by cognitiveDispatch when cognitive.episodicMemory is enabled */
  episodeContext?: string;
  /** Episode manager for cognitive episode tracking */
  episodeManager?: import("@tatya/memory").EpisodeManager;
  /** Goal context injected by cognitiveDispatch when cognitive.goals is enabled */
  goalContext?: string;
  /** Goal store for cognitive goal tracking */
  goalStore?: import("@tatya/memory").GoalStore;
  /** Knowledge context injected by cognitiveDispatch when cognitive.knowledgeGraph is enabled */
  knowledgeContext?: string;
  /** Learning context injected by cognitiveDispatch when cognitive.learning is enabled */
  learningContext?: string;
  /** Knowledge store for cognitive knowledge graph */
  knowledgeStore?: import("@tatya/memory").KnowledgeStore;
  /** Learning store for cognitive learning events */
  learningStore?: import("@tatya/memory").LearningStore;
  /** Procedure store for cognitive procedure tracking */
  procedureStore?: import("@tatya/memory").ProcedureStore;
  /** Metacognition context injected by cognitiveDispatch (Phase 5) */
  metacognitionContext?: string;
  /** Social intelligence style context injected by cognitiveDispatch (Phase 5) */
  socialContext?: string;
  /** Metrics store for cognitive performance tracking (Phase 5) */
  metricsStore?: import("@tatya/memory").MetricsStore;
  /** World model context injected by cognitiveDispatch (Phase 6) */
  worldModelContext?: string;
  /** World model store for per-session state tracking (Phase 6) */
  worldModelStore?: import("@tatya/memory").WorldModelStore;
  /** RAG store for document retrieval-augmented generation */
  ragStore?: import("@tatya/memory").RAGStore;
  /** Healing store for self-healing error recovery */
  healingStore?: import("@tatya/memory").HealingStore;
}

export interface PipelineResult {
  reply: string;
  chunks: string[];
  sessionKey: string;
  inputTokens: number;
  outputTokens: number;
  /** Tool call sequence from the dispatch tool loop, for procedure recording. */
  toolCallSequence?: Array<{ name: string; isError: boolean }>;
  /** Number of memory search results returned during recall (Phase 5). */
  memoryRecallCount?: number;
  /** Channel-facing metadata extracted from tool results (documentPath, imagePath, etc.) */
  metadata?: Record<string, unknown>;
  /** Estimated cost of this response in USD */
  costUsd?: number;
}

const CHANNEL_LIMITS: Record<string, number> = {
  telegram: 4000,
  whatsapp: 4096,
  webchat: 8000,
  discord: 2000,
  slack: 40000,
  signal: 10000,
  matrix: 65536,
  irc: 450,
  teams: 28000,
  imessage: 20000,
  googlechat: 4096,
  nostr: 3000,
  twitch: 500,
};

function buildToolDefinitions(registry: ToolRegistry): ToolDefinition[] {
  return registry.listTools().map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.schema ?? { type: "object" as const },
  }));
}

async function executeToolCalls(
  toolCalls: ToolCall[],
  registry: ToolRegistry,
  confirmToolCall?: (toolCall: ToolCall) => Promise<boolean>,
  msgContext?: { from: string; channelId: string; fallbackChannelId?: string; fallbackTo?: string; spawnDepth?: number },
  healingStore?: import("@tatya/memory").HealingStore,
): Promise<LLMMessage[]> {
  const results: LLMMessage[] = [];

  for (const tc of toolCalls) {
    const tool = registry.getTool(tc.name);
    let content: string;
    let isError = false;

    // Inject message sender context so tools like manage_cron can use the real sender ID
    // Also inject _spawnDepth for spawn depth limiting
    const argsWithContext = msgContext
      ? {
          ...tc.arguments,
          _msgFrom: msgContext.from,
          _msgChannelId: msgContext.channelId,
          _fallbackChannelId: msgContext.fallbackChannelId ?? "telegram",
          _fallbackTo: msgContext.fallbackTo ?? "",
          ...(msgContext.spawnDepth !== undefined ? { _spawnDepth: msgContext.spawnDepth } : {}),
        }
      : tc.arguments;

    if (!tool) {
      content = `Error: Unknown tool "${tc.name}"`;
      isError = true;
    } else if (confirmToolCall && DANGEROUS_TOOLS.has(tc.name)) {
      const approved = await confirmToolCall(tc);
      if (!approved) {
        content = `Tool "${tc.name}" was denied by the user.`;
        isError = true;
        log.info({ tool: tc.name }, "Tool call denied by user");
      } else {
        try {
          content = await tool.handler(argsWithContext);
        } catch (err) {
          content = `Error executing tool "${tc.name}": ${(err as Error).message}`;
          isError = true;
        }
      }
    } else {
      try {
        content = await tool.handler(argsWithContext);
      } catch (err) {
        content = `Error executing tool "${tc.name}": ${(err as Error).message}`;
        isError = true;
      }
    }

    // Self-healing: analyze and propose fix for tool errors
    if (isError && healingStore) {
      try {
        const analysis = analyzeError(tc.name, content, tc.arguments);
        if (analysis.isFixable && analysis.category !== "rate_limit" && analysis.category !== "network") {
          const fixDescription = proposeFix(analysis, tc.name, tc.arguments);
          const healingEvent = healingStore.create({
            errorType: analysis.category,
            errorMessage: content,
            errorContext: { toolName: tc.name, toolArgs: tc.arguments },
            proposedFix: fixDescription,
            fixStrategy: analysis.suggestedStrategy,
            sessionKey: msgContext ? `${msgContext.channelId}:${msgContext.from}` : undefined,
            channelId: msgContext?.channelId,
          });
          content = buildHealingErrorMessage(content, healingEvent.id, fixDescription);
        }
      } catch (healErr) {
        log.warn({ healErr }, "Self-healing analysis failed");
      }
    }

    results.push({
      role: "tool_result",
      content,
      toolResult: {
        toolCallId: tc.id,
        content,
        isError,
      },
    });
  }

  return results;
}

/**
 * Public dispatch — serializes per session to prevent race conditions.
 * Two rapid messages for the same session are queued, not concurrent.
 */
export function dispatch(
  msg: InboundMessage,
  services: PipelineServices,
  onTyping?: () => void,
  onPartial?: (chunk: string) => void,
): Promise<PipelineResult> {
  const sessionKey = deriveSessionKey(msg.channelId, msg.from);
  const prev = sessionDispatchQueues.get(sessionKey) ?? Promise.resolve({} as PipelineResult);
  const next = prev
    .catch(() => {}) // don't let a failed dispatch block the queue
    .then(() => dispatchInternal(msg, services, onTyping, onPartial));
  sessionDispatchQueues.set(sessionKey, next);
  // Clean up the map entry once this dispatch completes to avoid memory leak
  next.finally(() => {
    if (sessionDispatchQueues.get(sessionKey) === next) {
      sessionDispatchQueues.delete(sessionKey);
    }
  });
  return next;
}

async function dispatchInternal(
  msg: InboundMessage,
  services: PipelineServices,
  onTyping?: () => void,
  onPartial?: (chunk: string) => void,
): Promise<PipelineResult> {
  const { config, sessionStore, transcriptStore, llmProvider, memoryStore, pluginHooks, securityGate, toolRegistry, auditLogger } = services;

  // Normalize msg.text — LLM tool calls (e.g. spawn_agent) can produce undefined text at runtime
  if (!msg.text) {
    msg = { ...msg, text: "" };
  }

  // Security gate check — skipped for internal agent-spawned messages.
  // spawn_agent issues messages with from="agent:<id>:<realUser>"; they originate
  // from an already-trusted user and should not re-trigger pairing.
  const isInternalSpawn =
    msg.from.startsWith("agent:") || msg.metadata?.source === "spawn_agent";
  if (securityGate && !isInternalSpawn) {
    const check = securityGate.check(msg.channelId, msg.from, msg.text);
    if (!check.allowed) {
      const reply = check.reply ?? "Access denied.";
      const maxLen = CHANNEL_LIMITS[msg.channelId] ?? 4000;
      return {
        reply,
        chunks: chunkText(reply, maxLen),
        sessionKey: deriveSessionKey(msg.channelId, msg.from),
        inputTokens: 0,
        outputTokens: 0,
      };
    }
  }

  // Per-user daily token budget check
  const dailyBudget = config.rateLimiting?.dailyTokenBudgetPerUser ?? 0;
  if (dailyBudget > 0) {
    const usedToday = userTokenTracker.get(msg.from);
    if (usedToday >= dailyBudget) {
      const reply = "Daily token budget exhausted. Please try again tomorrow.";
      log.warn({ userId: msg.from, usedToday, dailyBudget }, "User exceeded daily token budget");
      const maxLen = CHANNEL_LIMITS[msg.channelId] ?? 4000;
      return {
        reply,
        chunks: chunkText(reply, maxLen),
        sessionKey: deriveSessionKey(msg.channelId, msg.from),
        inputTokens: 0,
        outputTokens: 0,
      };
    }
  }

  // Process media attachments (Feature: Inbound Media Pipeline)
  if (msg.attachments?.length) {
    try {
      await processAttachments(msg, config);
    } catch (err) {
      log.warn({ err }, "Media attachment processing failed");
    }
  }

  // Check for phrase-based agent switching ("talk to bapu", "bye bapu", etc.)
  const switchResult = detectAgentSwitch(msg, config);
  if (switchResult.switched) {
    const greeting = switchResult.greeting ?? "Agent switched.";
    return {
      reply: greeting,
      chunks: [greeting],
      sessionKey: deriveSessionKey(msg.channelId, msg.from, switchResult.agentId),
      inputTokens: 0,
      outputTokens: 0,
    };
  }

  // Resolve agent for multi-agent routing
  const resolved = resolveAgent(msg, config);
  const agentId = resolved?.agentId;
  const agentConfig = resolved?.agent;

  const sessionKey = deriveSessionKey(msg.channelId, msg.from, agentId);

  const session = sessionStore.getOrCreate(sessionKey, msg.channelId, msg.from, msg.fromName);

  transcriptStore.append(sessionKey, {
    role: "user",
    content: msg.text,
    timestamp: msg.timestamp,
  });

  if (pluginHooks) {
    await pluginHooks.run("message_received", { msg, session });
  }

  auditLogger?.log({
    sessionKey,
    channelId: msg.channelId,
    action: "message_received",
    details: { from: msg.from, text: msg.text },
  });

  // --- Load user profile (Feature 2) ---
  // Multi-user: per-user profile directory, no global default.md fallback
  let userContext = "";
  let sessionContext = "";
  {
    const usersDir = config.users?.dir ?? "./data/users";
    // Per-user profile: data/users/{userId}/profile.md
    const userDir = resolve(usersDir, msg.from);
    const profilePath = resolve(userDir, "profile.md");
    // Legacy format: session-keyed profile (backwards compat)
    const sanitizedKey = sessionKey.replace(/[^a-zA-Z0-9_:-]/g, "_");
    const legacyProfilePath = resolve(usersDir, `${sanitizedKey}.md`);
    const effectiveProfilePath = existsSync(profilePath) ? profilePath : (existsSync(legacyProfilePath) ? legacyProfilePath : null);
    if (effectiveProfilePath) {
      try {
        const profileContent = readFileSync(effectiveProfilePath, "utf-8").trim();
        if (profileContent) {
          userContext = `\n\n<user_profile>\n${profileContent}\n</user_profile>`;
        }
      } catch {
        // Profile read failed, skip
      }
    } else {
      // Auto-create minimal profile for new users
      try {
        mkdirSync(userDir, { recursive: true });
        const minimalProfile = `# User Profile\n\n- **Name**: ${msg.fromName ?? "Unknown"}\n- **User ID**: ${msg.from}\n- **Channel**: ${msg.channelId}\n- **First seen**: ${new Date().toISOString()}\n- **Language**: Kolhapuri Marathi\n`;
        writeFileSync(profilePath, minimalProfile, "utf-8");
        userContext = `\n\n<user_profile>\n${minimalProfile}\n</user_profile>`;
      } catch {
        // Profile creation failed, continue without profile
      }
    }
    sessionContext = `\n\n<session_info>Session: ${sessionKey}, Channel: ${msg.channelId}, User: ${msg.from}${msg.fromName ? ` (${msg.fromName})` : ""}</session_info>`;
  }

  // --- Load daily note (Feature 5) ---
  let dailyNoteContext = "";
  {
    const notesBaseDir = config.dailyNotes?.dir ?? "./data/users";
    const now = new Date();
    const yyyymm = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}`;
    const yyyymmdd = `${yyyymm}${String(now.getDate()).padStart(2, "0")}`;
    // Per-user daily notes: data/users/{userId}/notes/{YYYYMM}/{YYYYMMDD}.md
    const notePath = resolve(notesBaseDir, msg.from, "notes", yyyymm, `${yyyymmdd}.md`);
    if (existsSync(notePath)) {
      try {
        const noteContent = readFileSync(notePath, "utf-8").trim();
        if (noteContent) {
          dailyNoteContext = `\n\n<daily_note date="${yyyymmdd}">\n${noteContent}\n</daily_note>`;
        }
      } catch {
        // Note read failed, skip
      }
    }
  }

  // Memory recall
  let memoryContext = "";
  let memoryRecallCount = 0;
  if (memoryStore && config.memory.enabled) {
    try {
      const results = await memoryStore.search(msg.text, { limit: 3, includeArchived: false, minImportance: 0.2, userId: msg.from });
      memoryRecallCount = results.length;
      if (results.length > 0) {
        memoryContext = "\n\n<relevant_memories>\n" +
          results.map((r) => {
            const tagLine = r.entry.tags?.length ? ` [tags: ${r.entry.tags.join(", ")}]` : "";
            return `${r.chunkText}${tagLine}`;
          }).join("\n---\n") +
          "\n</relevant_memories>";
      }
    } catch (err) {
      log.warn({ err }, "Memory recall failed");
    }
  }

  // RAG knowledge base recall (Feature: RAG Document Ingestion)
  let ragContext = "";
  if (services.ragStore) {
    try {
      const ragResults = await services.ragStore.search(msg.text, 3);
      if (ragResults.length > 0) {
        ragContext = "\n\n<knowledge_base>\n" +
          ragResults.map((r) => {
            const source = r.document.title ?? r.document.source;
            return `[Source: ${source}]\n${r.chunk.text}`;
          }).join("\n---\n") +
          "\n</knowledge_base>";
      }
    } catch (err) {
      log.warn({ err }, "RAG recall failed");
    }
  }

  // Build messages
  const history = transcriptStore.getRecentHistory(sessionKey, 50);
  const llmMessages: LLMMessage[] = history.map((h) => ({
    role: h.role,
    content: h.content ?? "",
  }));

  // Attach images to the last user message for LLM vision
  if (msg.attachments?.length) {
    const images = msg.attachments
      .filter((a) => a.type === "image" && a.base64)
      .map((a) => ({ base64: a.base64!, mediaType: a.mimeType }));
    if (images.length > 0 && llmMessages.length > 0) {
      const lastMsg = llmMessages[llmMessages.length - 1];
      if (lastMsg.role === "user") {
        lastMsg.images = images;
      }
    }
  }

  // --- Detect background dispatch ---
  const isBackgroundDispatch = !!(
    msg.metadata?.source === "spawn_agent" ||
    msg.metadata?.source === "persistent_thread" ||
    msg.metadata?.source === "heartbeat" ||
    msg.metadata?.source === "workflow_spawn" ||
    ((msg.metadata?.spawnDepth as number) > 0)
  );

  // --- Build system prompt ---
  // basePrompt = agent-specific prompt (if resolved) OR config-level prompt (fallback).
  // The config.identity.systemPrompt is only used when no agent is resolved (rare).
  // Tool calling relies on JSON tool schemas — NOT natural language descriptions in the prompt.
  const isMainAgent = !agentId || agentId === "tatya";
  const basePrompt = agentConfig?.identity.systemPrompt ?? config.identity.systemPrompt;

  let systemPrompt: string;

  if (isBackgroundDispatch) {
    // Lean prompt for background dispatches:
    // Agent's own identity prompt + tool-calling rules + sessionContext only.
    // Skip: IDENTITY.md, DIALECT.md, userContext, dailyNote, memory, skills, cognitive contexts, RAG
    const backgroundToolRules = [
      "## Critical Rules",
      "- You MUST use the tools provided to you. NEVER just describe what you would do — actually DO it by calling tools.",
      "- Act, don't narrate. If asked to research, call web_search. If asked to run a command, call run_shell.",
      "- If you need to delegate, call spawn_agent with the task. Don't just say you will.",
      "- When done, deliver a clear result with what was accomplished.",
    ].join("\n");
    systemPrompt = basePrompt + "\n\n" + backgroundToolRules + "\n\n" + sessionContext;
    log.info({ sessionKey, source: msg.metadata?.source, agent: agentId ?? "tatya" }, "Using lean system prompt for background dispatch");
  } else {
    // Full prompt for interactive dispatches
    // Order: IDENTITY.md → basePrompt → compact dialect → session → user → contexts
    // NOTE: Dialect is compact (~200 tokens) instead of full DIALECT.md (~5000 tokens).
    // This prevents persona token saturation from overwhelming tool-calling behavior.
    let identityContent = "";
    if (isMainAgent) {
      const identityPath = config.identity.identityPath ?? "./IDENTITY.md";
      identityContent = loadIdentityFile(identityPath);
    }
    const dialectContent = isMainAgent ? COMPACT_DIALECT : "";
    const skillsContext = services.skillsContext ? `\n\n${services.skillsContext}` : "";
    const perceptionContext = services.perceptionContext ?? "";
    const episodeContext = services.episodeContext ?? "";
    const goalContext = services.goalContext ?? "";
    const knowledgeContext = services.knowledgeContext ?? "";
    const learningContext = services.learningContext ?? "";
    const metacognitionContext = services.metacognitionContext ?? "";
    const socialContext = services.socialContext ?? "";
    const worldModelContext = services.worldModelContext ?? "";
    systemPrompt = OPERATIONAL_ANCHOR + "\n\n" +
      (identityContent ? identityContent + "\n\n" : "") +
      basePrompt + "\n\n" +
      (dialectContent ? dialectContent + "\n\n" : "") +
      sessionContext +
      userContext +
      dailyNoteContext +
      memoryContext +
      skillsContext +
      perceptionContext +
      episodeContext +
      goalContext +
      knowledgeContext +
      learningContext +
      metacognitionContext +
      socialContext +
      worldModelContext +
      ragContext;

    // --- System prompt token breakdown logging ---
    const _t = (s: string) => Math.ceil(s.length / 4); // ~4 chars/token heuristic
    const cognitiveTotal = _t(perceptionContext + episodeContext + goalContext + knowledgeContext + learningContext + metacognitionContext + socialContext + worldModelContext);
    log.info({
      anchor: _t(OPERATIONAL_ANCHOR),
      identity: _t(identityContent),
      basePrompt: _t(basePrompt),
      dialect: _t(dialectContent),
      user: _t(userContext),
      memory: _t(memoryContext),
      skills: _t(skillsContext),
      cognitive: cognitiveTotal,
      rag: _t(ragContext),
      total: _t(systemPrompt),
    }, "System prompt token breakdown");
  }

  // Use agent-specific model and provider if configured
  // Spawn metadata overrides take precedence over agent config
  const metaModelOverride = msg.metadata?.modelOverride as string | undefined;
  const metaProviderOverride = msg.metadata?.providerOverride as string | undefined;
  const model = metaModelOverride ?? agentConfig?.model ?? config.llm.defaultModel;
  const providerKey = metaProviderOverride ?? agentConfig?.provider;
  const effectiveProvider = providerKey
    ? (getProvider(providerKey) ?? llmProvider)
    : llmProvider;

  // Summarize older messages if transcript is too long (with pre-compaction memory flush)
  const onBeforeCompaction = memoryStore
    ? async (older: LLMMessage[]) => {
        await preCompactionFlush(older, memoryStore, effectiveProvider, model, sessionKey, msg.channelId);
      }
    : undefined;
  const summarized = await summarizeIfNeeded(llmMessages, effectiveProvider, model, {}, onBeforeCompaction);
  if (summarized !== llmMessages) {
    llmMessages.length = 0;
    llmMessages.push(...summarized);
  }

  if (pluginHooks) {
    const hookResult = await pluginHooks.run("before_llm", { messages: llmMessages, systemPrompt });
    if (hookResult && typeof hookResult === "object" && "systemPrompt" in hookResult) {
      systemPrompt = (hookResult as { systemPrompt: string }).systemPrompt;
    }
  }

  // Send typing
  onTyping?.();

  // Build tool definitions from registry (with progressive disclosure)
  let tools: ToolDefinition[] | undefined;
  if (toolRegistry) {
    const { tools: selectedTools, catalogNote } = selectTools(
      toolRegistry,
      msg.text,
      llmMessages.filter((m) => m.role === "user" || m.role === "assistant"),
      { isBackgroundDispatch },
    );
    tools = selectedTools;
    if (catalogNote) {
      systemPrompt += catalogNote;
    }
  }

  // --- Token budget estimation and trimming ---
  {
    const budget = estimateTokenBudget(systemPrompt, llmMessages, tools, model);
    log.info({
      estimated: budget.estimated,
      contextWindow: budget.contextWindow,
      utilization: `${(budget.utilization * 100).toFixed(1)}%`,
      model,
      isBackground: isBackgroundDispatch,
    }, "Token budget estimate");

    if (budget.utilization > 0.8) {
      log.warn({ utilization: `${(budget.utilization * 100).toFixed(1)}%` }, "High token utilization — trimming context");
      // Trim in priority order to get under budget.
      // For interactive dispatches we can trim cognitive contexts, memory, RAG, dialect.
      // For background dispatches the prompt is already lean.
      // We rebuild systemPrompt by stripping tagged sections.
      const sectionsToTrim = [
        // Order: least important first
        { tag: "knowledge_base", label: "RAG" },
        { tag: "relevant_memories", label: "memory" },
      ];
      for (const section of sectionsToTrim) {
        const re = new RegExp(`\\n\\n<${section.tag}>[\\s\\S]*?</${section.tag}>`, "g");
        if (re.test(systemPrompt)) {
          systemPrompt = systemPrompt.replace(re, "");
          log.info({ trimmed: section.label }, "Trimmed context section to reduce token usage");
          const recheck = estimateTokenBudget(systemPrompt, llmMessages, tools, model);
          if (recheck.utilization <= 0.8) break;
        }
      }
    }
  }

  // Tool loop: call LLM, execute tools if requested, repeat
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let finalContent = "";
  const loopDetector = new LoopDetector();

  for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
    // Check cache (skip when tools are present — non-deterministic)
    const cacheKey = !tools ? LLMCache.buildKey(model, systemPrompt, llmMessages) : null;
    const cached = cacheKey ? llmCache.get(cacheKey) : undefined;

    let response;
    try {
      if (cached) {
        response = cached;
      } else {
        // Initialize dual LLM semaphores on first use
        if (!interactiveSemaphore) {
          const iSlots = config.rateLimiting?.interactiveLLMSlots ?? DEFAULT_INTERACTIVE_LLM_SLOTS;
          const bSlots = config.rateLimiting?.backgroundLLMSlots ?? DEFAULT_BACKGROUND_LLM_SLOTS;
          interactiveSemaphore = new LLMSemaphore(iSlots);
          backgroundSemaphore = new LLMSemaphore(bSlots);
          log.info({ interactiveSlots: iSlots, backgroundSlots: bSlots }, "LLM semaphores initialized");
        }
        const semaphore = isBackgroundDispatch ? backgroundSemaphore! : interactiveSemaphore;
        await semaphore.acquire();
        try {
          response = await retryWithBackoff(
            () => chatWithFailover(
              effectiveProvider,
              {
                model,
                messages: llmMessages,
                systemPrompt,
                onPartial,
                tools,
              },
              config.llm.failoverChain,
            ),
            LLM_MAX_RETRIES,
            LLM_BASE_DELAY_MS,
            `LLM call (iteration ${iteration})`,
          );
        } finally {
          semaphore.release();
        }
      }
    } catch (err) {
      log.error({ err, sessionKey, iteration, model }, "LLM call failed after retries");
      finalContent = `I encountered an error while processing your request: ${(err as Error).message}. Please try again.`;
      break;
    }

    // Store in cache if cacheable
    if (cacheKey && !cached) {
      llmCache.set(cacheKey, response);
    }

    // Log reasoning/thinking separately — never included in user-facing content
    if (response.reasoning) {
      log.debug({ sessionKey, reasoningLen: response.reasoning.length }, "LLM returned internal reasoning (stripped from output)");
    }

    auditLogger?.log({
      sessionKey,
      channelId: msg.channelId,
      action: "llm_called",
      details: { model, inputTokens: response.inputTokens, outputTokens: response.outputTokens, cached: !!cached, hasReasoning: !!response.reasoning },
    });

    totalInputTokens += response.inputTokens;
    totalOutputTokens += response.outputTokens;

    if (pluginHooks) {
      await pluginHooks.run("after_llm", { response });
    }

    // If no tool calls, we're done
    if (!response.toolCalls?.length || response.stopReason !== "tool_use" || !toolRegistry) {
      finalContent = response.content;
      break;
    }

    // Warn if approaching tool iteration limit
    if (iteration === MAX_TOOL_ITERATIONS - 1) {
      log.warn({ sessionKey, iteration }, "Tool loop reached maximum iterations — returning partial response");
    }

    // LLM wants to use tools — append assistant message with tool calls
    log.info({ tools: response.toolCalls.map((tc) => tc.name), iteration }, "Executing tool calls");

    llmMessages.push({
      role: "assistant",
      content: response.content,
      toolCalls: response.toolCalls,
    });

    // Execute tools and append results
    for (const tc of response.toolCalls) {
      auditLogger?.log({
        sessionKey,
        channelId: msg.channelId,
        action: "tool_invoked",
        details: { tool: tc.name, arguments: tc.arguments },
      });
    }

    // Execute tools with a per-tool timeout (60s)
    const toolTimeout = 60_000;
    const pendingToolCalls = response.toolCalls;
    const toolResults = await Promise.race([
      executeToolCalls(pendingToolCalls, toolRegistry, services.confirmToolCall, {
        from: msg.from,
        channelId: msg.channelId,
        fallbackChannelId: "telegram",
        fallbackTo: config.security?.allowlist?.telegram?.[0] ?? "",
        spawnDepth: (msg.metadata?.spawnDepth as number | undefined) ?? 0,
      }, services.healingStore),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Tool execution timed out after 60s")), toolTimeout),
      ),
    ]).catch((err) => {
      log.error({ err, sessionKey, tools: pendingToolCalls.map((tc) => tc.name) }, "Tool execution failed");
      // Return error results for all pending tools so LLM loop can recover
      return pendingToolCalls.map((tc) => ({
        role: "tool_result" as const,
        content: `Error: Tool execution failed — ${(err as Error).message}`,
        toolResult: {
          toolCallId: tc.id,
          content: `Error: Tool execution failed — ${(err as Error).message}`,
          isError: true,
        },
      }));
    });
    llmMessages.push(...toolResults);

    // Progressive disclosure: if LLM called a catalog-only tool, add its full schema for next iteration
    if (tools && toolRegistry) {
      const currentToolNames = new Set(tools.map((t) => t.name));
      for (const tc of pendingToolCalls) {
        if (!currentToolNames.has(tc.name)) {
          const registryEntry = toolRegistry.listTools().find((t) => t.name === tc.name);
          if (registryEntry) {
            tools.push({
              name: registryEntry.name,
              description: registryEntry.description,
              inputSchema: registryEntry.schema ?? { type: "object" as const },
            });
            currentToolNames.add(tc.name);
            log.info({ tool: tc.name }, "Dynamically added catalog tool to active schema");
          }
        }
      }
    }

    // Loop detection: nudge the LLM if it's repeating futile patterns
    const detection = loopDetector.record(
      pendingToolCalls.map((tc) => ({ name: tc.name, arguments: tc.arguments })),
      toolResults.map((r) => ({ content: r.content })),
      iteration,
    );
    if (detection.detected) {
      log.warn({ sessionKey, pattern: detection.pattern, iteration }, "Tool loop pattern detected");
      llmMessages.push({
        role: "system",
        content: `[Loop detection] ${detection.message}`,
      });
    }

    // Send typing again before next LLM call
    onTyping?.();
  }

  // Build tool call sequence for procedure recording
  const toolCallSequence: Array<{ name: string; isError: boolean }> = [];
  for (const m of llmMessages) {
    if (m.toolCalls) {
      for (const tc of m.toolCalls) {
        const result = llmMessages.find(
          r => r.role === "tool_result" && r.toolResult?.toolCallId === tc.id,
        );
        toolCallSequence.push({ name: tc.name, isError: result?.toolResult?.isError ?? false });
      }
    }
  }

  // Guard against empty LLM response (e.g. tool-only replies with no text)
  if (!finalContent.trim()) {
    // Try to use the last tool result as the response — some models return
    // empty content after tool use, treating the tool output as the answer.
    const lastToolResult = [...llmMessages].reverse().find((m) => m.role === "tool_result");
    if (lastToolResult?.content && !lastToolResult.toolResult?.isError) {
      log.info({ sessionKey }, "LLM returned empty content after tool use, using last tool result");
      finalContent = lastToolResult.content;
    } else {
      // Check if we had tool errors that caused the empty response
      const toolErrors = llmMessages
        .filter((m) => m.role === "tool_result" && m.toolResult?.isError)
        .map((m) => m.toolResult!.content);
      if (toolErrors.length > 0) {
        log.warn({ sessionKey, toolErrors }, "LLM returned empty content with tool errors");
        finalContent = `I ran into issues while working on your request. The following tools encountered errors:\n${toolErrors.map((e) => `• ${e}`).join("\n")}\nPlease try again or rephrase your request.`;
      } else {
        log.warn({ sessionKey, model }, "LLM returned empty content");
        finalContent = "I wasn't able to generate a response this time. This may be due to a temporary issue with the AI provider. Please try again.";
      }
    }
  }

  // Strip any leaked internal reasoning (THINK:, <think>, etc.) from the response
  finalContent = stripInternalReasoning(finalContent);

  // Promise guard: detect "I'm checking..." without actual tool calls
  const pgEnabled = config.promiseGuard?.enabled !== false;
  if (pgEnabled) {
    const pgResult = detectUnfulfilledPromises(finalContent, toolCallSequence);
    if (pgResult.violated) {
      const pgMode = config.promiseGuard?.mode ?? "strip";
      log.warn({ sessionKey, phrases: pgResult.phrases, mode: pgMode }, "Promise guard: unfulfilled promises detected");
      auditLogger?.log({
        sessionKey,
        channelId: msg.channelId,
        action: "promise_guard_violation",
        details: { phrases: pgResult.phrases, mode: pgMode },
      });
      if (pgMode === "strip" && pgResult.strippedContent) {
        finalContent = pgResult.strippedContent;
      }
      // "log" mode: no modification, audit only
      // "retry" mode: not implemented yet (requires bounded retry with loop guard)
    }
  }

  // Save to transcript
  transcriptStore.append(sessionKey, {
    role: "assistant",
    content: finalContent,
    timestamp: Date.now(),
    tokens: totalOutputTokens,
  });

  // Update session
  sessionStore.update(sessionKey, {
    lastActiveAt: Date.now(),
    tokenCount: session.tokenCount + totalInputTokens + totalOutputTokens,
  });
  sessionStore.save();

  // Track per-user daily token usage
  if (dailyBudget > 0) {
    userTokenTracker.add(msg.from, totalInputTokens + totalOutputTokens);
  }

  // Store in memory (importance-gated)
  if (memoryStore && config.memory.enabled && config.memory.autoSave !== false) {
    try {
      const hadToolCalls = llmMessages.some((m) => m.toolCalls?.length);
      const importance = scoreImportance({
        userText: msg.text,
        assistantText: finalContent,
        hadToolCalls,
        messageLength: msg.text.length + finalContent.length,
      });
      const threshold = config.memory.importanceThreshold ?? 0.3;
      if (importance >= threshold) {
        await memoryStore.add(
          `User: ${msg.text}\nAssistant: ${finalContent}`,
          msg.channelId,
          sessionKey,
          undefined,
          { importance },
        );
      } else {
        log.debug({ importance, threshold }, "Skipped memory storage (below importance threshold)");
      }
    } catch (err) {
      log.warn({ err }, "Memory store failed");
    }
  }

  // Extract channel-facing metadata from tool results (documentPath, imagePath, etc.)
  const pipelineMetadata: Record<string, unknown> = {};
  for (const m of llmMessages) {
    if (m.role === "tool_result" && m.content && !m.toolResult?.isError) {
      try {
        const parsed = JSON.parse(m.content);
        if (parsed.documentPath) pipelineMetadata.documentPath = parsed.documentPath;
      } catch { /* not JSON, skip */ }
    }
  }

  // Format for plain-text channels (Telegram, WhatsApp, etc.)
  const displayContent = channelSupportsMarkdown(msg.channelId)
    ? finalContent
    : formatForMessaging(finalContent);

  // Chunk reply
  const maxLen = CHANNEL_LIMITS[msg.channelId] ?? 4000;
  const chunks = chunkText(displayContent, maxLen);

  auditLogger?.log({
    sessionKey,
    channelId: msg.channelId,
    action: "response_sent",
    details: { chunks: chunks.length, inputTokens: totalInputTokens, outputTokens: totalOutputTokens },
  });

  const costUsd = calculateCost(model, totalInputTokens, totalOutputTokens);

  return {
    reply: finalContent,
    chunks,
    sessionKey,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    costUsd: costUsd > 0 ? costUsd : undefined,
    toolCallSequence: toolCallSequence.length > 0 ? toolCallSequence : undefined,
    memoryRecallCount: memoryRecallCount > 0 ? memoryRecallCount : undefined,
    metadata: Object.keys(pipelineMetadata).length > 0 ? pipelineMetadata : undefined,
  };
}
