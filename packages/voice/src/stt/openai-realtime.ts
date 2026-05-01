import { createLogger } from "@tatya/core";
import type { STTProvider, STTSession, STTSessionConfig } from "../types.js";

const log = createLogger("voice:openai-stt");

const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_DELAY_MS = 1000;

export interface OpenAIRealtimeConfig {
  apiKey: string;
  model?: string;
}

export class OpenAIRealtimeSTTProvider implements STTProvider {
  id = "openai-realtime";
  private apiKey: string;
  private model: string;

  constructor(config: OpenAIRealtimeConfig) {
    this.apiKey = config.apiKey;
    this.model = config.model ?? "gpt-4o-transcribe";

    if (!this.apiKey) {
      throw new Error("OpenAI API key required for Realtime STT");
    }
  }

  createSession(config?: STTSessionConfig): STTSession {
    return new OpenAIRealtimeSTTSession({
      apiKey: this.apiKey,
      model: config?.model ?? this.model,
      vadThreshold: config?.vadThreshold ?? 0.5,
      silenceDurationMs: config?.silenceDurationMs ?? 500,
    });
  }
}

interface SessionConfig {
  apiKey: string;
  model: string;
  vadThreshold: number;
  silenceDurationMs: number;
}

class OpenAIRealtimeSTTSession implements STTSession {
  private ws: import("ws").default | null = null;
  private connected = false;
  private closed = false;
  private reconnectAttempts = 0;
  private pendingTranscript = "";
  private config: SessionConfig;

  private onPartialCallback: ((partial: string) => void) | null = null;
  private onTranscriptCallback: ((transcript: string) => void) | null = null;
  private onSpeechStartCallback: (() => void) | null = null;

  constructor(config: SessionConfig) {
    this.config = config;
  }

  async connect(): Promise<void> {
    return this.doConnect();
  }

  private async doConnect(): Promise<void> {
    const WebSocket = (await import("ws")).default;

    return new Promise((resolve, reject) => {
      const url = `wss://api.openai.com/v1/realtime?intent=transcription&model=${this.config.model}`;

      this.ws = new WebSocket(url, {
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          "OpenAI-Beta": "realtime=v1",
        },
      });

      this.ws.on("open", () => {
        this.connected = true;
        this.reconnectAttempts = 0;
        log.info({ model: this.config.model }, "Realtime STT connected");

        this.sendEvent({
          type: "transcription_session.update",
          session: {
            input_audio_format: "g711_ulaw",
            input_audio_transcription: {
              model: this.config.model,
            },
            turn_detection: {
              type: "server_vad",
              threshold: this.config.vadThreshold,
              prefix_padding_ms: 300,
              silence_duration_ms: this.config.silenceDurationMs,
            },
          },
        });

        resolve();
      });

      this.ws.on("message", (data: Buffer) => {
        try {
          const event = JSON.parse(data.toString());
          this.handleEvent(event);
        } catch (e) {
          log.error({ err: e }, "Failed to parse STT event");
        }
      });

      this.ws.on("error", (error) => {
        log.error({ err: error }, "WebSocket error");
        if (!this.connected) {
          reject(error);
        }
      });

      this.ws.on("close", (code, reason) => {
        log.info({ code, reason: reason?.toString() }, "WebSocket closed");
        this.connected = false;

        if (!this.closed) {
          void this.attemptReconnect();
        }
      });

      setTimeout(() => {
        if (!this.connected) {
          reject(new Error("Realtime STT connection timeout"));
        }
      }, 10000);
    });
  }

  private async attemptReconnect(): Promise<void> {
    if (this.closed) return;

    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      log.error("Max reconnect attempts reached");
      return;
    }

    this.reconnectAttempts++;
    const delay = RECONNECT_DELAY_MS * 2 ** (this.reconnectAttempts - 1);
    log.info({ attempt: this.reconnectAttempts, delay }, "Reconnecting...");

    await new Promise((resolve) => setTimeout(resolve, delay));

    if (this.closed) return;

    try {
      await this.doConnect();
      log.info("Reconnected successfully");
    } catch (error) {
      log.error({ err: error }, "Reconnect failed");
    }
  }

  private handleEvent(event: { type: string; delta?: string; transcript?: string; error?: unknown }): void {
    switch (event.type) {
      case "conversation.item.input_audio_transcription.delta":
        if (event.delta) {
          this.pendingTranscript += event.delta;
          this.onPartialCallback?.(this.pendingTranscript);
        }
        break;

      case "conversation.item.input_audio_transcription.completed":
        if (event.transcript) {
          log.info({ transcript: event.transcript }, "Transcript received");
          this.onTranscriptCallback?.(event.transcript);
        }
        this.pendingTranscript = "";
        break;

      case "input_audio_buffer.speech_started":
        this.pendingTranscript = "";
        this.onSpeechStartCallback?.();
        break;

      case "error":
        log.error({ error: event.error }, "STT error event");
        break;
    }
  }

  private sendEvent(event: unknown): void {
    if (this.ws?.readyState === 1) { // WebSocket.OPEN
      this.ws.send(JSON.stringify(event));
    }
  }

  sendAudio(muLawData: Buffer): void {
    if (!this.connected) return;
    this.sendEvent({
      type: "input_audio_buffer.append",
      audio: muLawData.toString("base64"),
    });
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
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.onTranscriptCallback = null;
        reject(new Error("Transcript timeout"));
      }, timeoutMs);

      this.onTranscriptCallback = (transcript) => {
        clearTimeout(timeout);
        this.onTranscriptCallback = null;
        resolve(transcript);
      };
    });
  }

  close(): void {
    this.closed = true;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.connected = false;
    log.info("STT session closed");
  }

  isConnected(): boolean {
    return this.connected;
  }
}
