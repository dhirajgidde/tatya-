import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import type { PluginDefinition, PluginContext } from "@tatya/core";

export interface UserModelingOptions {
  dataDir?: string; // default "./data/users"
}

export interface UserModel {
  communicationStyle: "verbose" | "balanced" | "terse";
  expertiseLevel: "beginner" | "intermediate" | "expert";
  topInterests: string[]; // top 5 recurring topics
  activeHours: number[]; // hours of day (0-23) when user is most active
  totalInteractions: number;
  lastUpdated: number; // unix timestamp
  traits: Record<string, number>; // scored 0-1: curiosity, directness, patience, etc.
}

// --- Heuristic helpers ---

const STOP_WORDS = new Set([
  "i", "me", "my", "we", "our", "you", "your", "he", "she", "it", "they",
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for",
  "of", "with", "by", "from", "is", "are", "was", "were", "be", "been",
  "being", "have", "has", "had", "do", "does", "did", "will", "would",
  "could", "should", "may", "might", "can", "shall", "not", "no", "so",
  "if", "then", "that", "this", "these", "those", "what", "which", "who",
  "how", "when", "where", "why", "all", "each", "every", "both", "few",
  "more", "most", "some", "any", "much", "many", "very", "just", "also",
  "about", "up", "out", "than", "too", "only", "same", "into", "over",
  "after", "before", "between", "through", "during", "above", "below",
  "here", "there", "again", "once", "its", "him", "her", "them", "us",
  "their", "am", "as", "oh", "ok", "okay", "yes", "no", "yeah", "yep",
  "nope", "hi", "hello", "hey", "thanks", "thank", "please", "like",
  "get", "got", "make", "made", "know", "think", "want", "need", "use",
  "used", "one", "two", "still", "even", "well", "back", "now", "new",
  "see", "way", "come", "let", "don", "didn", "doesn", "won", "isn",
  "aren", "wasn", "weren", "couldn", "shouldn", "wouldn", "ll", "ve",
  "re", "going", "really", "thing", "things", "something", "anything",
]);

const TECHNICAL_KEYWORDS = new Set([
  "api", "function", "deploy", "server", "database", "query", "endpoint",
  "config", "configuration", "docker", "kubernetes", "ci", "cd", "pipeline",
  "git", "branch", "merge", "commit", "repository", "npm", "pnpm", "yarn",
  "typescript", "javascript", "python", "rust", "go", "react", "vue",
  "angular", "node", "express", "fastify", "postgres", "mysql", "redis",
  "mongodb", "sql", "graphql", "rest", "grpc", "websocket", "http",
  "https", "ssl", "tls", "certificate", "auth", "oauth", "jwt", "token",
  "middleware", "router", "controller", "service", "repository", "model",
  "schema", "migration", "seed", "fixture", "mock", "stub", "test",
  "unit", "integration", "e2e", "coverage", "lint", "prettier", "eslint",
  "webpack", "vite", "rollup", "esbuild", "bundle", "module", "import",
  "export", "async", "await", "promise", "callback", "stream", "buffer",
  "socket", "port", "proxy", "nginx", "load", "balancer", "cache",
  "queue", "worker", "cron", "scheduler", "lambda", "serverless",
  "container", "image", "volume", "network", "dns", "domain", "subdomain",
  "ssl", "env", "environment", "variable", "secret", "encryption",
  "hash", "algorithm", "complexity", "recursion", "iteration", "loop",
  "array", "object", "map", "set", "list", "stack", "queue", "tree",
  "graph", "binary", "hex", "regex", "pattern", "parse", "serialize",
  "deserialize", "json", "yaml", "toml", "xml", "csv", "interface",
  "type", "generic", "enum", "class", "inheritance", "polymorphism",
  "abstraction", "encapsulation", "refactor", "debug", "breakpoint",
  "log", "trace", "error", "exception", "handler", "middleware",
  "compiler", "interpreter", "runtime", "heap", "garbage", "collection",
]);

function extractWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
}

function classifyVerbosity(avgLength: number): "verbose" | "balanced" | "terse" {
  if (avgLength < 20) return "terse";
  if (avgLength > 200) return "verbose";
  return "balanced";
}

function classifyExpertise(techRatio: number): "beginner" | "intermediate" | "expert" {
  if (techRatio < 0.02) return "beginner";
  if (techRatio > 0.08) return "expert";
  return "intermediate";
}

function computeTopInterests(
  existingTopics: Record<string, number>,
  newWords: string[],
  limit: number = 5,
): { topics: Record<string, number>; top: string[] } {
  const topics = { ...existingTopics };
  for (const word of newWords) {
    if (!STOP_WORDS.has(word)) {
      topics[word] = (topics[word] ?? 0) + 1;
    }
  }
  const top = Object.entries(topics)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([word]) => word);
  return { topics, top };
}

function clamp(value: number, min: number = 0, max: number = 1): number {
  return Math.min(max, Math.max(min, value));
}

function exponentialMovingAvg(prev: number, next: number, alpha: number = 0.3): number {
  return clamp(prev * (1 - alpha) + next * alpha);
}

// --- Plugin ---

export function createUserModelingPlugin(options?: UserModelingOptions): PluginDefinition {
  const dataDir = options?.dataDir ?? "./data/users";

  return {
    id: "tatya-user-modeling",
    name: "User Modeling",

    async activate(ctx: PluginContext) {
      // Per-request state captured in message_received, consumed in before_llm / after_llm
      let currentSessionKey: string | null = null;
      let currentUserId: string | null = null;
      let currentMessageText: string = "";
      let currentTimestamp: number = Date.now();

      // Persistent topic frequency map per user (in-memory cache, persisted alongside model)
      const topicCaches = new Map<string, Record<string, number>>();

      // --- helpers ---

      function modelPath(userId: string): string {
        return resolve(dataDir, userId, "model.json");
      }

      async function loadModel(userId: string): Promise<UserModel | null> {
        const p = modelPath(userId);
        if (!existsSync(p)) return null;
        try {
          const raw = await readFile(p, "utf-8");
          return JSON.parse(raw) as UserModel;
        } catch {
          return null;
        }
      }

      async function saveModel(userId: string, model: UserModel): Promise<void> {
        const p = modelPath(userId);
        await mkdir(dirname(p), { recursive: true });
        await writeFile(p, JSON.stringify(model, null, 2), "utf-8");
      }

      function defaultModel(): UserModel {
        return {
          communicationStyle: "balanced",
          expertiseLevel: "intermediate",
          topInterests: [],
          activeHours: [],
          totalInteractions: 0,
          lastUpdated: Date.now(),
          traits: {
            curiosity: 0.5,
            directness: 0.5,
            patience: 0.5,
          },
        };
      }

      function sanitizeUserId(raw: string): string {
        return raw.replace(/[^a-zA-Z0-9_:-]/g, "_");
      }

      function extractUserId(sessionKey: string): string {
        // sessionKey format: "channelId:userId" or "channelId:userId:extra"
        const parts = sessionKey.split(":");
        return sanitizeUserId(parts.length >= 2 ? parts[1] : parts[0]);
      }

      // --- Hook: message_received — capture context for later hooks ---

      ctx.registerHook("message_received", async (data) => {
        const { msg } = data as {
          msg: { channelId: string; from: string; text?: string; timestamp?: number };
        };
        currentSessionKey = `${msg.channelId}:${msg.from}`;
        currentUserId = extractUserId(currentSessionKey);
        currentMessageText = msg.text ?? "";
        currentTimestamp = msg.timestamp ?? Date.now();
        return data;
      });

      // --- Hook: before_llm — inject user model into system prompt ---

      ctx.registerHook("before_llm", async (data) => {
        const { systemPrompt } = data as { messages: unknown[]; systemPrompt: string };

        if (!currentUserId) return data;

        const model = await loadModel(currentUserId);
        if (!model || model.totalInteractions < 5) return data;

        const block = formatModelBlock(model);
        const augmented = `${systemPrompt}\n\n${block}`;
        return { ...(data as Record<string, unknown>), systemPrompt: augmented };
      });

      // --- Hook: after_llm — update user model with heuristics ---

      ctx.registerHook("after_llm", async (data) => {
        if (!currentUserId || !currentMessageText) return data;

        const userId = currentUserId;
        const text = currentMessageText;
        const timestamp = currentTimestamp;

        // Load or create model
        let model = (await loadModel(userId)) ?? defaultModel();

        // Increment interaction count
        model.totalInteractions++;

        // --- Verbosity ---
        const msgLen = text.length;
        const prevStyle = { terse: 10, balanced: 100, verbose: 300 }[model.communicationStyle];
        const blendedLen = model.totalInteractions <= 1
          ? msgLen
          : prevStyle * 0.7 + msgLen * 0.3;
        model.communicationStyle = classifyVerbosity(blendedLen);

        // --- Expertise ---
        const words = extractWords(text);
        const totalWords = words.length || 1;
        const techCount = words.filter((w) => TECHNICAL_KEYWORDS.has(w)).length;
        const techRatio = techCount / totalWords;
        model.expertiseLevel = classifyExpertise(techRatio);

        // --- Topics ---
        const cache = topicCaches.get(userId) ?? {};
        const contentWords = words.filter((w) => !TECHNICAL_KEYWORDS.has(w) && w.length > 3);
        const { topics, top } = computeTopInterests(cache, contentWords);
        topicCaches.set(userId, topics);
        model.topInterests = top;

        // --- Activity hours ---
        const hour = new Date(timestamp).getHours();
        const hourCounts = new Map<number, number>();
        for (const h of model.activeHours) {
          hourCounts.set(h, (hourCounts.get(h) ?? 0) + 1);
        }
        hourCounts.set(hour, (hourCounts.get(hour) ?? 0) + 1);
        // Keep the raw list growing (capped at 200 entries for recency)
        model.activeHours.push(hour);
        if (model.activeHours.length > 200) {
          model.activeHours = model.activeHours.slice(-200);
        }

        // --- Traits ---
        // curiosity: question mark frequency
        const questionMarks = (text.match(/\?/g) || []).length;
        const curiositySignal = clamp(questionMarks / Math.max(text.length / 50, 1));
        model.traits.curiosity = exponentialMovingAvg(model.traits.curiosity ?? 0.5, curiositySignal);

        // directness: imperative/short sentences, exclamation marks, no hedging
        const sentences = text.split(/[.!?]+/).filter((s) => s.trim().length > 0);
        const shortImperative = sentences.filter((s) => s.trim().split(/\s+/).length <= 5).length;
        const directnessSignal = clamp(shortImperative / Math.max(sentences.length, 1));
        model.traits.directness = exponentialMovingAvg(model.traits.directness ?? 0.5, directnessSignal);

        // patience: longer messages & multi-sentence = more patient
        const patienceSignal = clamp(Math.min(sentences.length, 5) / 5);
        model.traits.patience = exponentialMovingAvg(model.traits.patience ?? 0.5, patienceSignal);

        model.lastUpdated = Date.now();
        await saveModel(userId, model);

        // Reset per-request state
        currentSessionKey = null;
        currentUserId = null;
        currentMessageText = "";

        return data;
      });

      // --- Tool: view_user_model ---

      ctx.registerTool(
        "view_user_model",
        "View the current dialectic user model for a user. Shows communication style, expertise level, interests, activity patterns, and personality traits.",
        {
          type: "object",
          properties: {
            sessionKey: {
              type: "string",
              description: "Session key identifying the user (e.g. telegram:12345). If omitted, uses the current session.",
            },
          },
        },
        async (args) => {
          let userId: string;
          if (args.sessionKey && typeof args.sessionKey === "string") {
            userId = extractUserId(args.sessionKey);
          } else if (currentUserId) {
            userId = currentUserId;
          } else {
            return "No session key provided and no active session context.";
          }

          const model = await loadModel(userId);
          if (!model) {
            return `No user model found for ${userId}. The model is built automatically after a few conversations.`;
          }

          return JSON.stringify(model, null, 2);
        },
      );

      ctx.logger.info("User modeling plugin activated (3 hooks + 1 tool)");
    },
  };
}

// --- Formatting ---

function formatModelBlock(model: UserModel): string {
  const peakHours = computePeakHours(model.activeHours);
  const traitLines = Object.entries(model.traits)
    .map(([k, v]) => `  ${k}: ${(v * 100).toFixed(0)}%`)
    .join("\n");

  return [
    "<user_model>",
    `Communication style: ${model.communicationStyle}`,
    `Expertise level: ${model.expertiseLevel}`,
    `Top interests: ${model.topInterests.length > 0 ? model.topInterests.join(", ") : "still learning"}`,
    `Peak active hours: ${peakHours.length > 0 ? peakHours.join(", ") : "unknown"}`,
    `Total interactions: ${model.totalInteractions}`,
    `Traits:`,
    traitLines,
    "</user_model>",
  ].join("\n");
}

function computePeakHours(hours: number[]): string[] {
  if (hours.length === 0) return [];
  const counts = new Map<number, number>();
  for (const h of hours) {
    counts.set(h, (counts.get(h) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([h]) => `${h}:00`);
}
