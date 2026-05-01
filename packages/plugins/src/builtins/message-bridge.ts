import type { PluginDefinition, PluginContext } from "@tatya/core";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

export interface MessageBridgeOptions {
  channelSender: (channelId: string, to: string, message: string) => Promise<void>;
}

interface BridgeRule {
  id: string;
  name: string;
  sourceChannel: string;
  pattern: string;
  targetChannel: string;
  targetUser: string;
  template: string;
  sourceUser: string;
  enabled: boolean;
  createdAt: string;
  matchCount: number;
}

interface BridgeData {
  rules: BridgeRule[];
}

const DATA_PATH = "./data/bridge-rules.json";

function loadData(): BridgeData {
  if (!existsSync(DATA_PATH)) return { rules: [] };
  try {
    return JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return { rules: [] };
  }
}

function saveData(data: BridgeData): void {
  mkdirSync(dirname(DATA_PATH), { recursive: true });
  writeFileSync(DATA_PATH, JSON.stringify(data, null, 2));
}

function matchesPattern(text: string, pattern: string): boolean {
  if (pattern === "*") return true;
  try {
    return new RegExp(pattern, "i").test(text);
  } catch {
    return text.toLowerCase().includes(pattern.toLowerCase());
  }
}

function applyTemplate(template: string, vars: Record<string, string>): string {
  let result = template;
  for (const [key, value] of Object.entries(vars)) {
    result = result.replace(new RegExp(`\\{${key}\\}`, "g"), value);
  }
  return result;
}

export function createMessageBridgePlugin(options: MessageBridgeOptions): PluginDefinition {
  return {
    id: "tatya-message-bridge",
    name: "Cross-Channel Message Bridge",

    async activate(ctx: PluginContext) {
      // create_bridge_rule
      ctx.registerTool(
        "create_bridge_rule",
        "Create a rule to forward messages from one channel to another based on pattern matching.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Rule name" },
            sourceChannel: { type: "string", description: "Source channel ID to listen on" },
            pattern: { type: "string", description: "Regex pattern to match (* = all messages)" },
            targetChannel: { type: "string", description: "Target channel ID to forward to" },
            targetUser: { type: "string", description: "Target user/recipient on the target channel" },
            template: { type: "string", description: "Message template with {from}, {channel}, {message}, {time} placeholders" },
            sourceUser: { type: "string", description: "Only match messages from this user (optional)" },
            enabled: { type: "string", description: "Enable rule (true/false). Default: true" },
          },
          required: ["name", "sourceChannel", "pattern", "targetChannel", "targetUser"],
        },
        async (args) => {
          const data = loadData();
          const rule: BridgeRule = {
            id: `br-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            name: String(args.name),
            sourceChannel: String(args.sourceChannel),
            pattern: String(args.pattern),
            targetChannel: String(args.targetChannel),
            targetUser: String(args.targetUser),
            template: args.template ? String(args.template) : "[{channel}] {from}: {message}",
            sourceUser: args.sourceUser ? String(args.sourceUser) : "",
            enabled: args.enabled !== undefined ? String(args.enabled) !== "false" : true,
            createdAt: new Date().toISOString(),
            matchCount: 0,
          };
          data.rules.push(rule);
          saveData(data);
          return JSON.stringify({ created: rule });
        },
      );

      // list_bridge_rules
      ctx.registerTool(
        "list_bridge_rules",
        "List all message bridge forwarding rules.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          const data = loadData();
          return JSON.stringify({ count: data.rules.length, rules: data.rules });
        },
      );

      // remove_bridge_rule
      ctx.registerTool(
        "remove_bridge_rule",
        "Delete a message bridge rule by ID.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Rule ID to delete" },
          },
          required: ["id"],
        },
        async (args) => {
          const data = loadData();
          const id = String(args.id);
          const idx = data.rules.findIndex((r) => r.id === id);
          if (idx === -1) return JSON.stringify({ error: `Rule not found: ${id}` });
          const removed = data.rules.splice(idx, 1)[0];
          saveData(data);
          return JSON.stringify({ deleted: removed });
        },
      );

      // toggle_bridge_rule
      ctx.registerTool(
        "toggle_bridge_rule",
        "Enable or disable a message bridge rule.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Rule ID" },
            enabled: { type: "string", description: "Enable (true) or disable (false)" },
          },
          required: ["id", "enabled"],
        },
        async (args) => {
          const data = loadData();
          const id = String(args.id);
          const rule = data.rules.find((r) => r.id === id);
          if (!rule) return JSON.stringify({ error: `Rule not found: ${id}` });
          rule.enabled = String(args.enabled) === "true";
          saveData(data);
          return JSON.stringify({ toggled: rule });
        },
      );

      // Hook: message_received
      ctx.registerHook("message_received", async (data) => {
        const msg = data as { channelId: string; from: string; text: string };
        const bridgeData = loadData();

        for (const rule of bridgeData.rules) {
          if (!rule.enabled) continue;
          if (rule.sourceChannel !== msg.channelId) continue;
          if (rule.sourceUser && rule.sourceUser !== msg.from) continue;
          if (!matchesPattern(msg.text, rule.pattern)) continue;

          // Match found — forward
          const vars = {
            from: msg.from,
            channel: msg.channelId,
            message: msg.text,
            time: new Date().toLocaleTimeString(),
          };
          const text = applyTemplate(rule.template, vars);

          // Update match count
          rule.matchCount += 1;
          saveData(bridgeData);

          // Fire-and-forget
          options.channelSender(rule.targetChannel, rule.targetUser, text).catch((err) => {
            ctx.logger.error({ err, ruleId: rule.id }, "Failed to forward bridged message");
          });
        }

        return data;
      });

      ctx.logger.info("Message bridge plugin activated (4 tools, 1 hook)");
    },
  };
}
