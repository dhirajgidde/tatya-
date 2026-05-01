import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createMessageBridgePlugin } from "../src/builtins/message-bridge.js";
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
    logger: createLogger("test-message-bridge"),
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

describe("message-bridge plugin", () => {
  beforeEach(() => {
    if (existsSync("./data/bridge-rules.json")) rmSync("./data/bridge-rules.json");
  });

  afterEach(() => {
    if (existsSync("./data/bridge-rules.json")) rmSync("./data/bridge-rules.json");
  });

  it("activates and registers 4 tools and 1 hook", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools, hooks } = createMockContext(sender);
    await createMessageBridgePlugin({ channelSender: sender }).activate(ctx);

    expect(tools.has("create_bridge_rule")).toBe(true);
    expect(tools.has("list_bridge_rules")).toBe(true);
    expect(tools.has("remove_bridge_rule")).toBe(true);
    expect(tools.has("toggle_bridge_rule")).toBe(true);
    expect(hooks.has("message_received")).toBe(true);
  });

  it("creates and lists bridge rules", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createMessageBridgePlugin({ channelSender: sender }).activate(ctx);

    const createResult = JSON.parse(
      await tools.get("create_bridge_rule")!.handler({
        name: "test-rule",
        sourceChannel: "telegram",
        pattern: "*",
        targetChannel: "discord",
        targetUser: "admin",
      }),
    );
    expect(createResult.created.name).toBe("test-rule");
    expect(createResult.created.enabled).toBe(true);

    const listResult = JSON.parse(await tools.get("list_bridge_rules")!.handler({}));
    expect(listResult.count).toBe(1);
    expect(listResult.rules[0].name).toBe("test-rule");
  });

  it("removes a bridge rule", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createMessageBridgePlugin({ channelSender: sender }).activate(ctx);

    const created = JSON.parse(
      await tools.get("create_bridge_rule")!.handler({
        name: "to-remove",
        sourceChannel: "telegram",
        pattern: "*",
        targetChannel: "discord",
        targetUser: "admin",
      }),
    );

    const removeResult = JSON.parse(
      await tools.get("remove_bridge_rule")!.handler({ id: created.created.id }),
    );
    expect(removeResult.deleted.name).toBe("to-remove");

    const listResult = JSON.parse(await tools.get("list_bridge_rules")!.handler({}));
    expect(listResult.count).toBe(0);
  });

  it("returns error when removing non-existent rule", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createMessageBridgePlugin({ channelSender: sender }).activate(ctx);

    const result = JSON.parse(
      await tools.get("remove_bridge_rule")!.handler({ id: "nonexistent" }),
    );
    expect(result.error).toContain("not found");
  });

  it("toggles a bridge rule", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createMessageBridgePlugin({ channelSender: sender }).activate(ctx);

    const created = JSON.parse(
      await tools.get("create_bridge_rule")!.handler({
        name: "toggle-test",
        sourceChannel: "telegram",
        pattern: "*",
        targetChannel: "discord",
        targetUser: "admin",
      }),
    );

    const toggleResult = JSON.parse(
      await tools.get("toggle_bridge_rule")!.handler({ id: created.created.id, enabled: "false" }),
    );
    expect(toggleResult.toggled.enabled).toBe(false);
  });

  it("forwards messages matching wildcard pattern", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools, hooks } = createMockContext(sender);
    await createMessageBridgePlugin({ channelSender: sender }).activate(ctx);

    await tools.get("create_bridge_rule")!.handler({
      name: "forward-all",
      sourceChannel: "telegram",
      pattern: "*",
      targetChannel: "discord",
      targetUser: "admin",
    });

    const hook = hooks.get("message_received")!;
    await hook({ channelId: "telegram", from: "user1", text: "Hello world" });
    await new Promise((r) => setTimeout(r, 10));

    expect(sender).toHaveBeenCalledTimes(1);
    expect(sender.mock.calls[0][0]).toBe("discord");
    expect(sender.mock.calls[0][1]).toBe("admin");
    expect(sender.mock.calls[0][2]).toContain("user1");
    expect(sender.mock.calls[0][2]).toContain("Hello world");
  });

  it("forwards messages matching regex pattern", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools, hooks } = createMockContext(sender);
    await createMessageBridgePlugin({ channelSender: sender }).activate(ctx);

    await tools.get("create_bridge_rule")!.handler({
      name: "urgent-only",
      sourceChannel: "telegram",
      pattern: "urgent|critical",
      targetChannel: "slack",
      targetUser: "ops-team",
    });

    const hook = hooks.get("message_received")!;

    // Non-matching message
    await hook({ channelId: "telegram", from: "user1", text: "Normal message" });
    await new Promise((r) => setTimeout(r, 10));
    expect(sender).not.toHaveBeenCalled();

    // Matching message
    await hook({ channelId: "telegram", from: "user1", text: "URGENT: Server down" });
    await new Promise((r) => setTimeout(r, 10));
    expect(sender).toHaveBeenCalledTimes(1);
  });

  it("applies template substitution", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools, hooks } = createMockContext(sender);
    await createMessageBridgePlugin({ channelSender: sender }).activate(ctx);

    await tools.get("create_bridge_rule")!.handler({
      name: "custom-template",
      sourceChannel: "telegram",
      pattern: "*",
      targetChannel: "discord",
      targetUser: "admin",
      template: "From {from} on {channel}: {message}",
    });

    const hook = hooks.get("message_received")!;
    await hook({ channelId: "telegram", from: "alice", text: "Test message" });
    await new Promise((r) => setTimeout(r, 10));

    expect(sender.mock.calls[0][2]).toBe("From alice on telegram: Test message");
  });

  it("skips disabled rules", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools, hooks } = createMockContext(sender);
    await createMessageBridgePlugin({ channelSender: sender }).activate(ctx);

    await tools.get("create_bridge_rule")!.handler({
      name: "disabled-rule",
      sourceChannel: "telegram",
      pattern: "*",
      targetChannel: "discord",
      targetUser: "admin",
      enabled: "false",
    });

    const hook = hooks.get("message_received")!;
    await hook({ channelId: "telegram", from: "user1", text: "Hello" });
    await new Promise((r) => setTimeout(r, 10));

    expect(sender).not.toHaveBeenCalled();
  });

  it("filters by source user when specified", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools, hooks } = createMockContext(sender);
    await createMessageBridgePlugin({ channelSender: sender }).activate(ctx);

    await tools.get("create_bridge_rule")!.handler({
      name: "boss-only",
      sourceChannel: "telegram",
      pattern: "*",
      targetChannel: "discord",
      targetUser: "admin",
      sourceUser: "boss",
    });

    const hook = hooks.get("message_received")!;

    await hook({ channelId: "telegram", from: "random", text: "Hello" });
    await new Promise((r) => setTimeout(r, 10));
    expect(sender).not.toHaveBeenCalled();

    await hook({ channelId: "telegram", from: "boss", text: "Hello" });
    await new Promise((r) => setTimeout(r, 10));
    expect(sender).toHaveBeenCalledTimes(1);
  });
});
