import type { PluginDefinition, PluginContext, LLMResponse } from "@tatya/core";
import type { LearningStore } from "@tatya/memory";
import type { MemoryStore } from "@tatya/memory";

export interface MemoryCuratorOptions {
  learningStore: LearningStore;
  memoryStore: MemoryStore;
  distillFn?: (store: MemoryStore, llmFn: any) => Promise<any>;
  channelSender?: (channelId: string, to: string, message: string) => Promise<void>;
  sessionStore?: any;
  nudgeIntervalHours?: number;
  inactivityDays?: number;
}

interface DetectedEvent {
  type: "preference" | "correction" | "pattern";
  description: string;
  confidence: number;
  context: Record<string, unknown>;
}

const PREFERENCE_PATTERNS = [
  { pattern: /\b(?:i\s+(?:prefer|like|love|enjoy|want|need)\s+)/i, confidence: 0.8 },
  { pattern: /\b(?:always\s+(?:use|do|make|give|send))\b/i, confidence: 0.7 },
  { pattern: /\b(?:don'?t\s+(?:ever|use|do|make|give|send|show))\b/i, confidence: 0.7 },
  { pattern: /\b(?:never\s+(?:use|do|make|give|send|show))\b/i, confidence: 0.75 },
  { pattern: /\bmy\s+(?:favorite|preferred|default)\b/i, confidence: 0.8 },
  { pattern: /\bi\s+(?:hate|dislike|avoid)\b/i, confidence: 0.75 },
];

const CORRECTION_PATTERNS = [
  { pattern: /\b(?:actually|no,?\s+i\s+meant)\b/i, confidence: 0.85 },
  { pattern: /\b(?:that'?s\s+(?:wrong|incorrect|not\s+right|not\s+what))\b/i, confidence: 0.9 },
  { pattern: /\b(?:i\s+(?:said|meant|asked\s+for))\b/i, confidence: 0.6 },
  { pattern: /\b(?:please\s+(?:correct|fix|change)\s+(?:that|this|it))\b/i, confidence: 0.7 },
  { pattern: /\b(?:not\s+(?:that|this),?\s+(?:but|rather))\b/i, confidence: 0.75 },
];

const TOOL_CHAIN_WINDOW = 10;
const toolCallHistory: string[] = [];

function detectEvents(userText: string, assistantText: string, toolCalls?: { name: string }[]): DetectedEvent[] {
  const events: DetectedEvent[] = [];

  for (const { pattern, confidence } of PREFERENCE_PATTERNS) {
    if (pattern.test(userText)) {
      const match = userText.match(pattern);
      const snippet = userText.slice(
        Math.max(0, (match?.index ?? 0) - 10),
        Math.min(userText.length, (match?.index ?? 0) + 120),
      );
      events.push({
        type: "preference",
        description: snippet.trim(),
        confidence,
        context: { source: "user_message" },
      });
      break;
    }
  }

  for (const { pattern, confidence } of CORRECTION_PATTERNS) {
    if (pattern.test(userText)) {
      const match = userText.match(pattern);
      const snippet = userText.slice(
        Math.max(0, (match?.index ?? 0) - 10),
        Math.min(userText.length, (match?.index ?? 0) + 120),
      );
      events.push({
        type: "correction",
        description: snippet.trim(),
        confidence,
        context: { source: "user_message", assistantResponse: assistantText.slice(0, 200) },
      });
      break;
    }
  }

  if (toolCalls?.length) {
    const names = toolCalls.map((tc) => tc.name);
    toolCallHistory.push(...names);
    if (toolCallHistory.length > TOOL_CHAIN_WINDOW * 5) {
      toolCallHistory.splice(0, toolCallHistory.length - TOOL_CHAIN_WINDOW * 5);
    }

    const chain = names.join(" → ");
    const chainCount = countSubsequence(toolCallHistory, names);
    if (chainCount >= 3 && names.length >= 2) {
      events.push({
        type: "pattern",
        description: `Repeated tool chain detected (${chainCount}x): ${chain}`,
        confidence: Math.min(0.9, 0.5 + chainCount * 0.1),
        context: { toolChain: names, occurrences: chainCount },
      });
    }
  }

  return events;
}

function countSubsequence(history: string[], chain: string[]): number {
  if (chain.length === 0) return 0;
  let count = 0;
  for (let i = 0; i <= history.length - chain.length; i++) {
    let match = true;
    for (let j = 0; j < chain.length; j++) {
      if (history[i + j] !== chain[j]) {
        match = false;
        break;
      }
    }
    if (match) count++;
  }
  return count;
}

const lastNudgeTime = new Map<string, number>();

export function createMemoryCuratorPlugin(options: MemoryCuratorOptions): PluginDefinition {
  const {
    learningStore,
    memoryStore,
    distillFn,
    channelSender,
    sessionStore,
    nudgeIntervalHours = 48,
    inactivityDays = 7,
  } = options;

  const nudgeCooldownMs = nudgeIntervalHours * 60 * 60 * 1000;
  const inactivityMs = inactivityDays * 24 * 60 * 60 * 1000;

  return {
    id: "tatya-memory-curator",
    name: "Memory Curator",

    async activate(ctx: PluginContext) {
      ctx.registerHook("after_llm", async (data: unknown) => {
        try {
          const { response } = data as { response: LLMResponse };
          const assistantText = response.content ?? "";
          const userText = (data as any).userText ?? (data as any).msg?.text ?? "";

          const events = detectEvents(userText, assistantText, response.toolCalls as any);

          for (const event of events) {
            learningStore.record({
              type: event.type === "pattern" ? "pattern" : event.type,
              description: event.description,
              confidence: event.confidence,
              context: event.context,
            });
            ctx.logger.debug({ type: event.type, confidence: event.confidence }, "Memory curator: learning event recorded");
          }
        } catch (err) {
          ctx.logger.warn({ err }, "Memory curator: after_llm hook error");
        }
      });

      ctx.registerTool(
        "memory_curate",
        "Manually trigger memory consolidation. Deduplicates, clusters, and summarizes old memories into concise entries.",
        {
          type: "object",
          properties: {
            olderThanDays: { type: "number", description: "Consolidate memories older than N days (default: 30)" },
            minClusterSize: { type: "number", description: "Minimum entries to form a cluster (default: 3)" },
            maxBatchSize: { type: "number", description: "Max entries to process in one run (default: 100)" },
          },
        },
        async (args) => {
          if (!distillFn) {
            return JSON.stringify({ error: "Distillation function not configured" });
          }

          try {
            const config = {
              olderThanDays: Number(args.olderThanDays) || 30,
              minClusterSize: Number(args.minClusterSize) || 3,
              maxBatchSize: Number(args.maxBatchSize) || 100,
            };

            const result = await distillFn(memoryStore, config);

            ctx.logger.info({ result }, "Memory curation completed");
            return JSON.stringify({
              success: true,
              ...result,
              message: `Consolidated: ${result.consolidated ?? 0} clusters, deduplicated: ${result.deduplicated ?? 0}, archived: ${result.archived ?? 0}`,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            ctx.logger.error({ err }, "Memory curation failed");
            return JSON.stringify({ error: `Curation failed: ${msg}` });
          }
        },
      );

      ctx.registerService(
        "memory-curator-nudge",
        async () => {
          if (!channelSender || !sessionStore) {
            ctx.logger.info("Memory curator nudge service: channelSender or sessionStore not configured, skipping");
            return;
          }

          const interval = setInterval(async () => {
            try {
              const now = Date.now();
              const sessions = typeof sessionStore.list === "function"
                ? sessionStore.list()
                : typeof sessionStore.getAll === "function"
                  ? sessionStore.getAll()
                  : [];

              for (const session of sessions) {
                const key = session.key ?? session.id ?? session.sessionKey;
                if (!key) continue;

                const lastActivity = session.lastActivityAt ?? session.updatedAt ?? session.lastMessage?.timestamp;
                if (!lastActivity) continue;

                const lastActivityMs = typeof lastActivity === "number" && lastActivity < 1e12
                  ? lastActivity * 1000
                  : lastActivity;

                const inactive = now - lastActivityMs > inactivityMs;
                if (!inactive) continue;

                const lastNudge = lastNudgeTime.get(key) ?? 0;
                if (now - lastNudge < nudgeCooldownMs) continue;

                const unapplied = learningStore.getUnapplied(5);
                if (unapplied.length === 0) continue;

                const channelId = session.channelId ?? session.channel;
                const to = session.peerId ?? session.from ?? session.userId;
                if (!channelId || !to) continue;

                const learningSnippets = unapplied
                  .slice(0, 3)
                  .map((e) => e.description)
                  .join(", ");

                const message = `काय रे, बरेच दिवस झालं बोलून! तुझ्याबद्दल काही गोष्टी लक्षात ठेवल्यात — ${learningSnippets}. बरोबर हाय ना?`;

                try {
                  await channelSender(channelId, to, message);
                  lastNudgeTime.set(key, now);
                  for (const event of unapplied.slice(0, 3)) {
                    learningStore.markApplied(event.id);
                  }
                  ctx.logger.info({ key, channelId, to }, "Memory curator: nudge sent");
                } catch (sendErr) {
                  ctx.logger.warn({ sendErr, key }, "Memory curator: failed to send nudge");
                }
              }
            } catch (err) {
              ctx.logger.warn({ err }, "Memory curator: nudge check error");
            }
          }, 6 * 60 * 60 * 1000);

          (ctx as unknown as Record<string, unknown>).__memoryCuratorNudgeInterval = interval;
        },
        async () => {
          const interval = (ctx as unknown as Record<string, unknown>).__memoryCuratorNudgeInterval as ReturnType<typeof setInterval> | undefined;
          if (interval) clearInterval(interval);
        },
      );

      ctx.logger.info("Memory curator plugin activated (1 hook, 1 tool, 1 service)");
    },
  };
}
