import { describe, it, expect } from "vitest";
import { registerTTSProvider, getTTSProvider, listTTSProviders } from "../src/tts/index.js";
import type { TTSProvider } from "../src/types.js";
import { OPENAI_TTS_VOICES } from "../src/tts/openai-tts.js";

describe("TTS provider registry", () => {
  it("registers and retrieves a provider", () => {
    const mockProvider: TTSProvider = {
      id: "mock-tts",
      synthesize: async () => Buffer.from("audio"),
    };

    registerTTSProvider(mockProvider);
    expect(getTTSProvider("mock-tts")).toBe(mockProvider);
  });

  it("returns undefined for unknown provider", () => {
    expect(getTTSProvider("nonexistent")).toBeUndefined();
  });

  it("lists all registered providers", () => {
    const providers = listTTSProviders();
    expect(providers.length).toBeGreaterThan(0);
    expect(providers.some((p) => p.id === "mock-tts")).toBe(true);
  });
});

describe("OpenAI TTS voices", () => {
  it("has 13 voices", () => {
    expect(OPENAI_TTS_VOICES).toHaveLength(13);
  });

  it("includes key voices", () => {
    expect(OPENAI_TTS_VOICES).toContain("coral");
    expect(OPENAI_TTS_VOICES).toContain("alloy");
    expect(OPENAI_TTS_VOICES).toContain("marin");
    expect(OPENAI_TTS_VOICES).toContain("cedar");
  });
});

describe("ElevenLabs TTS config", () => {
  it("requires apiKey", async () => {
    const { ElevenLabsTTSProvider } = await import("../src/tts/elevenlabs.js");
    expect(() => new ElevenLabsTTSProvider({ apiKey: "" })).toThrow("API key");
  });
});

describe("OpenAI TTS config", () => {
  it("requires apiKey", async () => {
    const { OpenAITTSProvider } = await import("../src/tts/openai-tts.js");
    expect(() => new OpenAITTSProvider({ apiKey: "" })).toThrow("API key");
  });
});
