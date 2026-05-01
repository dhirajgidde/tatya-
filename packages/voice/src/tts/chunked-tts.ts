import { createLogger } from "@tatya/core";
import type { TTSProvider, TTSOptions } from "../types.js";

const log = createLogger("chunked-tts");

/**
 * Split text into sentences suitable for individual TTS synthesis.
 *
 * Splits on `.` `!` `?` and Devanagari dandas `।` `॥`, plus double-newlines
 * as paragraph boundaries. Fragments shorter than 20 characters are merged
 * with their neighbours to avoid trivially small TTS calls.
 */
export function splitSentences(text: string): string[] {
  // Normalise whitespace but preserve double-newlines as paragraph breaks
  const normalised = text.replace(/\r\n/g, "\n");

  // Split on sentence-ending punctuation (keep the terminator attached)
  // or on double-newline paragraph boundaries
  const raw = normalised.split(/(?<=[.!?\u0964\u0965])\s+|\n{2,}/);

  const parts = raw.map((s) => s.trim()).filter((s) => s.length > 0);

  if (parts.length <= 1) return parts.length === 0 ? [text] : parts;

  // Merge short fragments (< 20 chars) with the previous sentence
  const merged: string[] = [];
  for (const part of parts) {
    if (merged.length > 0 && part.length < 20) {
      merged[merged.length - 1] += " " + part;
    } else {
      merged.push(part);
    }
  }

  return merged.length === 0 ? [text] : merged;
}

export interface ChunkedTTSCallbacks {
  onSentenceAudio: (audio: Buffer, index: number, total: number) => void;
  onComplete: () => void;
}

/**
 * Synthesise text by splitting it into sentences and running TTS calls
 * concurrently, delivering audio buffers strictly in sentence order.
 *
 * Works with any TTSProvider — wraps it without modification.
 *
 * @param provider  The TTS provider to use for synthesis
 * @param text      The full text to synthesise
 * @param options   TTS options forwarded to each provider.synthesize() call
 * @param callbacks onSentenceAudio is called per sentence (in order), onComplete when all done
 * @param concurrency Max parallel TTS requests (default 3)
 */
export async function synthesizeChunked(
  provider: TTSProvider,
  text: string,
  options: TTSOptions,
  callbacks: ChunkedTTSCallbacks,
  concurrency = 3,
): Promise<void> {
  const sentences = splitSentences(text);

  // Fast path: single sentence — no overhead
  if (sentences.length === 1) {
    const audio = await provider.synthesize(sentences[0], options);
    callbacks.onSentenceAudio(audio, 0, 1);
    callbacks.onComplete();
    return;
  }

  log.info({ sentences: sentences.length, concurrency }, "Chunked TTS starting");

  const results = new Map<number, Buffer>();
  let nextToFlush = 0;

  function flush(): void {
    while (results.has(nextToFlush)) {
      const audio = results.get(nextToFlush)!;
      callbacks.onSentenceAudio(audio, nextToFlush, sentences.length);
      results.delete(nextToFlush);
      nextToFlush++;
    }
  }

  // Launch up to `concurrency` tasks at a time, resolving in order
  const pending = new Set<Promise<void>>();

  for (let i = 0; i < sentences.length; i++) {
    const idx = i;
    const sentence = sentences[idx];

    const task = (async () => {
      try {
        const audio = await provider.synthesize(sentence, options);
        results.set(idx, audio);
      } catch (err) {
        log.warn({ err, idx, sentence: sentence.slice(0, 60) }, "Sentence TTS failed, emitting silence");
        results.set(idx, Buffer.alloc(0));
      }
      flush();
    })();

    pending.add(task);
    task.then(() => pending.delete(task));

    // Throttle: wait for a slot when we hit the concurrency limit
    if (pending.size >= concurrency) {
      await Promise.race(pending);
    }
  }

  // Wait for all remaining
  await Promise.all(pending);

  // Final flush in case any arrived out of order at the tail end
  flush();

  log.info({ sentences: sentences.length }, "Chunked TTS complete");
  callbacks.onComplete();
}
