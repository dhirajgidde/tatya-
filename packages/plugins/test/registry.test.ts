import { describe, it, expect, vi, beforeEach } from "vitest";
import type { TatyaConfig, PluginDefinition } from "@tatya/core";
import { PluginRegistry } from "../src/registry.js";

function createMockConfig(): TatyaConfig {
  return {
    identity: { name: "Test", systemPrompt: "test" },
    llm: { defaultProvider: "mock", defaultModel: "mock-1", providers: {} },
    channels: {},
    gateway: { port: 3777, host: "127.0.0.1" },
    session: { storePath: "", transcriptDir: "" },
    memory: { enabled: false, dbPath: "", embeddingProvider: "" },
    cron: { enabled: false, storePath: "" },
  };
}

describe("PluginRegistry", () => {
  let registry: PluginRegistry;

  beforeEach(() => {
    registry = new PluginRegistry(createMockConfig());
  });

  it("loads and lists plugins", async () => {
    const plugin: PluginDefinition = {
      id: "test-plugin",
      name: "Test Plugin",
      activate: async () => {},
    };
    await registry.load(plugin);
    expect(registry.listPlugins()).toHaveLength(1);
  });

  it("registers tools with schema", async () => {
    const handler = vi.fn().mockResolvedValue("result");
    const plugin: PluginDefinition = {
      id: "tool-plugin",
      name: "Tool Plugin",
      activate: async (ctx) => {
        ctx.registerTool("test_tool", "A test tool", {
          type: "object",
          properties: { input: { type: "string" } },
        }, handler);
      },
    };
    await registry.load(plugin);
    const tool = registry.getTool("test_tool");
    expect(tool).toBeDefined();
    expect(tool!.schema).toBeDefined();
    expect(tool!.schema!.properties!.input.type).toBe("string");
  });

  it("registers tools without schema (backward compat)", async () => {
    const handler = vi.fn().mockResolvedValue("result");
    const plugin: PluginDefinition = {
      id: "compat-plugin",
      name: "Compat Plugin",
      activate: async (ctx) => {
        ctx.registerTool("compat_tool", "A compat tool", handler);
      },
    };
    await registry.load(plugin);
    const tool = registry.getTool("compat_tool");
    expect(tool).toBeDefined();
    expect(tool!.schema).toBeUndefined();
  });

  it("registers and runs hooks", async () => {
    const hookHandler = vi.fn().mockImplementation(async (data) => ({ ...data as object, modified: true }));
    const plugin: PluginDefinition = {
      id: "hook-plugin",
      name: "Hook Plugin",
      activate: async (ctx) => {
        ctx.registerHook("message_received", hookHandler);
      },
    };
    await registry.load(plugin);
    const result = await registry.run("message_received", { text: "hello" });
    expect(hookHandler).toHaveBeenCalledOnce();
    expect(result).toEqual({ text: "hello", modified: true });
  });

  it("registers commands", async () => {
    const plugin: PluginDefinition = {
      id: "cmd-plugin",
      name: "Cmd Plugin",
      activate: async (ctx) => {
        ctx.registerCommand("test", "Test command", async () => "done");
      },
    };
    await registry.load(plugin);
    expect(registry.getCommand("test")).toBeDefined();
    expect(registry.listCommands()).toHaveLength(1);
  });

  it("registers and manages services", async () => {
    const startFn = vi.fn();
    const stopFn = vi.fn();
    const plugin: PluginDefinition = {
      id: "svc-plugin",
      name: "Svc Plugin",
      activate: async (ctx) => {
        ctx.registerService("test-svc", startFn, stopFn);
      },
    };
    await registry.load(plugin);

    await registry.startServices();
    expect(startFn).toHaveBeenCalledOnce();

    await registry.stopServices();
    expect(stopFn).toHaveBeenCalledOnce();
  });

  it("registers HTTP routes", async () => {
    const plugin: PluginDefinition = {
      id: "http-plugin",
      name: "HTTP Plugin",
      activate: async (ctx) => {
        ctx.registerHttpRoute("GET", "/api/custom", async () => {});
      },
    };
    await registry.load(plugin);
    expect(registry.listHttpRoutes()).toHaveLength(1);
    expect(registry.listHttpRoutes()[0].method).toBe("GET");
  });

  it("registers gateway methods", async () => {
    const plugin: PluginDefinition = {
      id: "gw-plugin",
      name: "GW Plugin",
      activate: async (ctx) => {
        ctx.registerGatewayMethod("custom_rpc", async () => ({ ok: true }));
      },
    };
    await registry.load(plugin);
    expect(registry.listGatewayMethods()).toHaveLength(1);
  });

  it("unloads plugins", async () => {
    const deactivate = vi.fn();
    const plugin: PluginDefinition = {
      id: "unload-plugin",
      name: "Unload Plugin",
      activate: async () => {},
      deactivate,
    };
    await registry.load(plugin);
    await registry.unload("unload-plugin");
    expect(deactivate).toHaveBeenCalledOnce();
    expect(registry.listPlugins()).toHaveLength(0);
  });
});
