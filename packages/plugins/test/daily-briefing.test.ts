import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createDailyBriefingPlugin } from "../src/builtins/daily-briefing.js";
import type { PluginContext, TatyaConfig } from "@tatya/core";
import { createLogger } from "@tatya/core";
import { existsSync, rmSync } from "node:fs";

function createMockContext(channelSender: ReturnType<typeof vi.fn>): {
  ctx: PluginContext;
  tools: Map<string, { handler: (args: Record<string, unknown>) => Promise<string> }>;
  services: Map<string, { start: () => Promise<void>; stop: () => Promise<void> }>;
} {
  const tools = new Map<string, { handler: (args: Record<string, unknown>) => Promise<string> }>();
  const services = new Map<string, { start: () => Promise<void>; stop: () => Promise<void> }>();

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
    logger: createLogger("test-daily-briefing"),
    registerTool: (name, _desc, schemaOrHandler, handler?) => {
      const h = typeof schemaOrHandler === "function" ? schemaOrHandler : handler!;
      tools.set(name, { handler: h as (args: Record<string, unknown>) => Promise<string> });
    },
    registerHook: vi.fn(),
    registerCommand: vi.fn(),
    registerGatewayMethod: vi.fn(),
    registerService: (name, start, stop) => {
      services.set(name, { start, stop });
    },
    registerHttpRoute: vi.fn(),
  };

  return { ctx, tools, services };
}

describe("daily-briefing plugin", () => {
  beforeEach(() => {
    if (existsSync("./data/briefings.json")) rmSync("./data/briefings.json");
  });

  afterEach(() => {
    if (existsSync("./data/briefings.json")) rmSync("./data/briefings.json");
  });

  it("activates and registers 4 tools and 1 service", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools, services } = createMockContext(sender);
    await createDailyBriefingPlugin({ channelSender: sender }).activate(ctx);

    expect(tools.has("setup_briefing")).toBe(true);
    expect(tools.has("get_briefing_now")).toBe(true);
    expect(tools.has("list_briefings")).toBe(true);
    expect(tools.has("remove_briefing")).toBe(true);
    expect(services.has("daily-briefing-checker")).toBe(true);
  });

  it("configures and lists a briefing", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createDailyBriefingPlugin({ channelSender: sender }).activate(ctx);

    const setupResult = JSON.parse(
      await tools.get("setup_briefing")!.handler({
        time: "08:00",
        channelId: "telegram",
        to: "user1",
        topics: "date,quote",
        weatherCity: "London",
        timezone: "Europe/London",
      }),
    );
    expect(setupResult.configured.time).toBe("08:00");
    expect(setupResult.configured.channelId).toBe("telegram");
    expect(setupResult.configured.topics).toEqual(["date", "quote"]);

    const listResult = JSON.parse(await tools.get("list_briefings")!.handler({}));
    expect(listResult.count).toBe(1);
    expect(listResult.briefings[0].to).toBe("user1");
  });

  it("updates existing briefing for same recipient", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createDailyBriefingPlugin({ channelSender: sender }).activate(ctx);

    await tools.get("setup_briefing")!.handler({
      time: "08:00",
      channelId: "telegram",
      to: "user1",
    });

    await tools.get("setup_briefing")!.handler({
      time: "09:00",
      channelId: "discord",
      to: "user1",
    });

    const listResult = JSON.parse(await tools.get("list_briefings")!.handler({}));
    expect(listResult.count).toBe(1);
    expect(listResult.briefings[0].time).toBe("09:00");
    expect(listResult.briefings[0].channelId).toBe("discord");
  });

  it("removes a briefing", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createDailyBriefingPlugin({ channelSender: sender }).activate(ctx);

    await tools.get("setup_briefing")!.handler({
      time: "08:00",
      channelId: "telegram",
      to: "user1",
    });

    const removeResult = JSON.parse(
      await tools.get("remove_briefing")!.handler({ to: "user1" }),
    );
    expect(removeResult.removed.to).toBe("user1");

    const listResult = JSON.parse(await tools.get("list_briefings")!.handler({}));
    expect(listResult.count).toBe(0);
  });

  it("returns error when removing non-existent briefing", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createDailyBriefingPlugin({ channelSender: sender }).activate(ctx);

    const result = JSON.parse(
      await tools.get("remove_briefing")!.handler({ to: "nobody" }),
    );
    expect(result.error).toContain("No briefing found");
  });

  it("generates immediate briefing with date and quote topics", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createDailyBriefingPlugin({ channelSender: sender }).activate(ctx);

    // Mock fetch globally to avoid real HTTP requests
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("no network"));

    try {
      await tools.get("setup_briefing")!.handler({
        time: "08:00",
        channelId: "telegram",
        to: "user1",
        topics: "date,quote",
      });

      const result = JSON.parse(
        await tools.get("get_briefing_now")!.handler({ to: "user1" }),
      );

      expect(result.sent).toBe(true);
      expect(result.briefing).toContain("Good morning");
      // Should contain a date
      expect(result.briefing).toMatch(/\d{4}/);
      // Should contain a quote (all quotes contain " — ")
      expect(result.briefing).toContain(" — ");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("generates briefing with weather (mocked)", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createDailyBriefingPlugin({ channelSender: sender }).activate(ctx);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        current_condition: [{
          weatherDesc: [{ value: "Sunny" }],
          temp_C: "22",
          temp_F: "72",
          humidity: "45",
          FeelsLikeC: "21",
        }],
      }),
    }) as unknown as typeof fetch;

    try {
      await tools.get("setup_briefing")!.handler({
        time: "08:00",
        channelId: "telegram",
        to: "user1",
        topics: "weather",
        weatherCity: "London",
      });

      const result = JSON.parse(
        await tools.get("get_briefing_now")!.handler({ to: "user1" }),
      );

      expect(result.briefing).toContain("London");
      expect(result.briefing).toContain("Sunny");
      expect(result.briefing).toContain("22°C");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("generates default briefing when no config exists", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createDailyBriefingPlugin({ channelSender: sender }).activate(ctx);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("no network"));

    try {
      const result = JSON.parse(
        await tools.get("get_briefing_now")!.handler({}),
      );

      // No channel configured, so just returns briefing text
      expect(result.briefing).toContain("Good morning");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("service starts and stops cleanly", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, services } = createMockContext(sender);
    await createDailyBriefingPlugin({ channelSender: sender }).activate(ctx);

    const service = services.get("daily-briefing-checker")!;
    await service.start();
    await service.stop();
    // Should not throw
  });
});
