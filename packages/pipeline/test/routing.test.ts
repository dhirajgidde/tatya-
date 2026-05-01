import { describe, it, expect } from "vitest";
import type { InboundMessage, TatyaConfig } from "@tatya/core";
import { resolveAgent } from "../src/routing.js";

function createMsg(channelId: string, from: string): InboundMessage {
  return { id: "1", channelId, from, text: "hi", timestamp: Date.now() };
}

function createConfig(overrides?: Partial<TatyaConfig>): TatyaConfig {
  return {
    identity: { name: "Test", systemPrompt: "test" },
    llm: { defaultProvider: "mock", defaultModel: "mock-1", providers: {} },
    channels: {},
    gateway: { port: 3777, host: "127.0.0.1" },
    session: { storePath: "", transcriptDir: "" },
    memory: { enabled: false, dbPath: "", embeddingProvider: "" },
    cron: { enabled: false, storePath: "" },
    ...overrides,
  };
}

describe("resolveAgent", () => {
  it("returns null when no agents configured", () => {
    const config = createConfig();
    expect(resolveAgent(createMsg("telegram", "user1"), config)).toBeNull();
  });

  it("matches peer-specific routing", () => {
    const config = createConfig({
      agents: {
        default: { identity: { name: "Default", systemPrompt: "default" }, model: "m1" },
        coder: { identity: { name: "Coder", systemPrompt: "code" }, model: "m2" },
      },
      routing: {
        telegram: { default: "default", peers: { "123": "coder" } },
      },
    });
    const result = resolveAgent(createMsg("telegram", "123"), config);
    expect(result?.agentId).toBe("coder");
    expect(result?.agent.identity.name).toBe("Coder");
  });

  it("falls back to channel default", () => {
    const config = createConfig({
      agents: {
        default: { identity: { name: "Default", systemPrompt: "default" }, model: "m1" },
        coder: { identity: { name: "Coder", systemPrompt: "code" }, model: "m2" },
      },
      routing: {
        telegram: { default: "coder" },
      },
    });
    const result = resolveAgent(createMsg("telegram", "unknown_user"), config);
    expect(result?.agentId).toBe("coder");
  });

  it("falls back to global default agent", () => {
    const config = createConfig({
      agents: {
        default: { identity: { name: "Default", systemPrompt: "default" }, model: "m1" },
        coder: { identity: { name: "Coder", systemPrompt: "code" }, model: "m2" },
      },
    });
    const result = resolveAgent(createMsg("whatsapp", "user1"), config);
    expect(result?.agentId).toBe("default");
  });

  it("falls back to first agent when no default", () => {
    const config = createConfig({
      agents: {
        helper: { identity: { name: "Helper", systemPrompt: "help" }, model: "m1" },
      },
    });
    const result = resolveAgent(createMsg("telegram", "user1"), config);
    expect(result?.agentId).toBe("helper");
  });
});
