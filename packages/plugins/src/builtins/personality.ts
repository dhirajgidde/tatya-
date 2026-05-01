/**
 * Personality System Plugin
 *
 * Allows users to switch between personality modes that control
 * the bot's response style and language:
 * - रांगडा (default) — Kolhapuri rugged, casual, uses शिव्या
 * - formal — Standard Marathi, polite, professional
 * - tech — English-heavy technical, concise
 * - custom — User-provided personality prompt
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import type { PluginDefinition, PluginContext } from "@tatya/core";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PersonalityPluginOptions {
  dataDir?: string; // default "./data/users"
}

type PresetMode = "रांगडा" | "formal" | "tech";

interface PersonalityData {
  mode: PresetMode | "custom";
  customPrompt: string | null;
}

// ---------------------------------------------------------------------------
// Preset personality prompts
// ---------------------------------------------------------------------------

const PERSONALITY_PROMPTS: Record<PresetMode, string> = {
  "रांगडा":
    "रांगडी कोल्हापुरी बोलीत बोल. भाड्या/गाढवा/मेल्या मोकळं वापर. हाय/न्हाय/लय/बग वापर. English technical terms मिक्स कर.",
  formal:
    "शुद्ध मराठी बोली वापर. सभ्य आणि व्यावसायिक tone ठेव. शिव्या वापरू नकोस. आदरार्थी शब्द वापर.",
  tech:
    "Respond primarily in English with technical precision. Use Marathi only for greetings and casual asides. Be concise and structured.",
};

const VALID_MODES = ["रांगडा", "formal", "tech", "custom"] as const;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function sanitizeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9_:-]/g, "_");
}

function personalityPath(dataDir: string, sessionKey: string): string {
  const sanitized = sanitizeKey(sessionKey);
  return resolve(dataDir, sanitized, "personality.json");
}

function readPersonality(dataDir: string, sessionKey: string): PersonalityData {
  const filePath = personalityPath(dataDir, sessionKey);
  if (!existsSync(filePath)) {
    return { mode: "रांगडा", customPrompt: null };
  }
  try {
    const raw = readFileSync(filePath, "utf-8");
    return JSON.parse(raw) as PersonalityData;
  } catch {
    return { mode: "रांगडा", customPrompt: null };
  }
}

function writePersonality(dataDir: string, sessionKey: string, data: PersonalityData): void {
  const filePath = personalityPath(dataDir, sessionKey);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
}

function buildPersonalityBlock(data: PersonalityData): string {
  if (data.mode === "custom" && data.customPrompt) {
    return `<personality_mode mode="custom">\n${data.customPrompt}\n</personality_mode>`;
  }
  const prompt = PERSONALITY_PROMPTS[data.mode as PresetMode] ?? PERSONALITY_PROMPTS["रांगडा"];
  return `<personality_mode mode="${data.mode}">\n${prompt}\n</personality_mode>`;
}

// ---------------------------------------------------------------------------
// Plugin factory
// ---------------------------------------------------------------------------

export function createPersonalityPlugin(options?: PersonalityPluginOptions): PluginDefinition {
  const dataDir = options?.dataDir ?? "./data/users";

  // Cross-hook state: capture sessionKey from message_received for before_llm
  let pendingSessionKey: string | null = null;

  return {
    id: "tatya-personality",
    name: "Personality System",

    async activate(ctx: PluginContext) {
      // -----------------------------------------------------------------
      // Tool: set_personality
      // -----------------------------------------------------------------
      ctx.registerTool(
        "set_personality",
        "Switch the bot's personality/response style for this user. Modes: रांगडा (default Kolhapuri), formal (standard Marathi), tech (English technical), custom (provide your own prompt).",
        {
          type: "object",
          properties: {
            sessionKey: {
              type: "string",
              description: "Session key identifying the user (e.g. telegram:12345)",
            },
            mode: {
              type: "string",
              enum: ["रांगडा", "formal", "tech", "custom"],
              description: "Personality mode to set",
            },
            customPrompt: {
              type: "string",
              description: "Custom personality prompt (required when mode is 'custom', ignored otherwise)",
            },
          },
          required: ["sessionKey", "mode"],
        },
        async (args) => {
          const sessionKey = args.sessionKey as string;
          const mode = args.mode as string;
          const customPrompt = (args.customPrompt as string) ?? null;

          if (!VALID_MODES.includes(mode as typeof VALID_MODES[number])) {
            return `Invalid mode "${mode}". Valid modes: ${VALID_MODES.join(", ")}`;
          }

          if (mode === "custom" && !customPrompt) {
            return 'Mode "custom" requires a customPrompt argument.';
          }

          const data: PersonalityData = {
            mode: mode as PersonalityData["mode"],
            customPrompt: mode === "custom" ? customPrompt : null,
          };

          writePersonality(dataDir, sessionKey, data);

          const label = mode === "custom" ? "custom personality" : mode;
          return `Personality set to "${label}" for ${sessionKey}.`;
        },
      );

      // -----------------------------------------------------------------
      // Tool: get_personality
      // -----------------------------------------------------------------
      ctx.registerTool(
        "get_personality",
        "Get the current personality mode for a user.",
        {
          type: "object",
          properties: {
            sessionKey: {
              type: "string",
              description: "Session key identifying the user (e.g. telegram:12345)",
            },
          },
          required: ["sessionKey"],
        },
        async (args) => {
          const sessionKey = args.sessionKey as string;
          const data = readPersonality(dataDir, sessionKey);
          return JSON.stringify(data);
        },
      );

      // -----------------------------------------------------------------
      // Hook: message_received — capture sessionKey for before_llm
      // -----------------------------------------------------------------
      ctx.registerHook("message_received", async (data) => {
        const { msg } = data as { msg: { channelId: string; from: string } };
        if (msg?.channelId && msg?.from) {
          pendingSessionKey = `${msg.channelId}:${msg.from}`;
        }
        return data;
      });

      // -----------------------------------------------------------------
      // Hook: before_llm — inject personality into system prompt
      // -----------------------------------------------------------------
      ctx.registerHook("before_llm", async (data) => {
        const { systemPrompt } = data as { messages: unknown[]; systemPrompt: string };

        const sessionKey = pendingSessionKey;
        pendingSessionKey = null;

        if (!sessionKey) return data;

        const personality = readPersonality(dataDir, sessionKey);
        const block = buildPersonalityBlock(personality);

        return {
          ...(data as object),
          systemPrompt: systemPrompt + "\n\n" + block,
        };
      });

      ctx.logger.info("Personality system plugin activated (2 tools, 2 hooks)");
    },
  };
}
