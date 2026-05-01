import { describe, it, expect, vi } from "vitest";
import { VoiceSession } from "../src/session.js";
import type { TTSProvider } from "../src/types.js";

function createMockTTS(): TTSProvider {
  return {
    id: "mock-tts",
    synthesize: vi.fn().mockResolvedValue(Buffer.from("mock-audio")),
  };
}

describe("VoiceSession", () => {
  it("processes text input through TTS", async () => {
    const tts = createMockTTS();
    const onTranscript = vi.fn().mockResolvedValue("Hello from the bot!");
    const onAudioOutput = vi.fn();

    const session = new VoiceSession({
      ttsProvider: tts,
      onTranscript,
      onAudioOutput,
    });

    const audio = await session.processTextInput("Hi there");

    expect(onTranscript).toHaveBeenCalledWith("Hi there");
    expect(tts.synthesize).toHaveBeenCalledWith("Hello from the bot!");
    expect(onAudioOutput).toHaveBeenCalledWith(Buffer.from("mock-audio"));
    expect(audio).toEqual(Buffer.from("mock-audio"));
  });

  it("starts and stops cleanly without STT", async () => {
    const tts = createMockTTS();
    const session = new VoiceSession({
      ttsProvider: tts,
      onTranscript: async () => "ok",
    });

    await session.start();
    expect(session.isRunning).toBe(true);

    await session.stop();
    expect(session.isRunning).toBe(false);
  });
});
