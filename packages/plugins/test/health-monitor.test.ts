import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createHealthMonitorPlugin } from "../src/builtins/health-monitor.js";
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
    logger: createLogger("test-health-monitor"),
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

describe("health-monitor plugin", () => {
  beforeEach(() => {
    if (existsSync("./data/health-checks.json")) rmSync("./data/health-checks.json");
  });

  afterEach(() => {
    if (existsSync("./data/health-checks.json")) rmSync("./data/health-checks.json");
  });

  it("activates and registers 4 tools and 1 service", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools, services } = createMockContext(sender);
    await createHealthMonitorPlugin({ channelSender: sender }).activate(ctx);

    expect(tools.has("add_health_check")).toBe(true);
    expect(tools.has("list_health_checks")).toBe(true);
    expect(tools.has("remove_health_check")).toBe(true);
    expect(tools.has("check_health_now")).toBe(true);
    expect(services.has("health-monitor-checker")).toBe(true);
  });

  it("adds and lists a health check", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createHealthMonitorPlugin({ channelSender: sender }).activate(ctx);

    const addResult = JSON.parse(
      await tools.get("add_health_check")!.handler({
        name: "My API",
        url: "https://example.com/health",
        interval: 60,
        alertChannelId: "telegram",
        alertTo: "admin",
      }),
    );
    expect(addResult.added.name).toBe("My API");
    expect(addResult.added.currentStatus).toBe("unknown");
    expect(addResult.added.method).toBe("GET");
    expect(addResult.added.expectedStatus).toBe(200);
    expect(addResult.added.timeout).toBe(10000);

    const listResult = JSON.parse(await tools.get("list_health_checks")!.handler({}));
    expect(listResult.count).toBe(1);
    expect(listResult.checks[0].name).toBe("My API");
  });

  it("removes a health check", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createHealthMonitorPlugin({ channelSender: sender }).activate(ctx);

    const added = JSON.parse(
      await tools.get("add_health_check")!.handler({
        name: "To Remove",
        url: "https://example.com",
      }),
    );

    const removeResult = JSON.parse(
      await tools.get("remove_health_check")!.handler({ id: added.added.id }),
    );
    expect(removeResult.deleted.name).toBe("To Remove");

    const listResult = JSON.parse(await tools.get("list_health_checks")!.handler({}));
    expect(listResult.count).toBe(0);
  });

  it("returns error when removing non-existent check", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createHealthMonitorPlugin({ channelSender: sender }).activate(ctx);

    const result = JSON.parse(
      await tools.get("remove_health_check")!.handler({ id: "nonexistent" }),
    );
    expect(result.error).toContain("not found");
  });

  it("checks a healthy endpoint and marks it up", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createHealthMonitorPlugin({ channelSender: sender }).activate(ctx);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 200,
    }) as unknown as typeof fetch;

    try {
      const added = JSON.parse(
        await tools.get("add_health_check")!.handler({
          name: "Healthy API",
          url: "https://example.com/health",
        }),
      );

      const checkResult = JSON.parse(
        await tools.get("check_health_now")!.handler({ id: added.added.id }),
      );

      expect(checkResult.results).toHaveLength(1);
      expect(checkResult.results[0].ok).toBe(true);
      expect(checkResult.results[0].statusCode).toBe(200);

      // Verify status was updated
      const listResult = JSON.parse(await tools.get("list_health_checks")!.handler({}));
      expect(listResult.checks[0].currentStatus).toBe("up");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("checks an unhealthy endpoint and marks it down", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createHealthMonitorPlugin({ channelSender: sender }).activate(ctx);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 500,
    }) as unknown as typeof fetch;

    try {
      const added = JSON.parse(
        await tools.get("add_health_check")!.handler({
          name: "Broken API",
          url: "https://example.com/broken",
        }),
      );

      const checkResult = JSON.parse(
        await tools.get("check_health_now")!.handler({ id: added.added.id }),
      );

      expect(checkResult.results[0].ok).toBe(false);
      expect(checkResult.results[0].statusCode).toBe(500);

      const listResult = JSON.parse(await tools.get("list_health_checks")!.handler({}));
      expect(listResult.checks[0].currentStatus).toBe("down");
      expect(listResult.checks[0].consecutiveFailures).toBe(1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("sends DOWN alert on up→down transition", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createHealthMonitorPlugin({ channelSender: sender }).activate(ctx);

    const originalFetch = globalThis.fetch;

    try {
      // First check: healthy (sets status to "up")
      globalThis.fetch = vi.fn().mockResolvedValue({ status: 200 }) as unknown as typeof fetch;
      const added = JSON.parse(
        await tools.get("add_health_check")!.handler({
          name: "Flaky API",
          url: "https://example.com/flaky",
          alertChannelId: "telegram",
          alertTo: "admin",
        }),
      );
      await tools.get("check_health_now")!.handler({ id: added.added.id });

      // Second check: unhealthy (up→down transition)
      globalThis.fetch = vi.fn().mockResolvedValue({ status: 500 }) as unknown as typeof fetch;
      await tools.get("check_health_now")!.handler({ id: added.added.id });

      await new Promise((r) => setTimeout(r, 10));

      expect(sender).toHaveBeenCalledTimes(1);
      expect(sender.mock.calls[0][0]).toBe("telegram");
      expect(sender.mock.calls[0][1]).toBe("admin");
      expect(sender.mock.calls[0][2]).toContain("DOWN");
      expect(sender.mock.calls[0][2]).toContain("Flaky API");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("sends RECOVERY alert on down→up transition", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createHealthMonitorPlugin({ channelSender: sender }).activate(ctx);

    const originalFetch = globalThis.fetch;

    try {
      // First check: healthy (unknown→up, no alert)
      globalThis.fetch = vi.fn().mockResolvedValue({ status: 200 }) as unknown as typeof fetch;
      const added = JSON.parse(
        await tools.get("add_health_check")!.handler({
          name: "Recovering API",
          url: "https://example.com/recover",
          alertChannelId: "telegram",
          alertTo: "admin",
        }),
      );
      await tools.get("check_health_now")!.handler({ id: added.added.id });

      // Second check: down (up→down, DOWN alert)
      globalThis.fetch = vi.fn().mockResolvedValue({ status: 500 }) as unknown as typeof fetch;
      await tools.get("check_health_now")!.handler({ id: added.added.id });
      await new Promise((r) => setTimeout(r, 10));
      expect(sender).toHaveBeenCalledTimes(1);

      // Third check: back up (down→up, RECOVERY alert)
      globalThis.fetch = vi.fn().mockResolvedValue({ status: 200 }) as unknown as typeof fetch;
      await tools.get("check_health_now")!.handler({ id: added.added.id });
      await new Promise((r) => setTimeout(r, 10));

      expect(sender).toHaveBeenCalledTimes(2);
      expect(sender.mock.calls[1][2]).toContain("RECOVERY");
      expect(sender.mock.calls[1][2]).toContain("Recovering API");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("checks all endpoints when no id specified", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createHealthMonitorPlugin({ channelSender: sender }).activate(ctx);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ status: 200 }) as unknown as typeof fetch;

    try {
      await tools.get("add_health_check")!.handler({ name: "API 1", url: "https://example.com/1" });
      await tools.get("add_health_check")!.handler({ name: "API 2", url: "https://example.com/2" });

      const result = JSON.parse(await tools.get("check_health_now")!.handler({}));
      expect(result.results).toHaveLength(2);
      expect(result.results[0].ok).toBe(true);
      expect(result.results[1].ok).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("handles fetch errors gracefully", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, tools } = createMockContext(sender);
    await createHealthMonitorPlugin({ channelSender: sender }).activate(ctx);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("Network error")) as unknown as typeof fetch;

    try {
      const added = JSON.parse(
        await tools.get("add_health_check")!.handler({
          name: "Unreachable",
          url: "https://unreachable.example.com",
        }),
      );

      const result = JSON.parse(
        await tools.get("check_health_now")!.handler({ id: added.added.id }),
      );

      expect(result.results[0].ok).toBe(false);
      expect(result.results[0].statusCode).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("service starts and stops cleanly", async () => {
    const sender = vi.fn().mockResolvedValue(undefined);
    const { ctx, services } = createMockContext(sender);
    await createHealthMonitorPlugin({ channelSender: sender }).activate(ctx);

    const service = services.get("health-monitor-checker")!;
    await service.start();
    await service.stop();
    // Should not throw
  });
});
