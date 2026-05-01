import { describe, it, expect, vi, beforeEach } from "vitest";
import { analyticsPlugin } from "../src/builtins/analytics.js";
import type { PluginContext, TatyaConfig } from "@tatya/core";
import { createLogger } from "@tatya/core";

function createMockContext(): {
  ctx: PluginContext;
  hooks: Map<string, (data: unknown) => Promise<unknown>>;
  tools: Map<string, { handler: (args: Record<string, unknown>) => Promise<string> }>;
  gatewayMethods: Map<string, (params: Record<string, unknown>, clientId: string) => Promise<unknown>>;
} {
  const hooks = new Map<string, (data: unknown) => Promise<unknown>>();
  const tools = new Map<string, { handler: (args: Record<string, unknown>) => Promise<string> }>();
  const gatewayMethods = new Map<string, (params: Record<string, unknown>, clientId: string) => Promise<unknown>>();

  const mockConfig = {
    identity: { name: "Test", systemPrompt: "test" },
    llm: { defaultProvider: "mock", defaultModel: "mock-1", providers: {} },
    channels: {},
    gateway: { port: 3777, host: "127.0.0.1" },
    session: { storePath: "", transcriptDir: "" },
    memory: { enabled: false, dbPath: "", embeddingProvider: "" },
    cron: { enabled: false, storePath: "" },
  } as TatyaConfig;

  const ctx: PluginContext = {
    config: mockConfig,
    logger: createLogger("test"),
    registerTool: (name, _desc, _schema, handler?) => {
      const h = typeof _schema === "function" ? _schema : handler!;
      tools.set(name, { handler: h as (args: Record<string, unknown>) => Promise<string> });
    },
    registerHook: (hook, handler) => {
      hooks.set(hook, handler);
    },
    registerCommand: vi.fn(),
    registerGatewayMethod: (method, handler) => {
      gatewayMethods.set(method, handler);
    },
    registerService: vi.fn(),
    registerHttpRoute: vi.fn(),
  };

  return { ctx, hooks, tools, gatewayMethods };
}

describe("analytics plugin", () => {
  it("activates and registers hooks and tools", async () => {
    const { ctx, hooks, tools, gatewayMethods } = createMockContext();
    await analyticsPlugin.activate(ctx);

    expect(hooks.has("message_received")).toBe(true);
    expect(hooks.has("after_llm")).toBe(true);
    expect(tools.has("get_analytics")).toBe(true);
    expect(gatewayMethods.has("analytics/summary")).toBe(true);
  });

  it("tracks message counts per channel", async () => {
    const { ctx, hooks, gatewayMethods } = createMockContext();
    await analyticsPlugin.activate(ctx);

    const messageHook = hooks.get("message_received")!;
    await messageHook({ msg: { channelId: "telegram", from: "user1" } });
    await messageHook({ msg: { channelId: "telegram", from: "user2" } });
    await messageHook({ msg: { channelId: "discord", from: "user3" } });

    const summaryHandler = gatewayMethods.get("analytics/summary")!;
    const summary = await summaryHandler({}, "client1") as {
      channels: Record<string, { messageCount: number }>;
      totalSessions: number;
    };

    expect(summary.channels.telegram.messageCount).toBe(2);
    expect(summary.channels.discord.messageCount).toBe(1);
    expect(summary.totalSessions).toBe(3);
  });

  it("provides analytics via tool", async () => {
    const { ctx, hooks, tools } = createMockContext();
    await analyticsPlugin.activate(ctx);

    const messageHook = hooks.get("message_received")!;
    await messageHook({ msg: { channelId: "slack", from: "user1" } });

    const tool = tools.get("get_analytics")!;
    const result = JSON.parse(await tool.handler({}));

    expect(result.channels.slack.messageCount).toBe(1);
    expect(result.totalSessions).toBe(1);
    expect(result.uptimeMs).toBeGreaterThanOrEqual(0);
  });
});
