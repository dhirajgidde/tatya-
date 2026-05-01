import { createLogger } from "@tatya/core";
import type { TTSProvider, TTSOptions } from "../types.js";

const log = createLogger("voice:elevenlabs");

export interface ElevenLabsConfig {
  apiKey: string;
  voiceId?: string;
  modelId?: string;
  stability?: number;
  similarityBoost?: number;
  style?: number;
}

export class ElevenLabsTTSProvider implements TTSProvider {
  id = "elevenlabs";
  private apiKey: string;
  private voiceId: string;
  private modelId: string;
  private stability: number;
  private similarityBoost: number;
  private style: number;

  constructor(config: ElevenLabsConfig) {
    this.apiKey = config.apiKey;
    this.voiceId = config.voiceId ?? "21m00Tcm4TlvDq8ikWAM"; // Rachel
    this.modelId = config.modelId ?? "eleven_multilingual_v2";
    this.stability = config.stability ?? 0.5;
    this.similarityBoost = config.similarityBoost ?? 0.75;
    this.style = config.style ?? 0;

    if (!this.apiKey) {
      throw new Error("ElevenLabs API key is required");
    }
  }

  async synthesize(text: string, options?: TTSOptions): Promise<Buffer> {
    const voiceId = options?.voice ?? this.voiceId;
    const outputFormat = options?.format === "pcm" ? "pcm_24000" : "mp3_44100_128";

    const response = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`,
      {
        method: "POST",
        headers: {
          "xi-api-key": this.apiKey,
          "Content-Type": "application/json",
          Accept: outputFormat === "pcm_24000" ? "audio/pcm" : "audio/mpeg",
        },
        body: JSON.stringify({
          text,
          model_id: this.modelId,
          voice_settings: {
            stability: this.stability,
            similarity_boost: this.similarityBoost,
            style: this.style,
            use_speaker_boost: true,
          },
        }),
      },
    );

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`ElevenLabs TTS failed: ${response.status} - ${error}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    log.info({ voiceId, textLength: text.length, audioSize: buffer.length }, "TTS synthesized");
    return buffer;
  }
}
