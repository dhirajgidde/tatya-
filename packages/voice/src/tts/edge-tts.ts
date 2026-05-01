import { createLogger } from "@tatya/core";
import type { TTSProvider, TTSOptions } from "../types.js";

const log = createLogger("voice:edge-tts");

export interface EdgeTTSConfig {
  voice?: string;
}

export class EdgeTTSProvider implements TTSProvider {
  id = "edge-tts";
  private voice: string;

  constructor(config: EdgeTTSConfig = {}) {
    this.voice = config.voice ?? "en-US-AriaNeural";
  }

  async synthesize(text: string, options?: TTSOptions): Promise<Buffer> {
    const voice = options?.voice ?? this.voice;

    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const edgeTts = await import("node-edge-tts") as any;
      const tts = new edgeTts.default();

      await tts.synthesize(text, voice, { rate: options?.speed ? `${Math.round((options.speed - 1) * 100)}%` : undefined });

      const chunks: Buffer[] = [];
      for await (const chunk of tts.toStream()) {
        if (chunk.type === "audio") {
          chunks.push(chunk.data);
        }
      }

      const buffer = Buffer.concat(chunks);
      log.info({ voice, textLength: text.length, audioSize: buffer.length }, "Edge TTS synthesized");
      return buffer;
    } catch (err) {
      // Fallback: try the module under a different import style
      throw new Error(`Edge TTS failed: ${(err as Error).message}. Make sure node-edge-tts is installed.`);
    }
  }
}
