import { createLogger, formatForTTS, type InboundMessage } from "@tatya/core";
import type { TTSProvider } from "@tatya/voice";
import { SarvamSTTProvider, synthesizeChunked, preprocessKolhapuri } from "@tatya/voice";
import type { Gateway } from "./server.js";

const log = createLogger("pipeline-voice");

const MAX_TTS_LENGTH = 4000;
const CHUNK_SIZE = 32 * 1024; // 32KB chunks for audio streaming
const MIN_AUDIO_BYTES = 16000; // ~0.5s of 16kHz 16-bit mono PCM — skip STT for shorter clips

type VoiceState = "idle" | "listening" | "processing" | "speaking";

interface ClientPipelineSession {
  state: VoiceState;
  audioChunks: Buffer[];
  userId: string;
}

export interface PipelineVoiceHandlerDeps {
  gateway: Gateway;
  ttsProvider: TTSProvider;
  sttProvider: SarvamSTTProvider;
  ttsFormat: "pcm" | "mp3";
  ttsSampleRate: number;
  processMessage: (msg: InboundMessage) => Promise<string>;
  /** Telegram chat ID for routing voice sessions to Telegram instead of webchat */
  telegramChatId?: string;
}

const sessions = new Map<string, ClientPipelineSession>();

function setState(clientId: string, session: ClientPipelineSession, state: VoiceState, gateway: Gateway): void {
  session.state = state;
  gateway.sendTo(clientId, { type: "voice:state", state });
}

/** Prepend a WAV header to raw PCM16 data for Sarvam STT REST API */
function createWavBuffer(pcm: Buffer, sampleRate: number, bitsPerSample = 16, channels = 1): Buffer {
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const dataSize = pcm.length;
  const header = Buffer.alloc(44);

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

export function registerPipelineVoiceHandlers(deps: PipelineVoiceHandlerDeps): void {
  const { gateway } = deps;

  gateway.onClientDisconnect((clientId) => {
    const session = sessions.get(clientId);
    if (session) {
      sessions.delete(clientId);
      log.info({ clientId }, "Pipeline voice session cleaned up on disconnect");
    }
  });

  gateway.registerRpc("voice.start", async (_params, clientId) => {
    // Close existing session
    const existing = sessions.get(clientId);
    if (existing) {
      sessions.delete(clientId);
    }

    const userId = gateway.getUserId(clientId);

    const session: ClientPipelineSession = {
      state: "idle",
      audioChunks: [],
      userId,
    };

    sessions.set(clientId, session);
    setState(clientId, session, "listening", gateway);
    log.info({ clientId, userId }, "Pipeline voice session started");
    return { status: "ok", mode: "pipeline" };
  });

  gateway.registerRpc("voice.audio", async (params, clientId) => {
    const session = sessions.get(clientId);
    if (!session) throw new Error("No active voice session");
    if (session.state !== "listening") return { status: "ok" };

    const audio = params.audio as string;
    if (!audio) throw new Error("audio is required");

    // Decode base64 to Buffer and accumulate
    const chunk = Buffer.from(audio, "base64");
    session.audioChunks.push(chunk);
    return { status: "ok" };
  });

  gateway.registerRpc("voice.speechEnd", async (_params, clientId) => {
    const session = sessions.get(clientId);
    if (!session) throw new Error("No active voice session");
    if (session.state !== "listening") return { status: "ok" };
    if (session.audioChunks.length === 0) return { status: "ok" };

    const pcmData = Buffer.concat(session.audioChunks);
    session.audioChunks = [];
    const audioDurationMs = Math.round((pcmData.length / 2) / 16000 * 1000); // 16-bit = 2 bytes per sample

    // Skip STT for very short audio clips (< 0.5s) — likely just noise
    if (pcmData.length < MIN_AUDIO_BYTES) {
      log.info({ clientId, audioBytes: pcmData.length, audioDurationMs }, "Audio too short, skipping STT");
      return { status: "ok" };
    }

    setState(clientId, session, "processing", gateway);
    log.info({ clientId, audioBytes: pcmData.length, audioDurationMs }, "Processing speech");

    try {
      // 1. Add WAV header for Sarvam REST API
      const wavBuffer = createWavBuffer(pcmData, 16000);

      // 2. Sarvam STT
      const { transcript } = await deps.sttProvider.transcribe(wavBuffer, "audio.wav");

      if (!transcript || !transcript.trim()) {
        log.info({ clientId }, "Empty transcript, returning to listening");
        setState(clientId, session, "listening", gateway);
        return { status: "ok" };
      }

      // Send user transcript to client for display
      gateway.sendTo(clientId, { type: "voice:transcript", text: transcript, role: "user" });
      log.info({ clientId, userId: session.userId, text: transcript }, "STT transcript");

      // 3. Pipeline dispatch (same as text chat)
      // Use Telegram channel/from when telegramChatId is configured
      const voiceChannelId = deps.telegramChatId ? "telegram" : "webchat";
      const voiceFrom = deps.telegramChatId ?? session.userId;
      const inbound: InboundMessage = {
        id: `voice-${Date.now()}`,
        channelId: voiceChannelId,
        from: voiceFrom,
        text: transcript,
        timestamp: Date.now(),
        metadata: { source: "voice" },
      };

      const reply = await deps.processMessage(inbound);

      if (!reply || (session.state as string) !== "processing") {
        setState(clientId, session, "listening", gateway);
        return { status: "ok" };
      }

      // Send reply text to client for display
      setState(clientId, session, "speaking", gateway);

      // Truncate for TTS if needed, send full text separately
      // Apply TTS formatting to strip markdown, code blocks, URLs, etc.
      let ttsText = formatForTTS(reply);
      if (ttsText.length > MAX_TTS_LENGTH) {
        ttsText = ttsText.slice(0, MAX_TTS_LENGTH) + "... I've sent the full response as text.";
        gateway.sendTo(clientId, { type: "voice:fullReply", text: reply });
      }
      gateway.sendTo(clientId, { type: "voice:transcript", text: reply, role: "assistant" });

      // Apply Kolhapuri dialect preprocessing for TTS pronunciation
      ttsText = preprocessKolhapuri(ttsText);

      // 4. Sentence-chunked TTS — stream audio per sentence for faster time-to-first-audio
      await synthesizeChunked(
        deps.ttsProvider,
        ttsText,
        { format: deps.ttsFormat },
        {
          onSentenceAudio(audio, _index, _total) {
            // Stream each sentence's audio in 32KB sub-chunks
            for (let i = 0; i < audio.length; i += CHUNK_SIZE) {
              const slice = audio.subarray(i, Math.min(i + CHUNK_SIZE, audio.length));
              gateway.sendTo(clientId, {
                type: "voice:audio",
                audio: slice.toString("base64"),
                sampleRate: deps.ttsSampleRate,
                format: deps.ttsFormat,
              });
            }
          },
          onComplete() {
            gateway.sendTo(clientId, { type: "voice:ttsComplete" });
            // Stay in "speaking" — client will send voice.playbackComplete after audio drains
            log.info({ clientId, userId: session.userId }, "TTS complete, waiting for client playbackComplete");
          },
        },
      );
    } catch (err) {
      log.error({ err, clientId, userId: session.userId }, "Pipeline voice processing failed");
      gateway.sendTo(clientId, { type: "voice:error", message: (err as Error).message });
      setState(clientId, session, "listening", gateway);
    }

    return { status: "ok" };
  });

  gateway.registerRpc("voice.playbackComplete", async (_params, clientId) => {
    const session = sessions.get(clientId);
    if (!session) throw new Error("No active voice session");
    if (session.state !== "speaking") {
      log.warn({ clientId, state: session.state }, "playbackComplete received in unexpected state");
      return { status: "ok" };
    }
    setState(clientId, session, "listening", gateway);
    log.info({ clientId, userId: session.userId }, "Client playback complete, resuming listening");
    return { status: "ok" };
  });

  gateway.registerRpc("voice.stop", async (_params, clientId) => {
    const session = sessions.get(clientId);
    if (session) {
      sessions.delete(clientId);
      gateway.sendTo(clientId, { type: "voice:state", state: "idle" });
      log.info({ clientId }, "Pipeline voice session stopped");
    }
    return { status: "ok" };
  });

  log.info("Pipeline voice RPC handlers registered (Sarvam STT + Pipeline + Sarvam TTS)");
}
