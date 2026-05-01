import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import type { InboundMessage, LLMProvider, LLMResponse, TatyaConfig } from "@tatya/core";
import { SessionStore, TranscriptStore } from "@tatya/sessions";
import { dispatch, type PipelineServices } from "../src/dispatch.js";

function createMockConfig(): TatyaConfig {
  return {
    identity: { name: "TestBot", systemPrompt: "You are a test bot." },
    llm: { defaultProvider: "mock", defaultModel: "mock-1", providers: {} },
    channels: {},
    gateway: { port: 3777, host: "127.0.0.1" },
    session: { storePath: "", transcriptDir: "" },
    memory: { enabled: false, dbPath: "", embeddingProvider: "" },
    cron: { enabled: false, storePath: "" },
  };
}

function createMockLLM(reply = "Hello from mock LLM"): LLMProvider {
  return {
    id: "mock",
    models: [{ id: "mock-1" }],
    chat: vi.fn().mockResolvedValue({
      content: reply,
      model: "mock-1",
      inputTokens: 10,
      outputTokens: 5,
      stopReason: "end_turn",
    } satisfies LLMResponse),
  };
}

describe("dispatch", () => {
  let tmpDir: string;
  let services: PipelineServices;
  let mockLLM: LLMProvider;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tatya-test-"));
    const config = createMockConfig();
    config.session.storePath = join(tmpDir, "sessions.json");
    config.session.transcriptDir = join(tmpDir, "transcripts");
    mockLLM = createMockLLM();
    services = {
      config,
      sessionStore: new SessionStore(config.session.storePath),
      transcriptStore: new TranscriptStore(config.session.transcriptDir),
      llmProvider: mockLLM,
    };
  });

  it("processes a message and returns a reply", async () => {
    const msg: InboundMessage = {
      id: "test-1",
      channelId: "test",
      from: "user1",
      text: "Hello",
      timestamp: Date.now(),
    };

    const result = await dispatch(msg, services);
    expect(result.reply).toBe("Hello from mock LLM");
    expect(result.sessionKey).toBe("test:user1");
    expect(result.inputTokens).toBe(10);
    expect(result.outputTokens).toBe(5);
    expect(mockLLM.chat).toHaveBeenCalledOnce();
  });

  it("creates and updates a session", async () => {
    const msg: InboundMessage = {
      id: "test-2",
      channelId: "telegram",
      from: "user2",
      fromName: "Alice",
      text: "Hi",
      timestamp: Date.now(),
    };

    await dispatch(msg, services);
    const session = services.sessionStore.get("telegram:user2");
    expect(session).toBeDefined();
    expect(session!.fromName).toBe("Alice");
    expect(session!.tokenCount).toBe(15);
  });

  it("appends messages to transcript", async () => {
    const msg: InboundMessage = {
      id: "test-3",
      channelId: "test",
      from: "user3",
      text: "What is 1+1?",
      timestamp: Date.now(),
    };

    await dispatch(msg, services);
    const history = services.transcriptStore.getRecentHistory("test:user3");
    expect(history).toHaveLength(2);
    expect(history[0].role).toBe("user");
    expect(history[0].content).toBe("What is 1+1?");
    expect(history[1].role).toBe("assistant");
    expect(history[1].content).toBe("Hello from mock LLM");
  });

  it("chunks long replies", async () => {
    const longReply = "word ".repeat(2000);
    mockLLM = createMockLLM(longReply);
    services.llmProvider = mockLLM;

    const msg: InboundMessage = {
      id: "test-4",
      channelId: "telegram",
      from: "user4",
      text: "Tell me a long story",
      timestamp: Date.now(),
    };

    const result = await dispatch(msg, services);
    expect(result.chunks.length).toBeGreaterThan(1);
    for (const chunk of result.chunks) {
      expect(chunk.length).toBeLessThanOrEqual(4000);
    }
  });

  it("calls typing callback", async () => {
    const typingFn = vi.fn();
    const msg: InboundMessage = {
      id: "test-5",
      channelId: "test",
      from: "user5",
      text: "Hello",
      timestamp: Date.now(),
    };

    await dispatch(msg, services, typingFn);
    expect(typingFn).toHaveBeenCalledOnce();
  });
});
