import { describe, it, expect } from "vitest";
import { registerSTTProvider, getSTTProvider, listSTTProviders } from "../src/stt/index.js";
import type { STTProvider, STTSession } from "../src/types.js";

describe("STT provider registry", () => {
  it("registers and retrieves a provider", () => {
    const mockSession: STTSession = {
      connect: async () => {},
      sendAudio: () => {},
      onPartial: () => {},
      onTranscript: () => {},
      onSpeechStart: () => {},
      waitForTranscript: async () => "hello",
      close: () => {},
      isConnected: () => false,
    };

    const mockProvider: STTProvider = {
      id: "mock-stt",
      createSession: () => mockSession,
    };

    registerSTTProvider(mockProvider);
    expect(getSTTProvider("mock-stt")).toBe(mockProvider);
  });

  it("returns undefined for unknown provider", () => {
    expect(getSTTProvider("nonexistent")).toBeUndefined();
  });

  it("lists registered providers", () => {
    const providers = listSTTProviders();
    expect(providers.length).toBeGreaterThan(0);
  });
});

describe("OpenAI Realtime STT config", () => {
  it("requires apiKey", async () => {
    const { OpenAIRealtimeSTTProvider } = await import("../src/stt/openai-realtime.js");
    expect(() => new OpenAIRealtimeSTTProvider({ apiKey: "" })).toThrow("API key");
  });

  it("creates a session with default config", async () => {
    const { OpenAIRealtimeSTTProvider } = await import("../src/stt/openai-realtime.js");
    const provider = new OpenAIRealtimeSTTProvider({ apiKey: "test-key" });
    const session = provider.createSession();
    expect(session).toBeDefined();
    expect(session.isConnected()).toBe(false);
  });
});
