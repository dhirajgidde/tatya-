import { createLogger } from "@tatya/core";
import type { STTProvider, STTSession, STTSessionConfig } from "../types.js";

const log = createLogger("voice:sarvam-stt");

const MAX_CHUNK_SECONDS = 25; // stay safely under Sarvam's 30s limit
const WAV_HEADER_SIZE = 44;
const DEFAULT_SAMPLE_RATE = 16000;

/** Prepend a WAV header to raw PCM16 data */
function createWavBuffer(pcm: Buffer, sampleRate: number, bitsPerSample = 16, channels = 1): Buffer {
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const dataSize = pcm.length;
  const header = Buffer.alloc(WAV_HEADER_SIZE);

  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcm]);
}

/** Single Sarvam STT API call */
async function callSarvamSTT(
  wavBuffer: Buffer,
  config: { apiKey: string; model: string; language: string; mode: string },
  signal?: AbortSignal,
): Promise<{ transcript: string; language_code?: string }> {
  const formData = new FormData();
  formData.append("file", new Blob([new Uint8Array(wavBuffer)]), "audio.wav");
  formData.append("model", config.model);
  formData.append("language_code", config.language);
  if (config.model === "saaras:v3") {
    formData.append("mode", config.mode);
  }

  const response = await fetch("https://api.sarvam.ai/speech-to-text", {
    method: "POST",
    headers: { "api-subscription-key": config.apiKey },
    body: formData,
    ...(signal ? { signal } : {}),
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Sarvam STT failed: ${response.status} - ${error}`);
  }

  return response.json() as Promise<{ transcript: string; language_code?: string }>;
}

/** Split PCM buffer into chunks, each wrapped in a WAV header */
function splitAndTranscribe(
  pcm: Buffer,
  sampleRate: number,
  config: { apiKey: string; model: string; language: string; mode: string },
  signal?: AbortSignal,
): Promise<string> {
  const bytesPerSample = 2; // 16-bit
  const maxChunkBytes = MAX_CHUNK_SECONDS * sampleRate * bytesPerSample;

  if (pcm.length <= maxChunkBytes) {
    // Single chunk — no splitting needed
    const wav = createWavBuffer(pcm, sampleRate);
    return callSarvamSTT(wav, config, signal).then((r) => r.transcript ?? "");
  }

  const chunkCount = Math.ceil(pcm.length / maxChunkBytes);
  log.info({ chunkCount, totalBytes: pcm.length, maxChunkBytes }, "Splitting audio into chunks for Sarvam STT");

  // Sequential transcription to avoid rate limits
  const transcripts: string[] = [];
  let offset = 0;

  const next = async (): Promise<string> => {
    while (offset < pcm.length) {
      const end = Math.min(offset + maxChunkBytes, pcm.length);
      const chunkPcm = pcm.subarray(offset, end);
      offset = end;
      const wav = createWavBuffer(chunkPcm, sampleRate);
      const result = await callSarvamSTT(wav, config, signal);
      if (result.transcript) transcripts.push(result.transcript);
    }
    return transcripts.join(" ");
  };

  return next();
}

export const SARVAM_STT_LANGUAGES = [
  "unknown", "hi-IN", "bn-IN", "kn-IN", "ml-IN", "mr-IN",
  "od-IN", "pa-IN", "ta-IN", "te-IN", "en-IN", "gu-IN",
] as const;

export type SarvamSTTLanguage = (typeof SARVAM_STT_LANGUAGES)[number];

export type SarvamSTTMode = "transcribe" | "translate" | "verbatim" | "translit" | "codemix";

export interface SarvamSTTConfig {
  apiKey: string;
  model?: string;
  language?: SarvamSTTLanguage;
  mode?: SarvamSTTMode;
}

export class SarvamSTTProvider implements STTProvider {
  id = "sarvam-stt";
  private apiKey: string;
  private model: string;
  private language: SarvamSTTLanguage;
  private mode: SarvamSTTMode;

  constructor(config: SarvamSTTConfig) {
    this.apiKey = config.apiKey;
    this.model = config.model ?? "saaras:v3";
    this.language = config.language ?? "unknown";
    this.mode = config.mode ?? "transcribe";

    if (!this.apiKey) {
      throw new Error("Sarvam API key required for STT");
    }
  }

  createSession(config?: STTSessionConfig): STTSession {
    return new SarvamSTTSession({
      apiKey: this.apiKey,
      model: config?.model ?? this.model,
      language: (config?.language as SarvamSTTLanguage) ?? this.language,
      mode: this.mode,
    });
  }

  /**
   * Convenience method: transcribe a complete audio buffer in one shot.
   * This is the primary way to use Sarvam STT (REST-based, not streaming).
   */
  async transcribe(audio: Buffer, filename = "audio.wav"): Promise<{ transcript: string; language?: string }> {
    const config = { apiKey: this.apiKey, model: this.model, language: this.language, mode: this.mode };

    // Parse sample rate from WAV header (bytes 24-27 LE uint32), fallback to 16kHz
    let sampleRate = DEFAULT_SAMPLE_RATE;
    if (audio.length > WAV_HEADER_SIZE) {
      sampleRate = audio.readUInt32LE(24) || DEFAULT_SAMPLE_RATE;
    }

    const pcm = audio.length > WAV_HEADER_SIZE ? audio.subarray(WAV_HEADER_SIZE) : audio;
    const maxChunkBytes = MAX_CHUNK_SECONDS * sampleRate * 2; // 16-bit = 2 bytes/sample

    if (pcm.length <= maxChunkBytes) {
      // Fits in one call — use original audio to preserve any non-standard headers
      const json = await callSarvamSTT(audio, config);
      log.info({ model: this.model, language: json.language_code, transcriptLength: json.transcript?.length }, "STT transcribed");
      return { transcript: json.transcript, language: json.language_code ?? undefined };
    }

    // Split into chunks
    const transcript = await splitAndTranscribe(pcm, sampleRate, config);
    log.info({ model: this.model, transcriptLength: transcript.length }, "STT transcribed (chunked)");
    return { transcript };
  }
}

/**
 * Session adapter for Sarvam STT.
 * Since Sarvam STT is REST-based (not WebSocket), this session collects
 * audio chunks and transcribes them as a batch when waitForTranscript is called.
 */
class SarvamSTTSession implements STTSession {
  private config: { apiKey: string; model: string; language: SarvamSTTLanguage; mode: SarvamSTTMode };
  private audioChunks: Buffer[] = [];
  private connected_ = false;
  private closed = false;

  private onPartialCallback: ((partial: string) => void) | null = null;
  private onTranscriptCallback: ((transcript: string) => void) | null = null;
  private onSpeechStartCallback: (() => void) | null = null;

  constructor(config: { apiKey: string; model: string; language: SarvamSTTLanguage; mode: SarvamSTTMode }) {
    this.config = config;
  }

  async connect(): Promise<void> {
    this.connected_ = true;
    log.info({ model: this.config.model }, "Sarvam STT session started");
  }

  sendAudio(data: Buffer): void {
    if (!this.connected_ || this.closed) return;
    if (this.audioChunks.length === 0) {
      this.onSpeechStartCallback?.();
    }
    this.audioChunks.push(data);
  }

  onPartial(callback: (partial: string) => void): void {
    this.onPartialCallback = callback;
  }

  onTranscript(callback: (transcript: string) => void): void {
    this.onTranscriptCallback = callback;
  }

  onSpeechStart(callback: () => void): void {
    this.onSpeechStartCallback = callback;
  }

  async waitForTranscript(timeoutMs = 30000): Promise<string> {
    if (this.audioChunks.length === 0) {
      return "";
    }

    const pcm = Buffer.concat(this.audioChunks);
    this.audioChunks = [];

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    const sttConfig = {
      apiKey: this.config.apiKey,
      model: this.config.model,
      language: this.config.language,
      mode: this.config.mode,
    };

    try {
      // Session receives raw PCM (no WAV header) — assume 16kHz
      const sampleRate = DEFAULT_SAMPLE_RATE;
      const transcript = await splitAndTranscribe(pcm, sampleRate, sttConfig, controller.signal);
      clearTimeout(timeout);

      this.onTranscriptCallback?.(transcript);
      return transcript;
    } catch (err) {
      clearTimeout(timeout);
      if ((err as Error).name === "AbortError") {
        throw new Error("Sarvam STT transcript timeout");
      }
      throw err;
    }
  }

  close(): void {
    this.closed = true;
    this.connected_ = false;
    this.audioChunks = [];
    log.info("Sarvam STT session closed");
  }

  isConnected(): boolean {
    return this.connected_ && !this.closed;
  }
}
