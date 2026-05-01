import type { PluginDefinition, PluginContext } from "@tatya/core";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

export interface AutoReplyOptions {
  channelSender: (channelId: string, to: string, message: string) => Promise<void>;
}

interface AutoReplyConfig {
  enabled: boolean;
  message: string;
  channels: string[];
  scheduleStart: string;
  scheduleEnd: string;
  timezone: string;
  cooldownMinutes: number;
  excludeUsers: string[];
  updatedAt: string;
}

const DATA_PATH = "./data/auto-reply.json";

function loadConfig(): AutoReplyConfig {
  if (!existsSync(DATA_PATH)) {
    return {
      enabled: false,
      message: "I'm currently unavailable. I'll get back to you soon.",
      channels: [],
      scheduleStart: "",
      scheduleEnd: "",
      timezone: "UTC",
      cooldownMinutes: 5,
      excludeUsers: [],
      updatedAt: new Date().toISOString(),
    };
  }
  try {
    return JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return {
      enabled: false,
      message: "I'm currently unavailable. I'll get back to you soon.",
      channels: [],
      scheduleStart: "",
      scheduleEnd: "",
      timezone: "UTC",
      cooldownMinutes: 5,
      excludeUsers: [],
      updatedAt: new Date().toISOString(),
    };
  }
}

function saveConfig(config: AutoReplyConfig): void {
  mkdirSync(dirname(DATA_PATH), { recursive: true });
  writeFileSync(DATA_PATH, JSON.stringify(config, null, 2));
}

function isWithinSchedule(config: AutoReplyConfig): boolean {
  if (!config.scheduleStart || !config.scheduleEnd) return true;

  const now = new Date();
  // Get current time in the configured timezone
  const timeStr = now.toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    timeZone: config.timezone || "UTC",
  });

  const start = config.scheduleStart;
  const end = config.scheduleEnd;

  // Handle overnight windows (e.g., 22:00→08:00)
  if (start > end) {
    return timeStr >= start || timeStr < end;
  }
  return timeStr >= start && timeStr < end;
}

export function createAutoReplyPlugin(options: AutoReplyOptions): PluginDefinition {
  const cooldownMap = new Map<string, number>();

  return {
    id: "tatya-auto-reply",
    name: "Smart Auto-Reply",

    async activate(ctx: PluginContext) {
      // set_auto_reply
      ctx.registerTool(
        "set_auto_reply",
        "Configure auto-reply settings including message, schedule, channels, and cooldown.",
        {
          type: "object",
          properties: {
            message: { type: "string", description: "Auto-reply message text" },
            enabled: { type: "string", description: "Enable auto-reply (true/false)" },
            channels: { type: "string", description: "Comma-separated channel IDs to auto-reply on (empty = all)" },
            scheduleStart: { type: "string", description: "Schedule start time (HH:MM, 24h format)" },
            scheduleEnd: { type: "string", description: "Schedule end time (HH:MM, 24h format)" },
            timezone: { type: "string", description: "Timezone (e.g. America/New_York). Default: UTC" },
            cooldownMinutes: { type: "number", description: "Minutes between auto-replies to same user. Default: 5" },
            excludeUsers: { type: "string", description: "Comma-separated user IDs to exclude from auto-reply" },
          },
          required: ["message"],
        },
        async (args) => {
          const config = loadConfig();
          config.message = String(args.message);
          if (args.enabled !== undefined) config.enabled = String(args.enabled) === "true";
          if (args.channels !== undefined) config.channels = String(args.channels).split(",").map((s) => s.trim()).filter(Boolean);
          if (args.scheduleStart !== undefined) config.scheduleStart = String(args.scheduleStart);
          if (args.scheduleEnd !== undefined) config.scheduleEnd = String(args.scheduleEnd);
          if (args.timezone !== undefined) config.timezone = String(args.timezone);
          if (args.cooldownMinutes !== undefined) config.cooldownMinutes = Number(args.cooldownMinutes);
          if (args.excludeUsers !== undefined) config.excludeUsers = String(args.excludeUsers).split(",").map((s) => s.trim()).filter(Boolean);
          config.updatedAt = new Date().toISOString();
          saveConfig(config);
          return JSON.stringify({ configured: config });
        },
      );

      // get_auto_reply_status
      ctx.registerTool(
        "get_auto_reply_status",
        "Show current auto-reply configuration and status.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          const config = loadConfig();
          const withinSchedule = isWithinSchedule(config);
          return JSON.stringify({ ...config, currentlyActive: config.enabled && withinSchedule });
        },
      );

      // disable_auto_reply
      ctx.registerTool(
        "disable_auto_reply",
        "Turn off auto-reply.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          const config = loadConfig();
          config.enabled = false;
          config.updatedAt = new Date().toISOString();
          saveConfig(config);
          return JSON.stringify({ disabled: true });
        },
      );

      // Hook: message_received
      ctx.registerHook("message_received", async (data) => {
        const msg = data as { channelId: string; from: string; text: string };
        const config = loadConfig();

        if (!config.enabled) return data;
        if (!isWithinSchedule(config)) return data;

        // Check channel filter
        if (config.channels.length > 0 && !config.channels.includes(msg.channelId)) return data;

        // Check excluded users
        if (config.excludeUsers.includes(msg.from)) return data;

        // Check cooldown
        const cooldownKey = `${msg.channelId}:${msg.from}`;
        const lastReply = cooldownMap.get(cooldownKey);
        const now = Date.now();
        if (lastReply && now - lastReply < config.cooldownMinutes * 60 * 1000) return data;

        // Send auto-reply (fire-and-forget)
        cooldownMap.set(cooldownKey, now);
        options.channelSender(msg.channelId, msg.from, config.message).catch((err) => {
          ctx.logger.error({ err }, "Failed to send auto-reply");
        });

        return data;
      });

      ctx.logger.info("Auto-reply plugin activated (3 tools, 1 hook)");
    },
  };
}
