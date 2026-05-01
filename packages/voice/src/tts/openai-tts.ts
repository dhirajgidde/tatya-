import { createLogger } from "@tatya/core";
import type { TTSProvider, TTSOptions } from "../types.js";

const log = createLogger("voice:openai-tts");

export const OPENAI_TTS_VOICES = [
  "alloy", "ash", "ballad", "coral", "echo", "fable",
  "nova", "onyx", "sage", "shimmer", "verse", "marin", "cedar",
] as const;

export type OpenAITTSVoice = (typeof OPENAI_TTS_VOICES)[number];

export interface OpenAITTSConfig {
  apiKey: string;
  model?: string;
  voice?: OpenAITTSVoice;
  speed?: number;
  instructions?: string;
}

export class OpenAITTSProvider implements TTSProvider {
  id = "openai-tts";
  private apiKey: string;
  private model: string;
  private voice: OpenAITTSVoice;
  private speed: number;
  private instructions?: string;

  constructor(config: OpenAITTSConfig) {
    this.apiKey = config.apiKey;
    this.model = config.model ?? "gpt-4o-mini-tts";
    this.voice = config.voice ?? "coral";
    this.speed = config.speed ?? 1.0;
    this.instructions = config.instructions;

    if (!this.apiKey) {
      throw new Error("OpenAI API key required for TTS");
    }
  }

  async synthesize(text: string, options?: TTSOptions): Promise<Buffer> {
    const voice = (options?.voice ?? this.voice) as OpenAITTSVoice;
    const speed = options?.speed ?? this.speed;
    const format = options?.format ?? "mp3";

    const body: Record<string, unknown> = {
      model: this.model,
      input: text,
      voice,
      response_format: format === "pcm" ? "pcm" : format === "opus" ? "opus" : "mp3",
      speed,
    };

    const effectiveInstructions = options?.instructions ?? this.instructions;
    if (effectiveInstructions && this.model.includes("gpt-4o-mini-tts")) {
      body.instructions = effectiveInstructions;
    }

    const response = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`OpenAI TTS failed: ${response.status} - ${error}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    log.info({ voice, model: this.model, textLength: text.length, audioSize: buffer.length }, "TTS synthesized");
    return buffer;
  }
}
