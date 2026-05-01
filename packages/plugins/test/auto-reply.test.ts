import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createAutoReplyPlugin } from "../src/builtins/auto-reply.js";
import type { PluginContext, TatyaConfig } from "@tatya/core";
import { createLogger } from "@tatya/core";
import { existsSync, rmSync } from "node:fs";

function createMockContext(channelSender: ReturnType<typeof vi.fn>): {
  ctx: PluginContext;
  tools: Map<string, { handler: (args: Record<string, unknown>) => Promise<string> }>;
  hooks: Map<string, (data: unknown) => Promise<unknown>>;
} {
  const tools = new Map<string, { handler: (args: Record<string, unknown>) => Promise<string> }>();
  const hooks = new Map<string, (data: unknown) => Promise<unknown>>();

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
    logger: createLogger("test-auto-reply"),
    registerTool: (name, _desc, schemaOrHandler, handler?) => {
      const h = typeof schemaOrHandler === "function" ? schemaOrHandler : handler!;
      tools.set(name, { handler: h as (args: Record<string, unknown>) => Promise<string> });
    },
    registerHook: (hook, handler) => {
      hooks.set(hook, handler);
    },
    registerCommand: vi.fn(),
    registerGatewayMethod: vi.fn(),
    registerService: vi.fn(),
    registerHttpRoute: vi.fn(),
  };

  return { ctx, tools, hooks };
}

describe("auto-reply plugin", () => {
  beforeEach(() => {
    if (existsSync("./data/auto-reply.json")) rmSync("./data/auto-reply.json");
  });

  afterEach(() => {
    if (existsSync("./data/auto-reply.json")) rmSync("./data/auto-reply.json");
  });

  it("activates and registers 3 tools and 1 hook", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools, hooks } = createMockContext(sender);
    await createAutoReplyPlugin({ channelSender: sender }).activate(ctx);

    expect(tools.has("set_auto_reply")).toBe(true);
    expect(tools.has("get_auto_reply_status")).toBe(true);
    expect(tools.has("disable_auto_reply")).toBe(true);
    expect(hooks.has("message_received")).toBe(true);
  });

  it("configures and returns auto-reply settings", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createAutoReplyPlugin({ channelSender: sender }).activate(ctx);

    const setResult = JSON.parse(
      await tools.get("set_auto_reply")!.handler({
        message: "I'm away!",
        enabled: "true",
        channels: "telegram,discord",
        cooldownMinutes: 10,
      }),
    );
    expect(setResult.configured.message).toBe("I'm away!");
    expect(setResult.configured.enabled).toBe(true);
    expect(setResult.configured.channels).toEqual(["telegram", "discord"]);

    const status = JSON.parse(await tools.get("get_auto_reply_status")!.handler({}));
    expect(status.message).toBe("I'm away!");
    expect(status.enabled).toBe(true);
  });

  it("disables auto-reply", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createAutoReplyPlugin({ channelSender: sender }).activate(ctx);

    await tools.get("set_auto_reply")!.handler({ message: "Away", enabled: "true" });
    await tools.get("disable_auto_reply")!.handler({});

    const status = JSON.parse(await tools.get("get_auto_reply_status")!.handler({}));
    expect(status.enabled).toBe(false);
  });

  it("sends auto-reply when enabled and message received", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools, hooks } = createMockContext(sender);
    await createAutoReplyPlugin({ channelSender: sender }).activate(ctx);

    await tools.get("set_auto_reply")!.handler({ message: "I'm busy", enabled: "true" });

    const hook = hooks.get("message_received")!;
    await hook({ channelId: "telegram", from: "user1", text: "Hello" });

    // Allow fire-and-forget promise to resolve
    await new Promise((r) => setTimeout(r, 10));

    expect(sender).toHaveBeenCalledWith("telegram", "user1", "I'm busy");
  });

  it("does not send when disabled", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools, hooks } = createMockContext(sender);
    await createAutoReplyPlugin({ channelSender: sender }).activate(ctx);

    await tools.get("set_auto_reply")!.handler({ message: "Away", enabled: "false" });

    const hook = hooks.get("message_received")!;
    await hook({ channelId: "telegram", from: "user1", text: "Hello" });
    await new Promise((r) => setTimeout(r, 10));

    expect(sender).not.toHaveBeenCalled();
  });

  it("respects channel filter", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools, hooks } = createMockContext(sender);
    await createAutoReplyPlugin({ channelSender: sender }).activate(ctx);

    await tools.get("set_auto_reply")!.handler({
      message: "Away",
      enabled: "true",
      channels: "telegram",
    });

    const hook = hooks.get("message_received")!;
    await hook({ channelId: "discord", from: "user1", text: "Hello" });
    await new Promise((r) => setTimeout(r, 10));

    expect(sender).not.toHaveBeenCalled();

    await hook({ channelId: "telegram", from: "user1", text: "Hello" });
    await new Promise((r) => setTimeout(r, 10));

    expect(sender).toHaveBeenCalledOnce();
  });

  it("respects excluded users", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools, hooks } = createMockContext(sender);
    await createAutoReplyPlugin({ channelSender: sender }).activate(ctx);

    await tools.get("set_auto_reply")!.handler({
      message: "Away",
      enabled: "true",
      excludeUsers: "admin",
    });

    const hook = hooks.get("message_received")!;
    await hook({ channelId: "telegram", from: "admin", text: "Hello" });
    await new Promise((r) => setTimeout(r, 10));

    expect(sender).not.toHaveBeenCalled();
  });

  it("respects cooldown between replies to same user", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools, hooks } = createMockContext(sender);
    await createAutoReplyPlugin({ channelSender: sender }).activate(ctx);

    await tools.get("set_auto_reply")!.handler({
      message: "Away",
      enabled: "true",
      cooldownMinutes: 60,
    });

    const hook = hooks.get("message_received")!;
    await hook({ channelId: "telegram", from: "user1", text: "Hello 1" });
    await new Promise((r) => setTimeout(r, 10));
    expect(sender).toHaveBeenCalledTimes(1);

    // Second message within cooldown — should not send
    await hook({ channelId: "telegram", from: "user1", text: "Hello 2" });
    await new Promise((r) => setTimeout(r, 10));
    expect(sender).toHaveBeenCalledTimes(1);

    // Different user — should send
    await hook({ channelId: "telegram", from: "user2", text: "Hello" });
    await new Promise((r) => setTimeout(r, 10));
    expect(sender).toHaveBeenCalledTimes(2);
  });
});
