import { createLogger } from "@tatya/core";
import type { TTSProvider, TTSOptions } from "../types.js";

const log = createLogger("voice:sarvam-tts");

export const SARVAM_TTS_VOICES = [
  "aditya", "ritu", "priya", "neha", "rahul", "pooja", "rohan", "simran",
  "kavya", "amit", "dev", "ishita", "shreya", "ratan", "varun", "manan",
  "sumit", "roopa", "kabir", "aayan", "shubh", "ashutosh", "advait",
  "amelia", "sophia", "anand", "tanya", "tarun", "sunny", "mani",
  "gokul", "vijay", "shruti", "suhani", "mohit", "kavitha", "rehan",
  "soham", "rupali",
] as const;

export type SarvamTTSVoice = (typeof SARVAM_TTS_VOICES)[number];

export const SARVAM_TTS_LANGUAGES = [
  "bn-IN", "en-IN", "gu-IN", "hi-IN", "kn-IN",
  "ml-IN", "mr-IN", "od-IN", "pa-IN", "ta-IN", "te-IN",
] as const;

export type SarvamTTSLanguage = (typeof SARVAM_TTS_LANGUAGES)[number];

export interface SarvamTTSConfig {
  apiKey: string;
  model?: string;
  voice?: SarvamTTSVoice;
  language?: SarvamTTSLanguage;
  pace?: number;
  temperature?: number;
}

export class SarvamTTSProvider implements TTSProvider {
  id = "sarvam-tts";
  private apiKey: string;
  private model: string;
  private voice: SarvamTTSVoice;
  private language: SarvamTTSLanguage;
  private pace: number;
  private temperature: number;

  constructor(config: SarvamTTSConfig) {
    this.apiKey = config.apiKey;
    this.model = config.model ?? "bulbul:v3";
    this.voice = config.voice ?? "shubh";
    this.language = config.language ?? "hi-IN";
    this.pace = config.pace ?? 1.0;
    this.temperature = config.temperature ?? 0.6;

    if (!this.apiKey) {
      throw new Error("Sarvam API key required for TTS");
    }
  }

  async synthesize(text: string, options?: TTSOptions): Promise<Buffer> {
    const voice = (options?.voice ?? this.voice) as SarvamTTSVoice;
    const pace = options?.speed ?? this.pace;
    const format = options?.format ?? "mp3";

    // Map Tatya format to Sarvam codec
    const codecMap: Record<string, string> = {
      mp3: "mp3",
      pcm: "linear16",
      opus: "opus",
    };

    const codec = codecMap[format] ?? "mp3";

    const body: Record<string, unknown> = {
      text,
      target_language_code: this.language,
      model: this.model,
      speaker: voice,
      pace,
      temperature: this.temperature,
      output_audio_codec: codec,
      // Explicit sample rate — Sarvam default is 24kHz
      speech_sample_rate: codec === "linear16" ? 24000 : undefined,
    };

    const response = await fetch("https://api.sarvam.ai/text-to-speech", {
      method: "POST",
      headers: {
        "api-subscription-key": this.apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Sarvam TTS failed: ${response.status} - ${error}`);
    }

    const json = await response.json() as { audios: string[] };

    if (!json.audios?.[0]) {
      throw new Error("Sarvam TTS returned no audio");
    }

    // Response is base64-encoded audio
    const buffer = Buffer.from(json.audios[0], "base64");
    log.info({ voice, model: this.model, language: this.language, textLength: text.length, audioSize: buffer.length }, "TTS synthesized");
    return buffer;
  }
}
