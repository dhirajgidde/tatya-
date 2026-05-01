import { createLogger } from "@tatya/core";
import WebSocket from "ws";

const log = createLogger("gemini-live");

export interface GeminiLiveConfig {
  apiKey: string;
  model?: string;
  systemInstruction?: string;
  tools?: GeminiToolDeclaration[];
  voice?: string;
}

export interface GeminiToolDeclaration {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
}

type AudioCallback = (pcm24kBase64: string) => void;
type TranscriptCallback = (text: string, role: "user" | "model") => void;
type ToolCallCallback = (call: { id: string; name: string; args: Record<string, unknown> }) => void;
type TurnCompleteCallback = () => void;

export class GeminiLiveSession {
  private ws: WebSocket | null = null;
  private audioCallbacks: AudioCallback[] = [];
  private transcriptCallbacks: TranscriptCallback[] = [];
  private toolCallCallbacks: ToolCallCallback[] = [];
  private turnCompleteCallbacks: TurnCompleteCallback[] = [];
  private config: GeminiLiveConfig;
  private closed = false;

  /** When true, audio output from Gemini is suppressed (not forwarded to callbacks) */
  audioMuted = true;

  constructor(config: GeminiLiveConfig) {
    this.config = config;
  }

  async connect(): Promise<void> {
    const model = this.config.model ?? "gemini-2.5-flash-native-audio-preview-12-2025";
    const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${this.config.apiKey}`;

    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(url);
      let setupDone = false;

      this.ws.on("open", () => {
        log.info({ model }, "WebSocket open, sending setup");
        this.sendSetup(model);
      });

      this.ws.on("message", (data: WebSocket.Data) => {
        try {
          const msg = JSON.parse(data.toString());

          if (msg.setupComplete != null && !setupDone) {
            setupDone = true;
            log.info("Gemini Live setup complete — ready for audio");
            resolve();
            return;
          }

          this.handleMessage(msg);
        } catch (err) {
          log.error({ err }, "Failed to parse Gemini Live message");
        }
      });

      this.ws.on("error", (err) => {
        log.error({ err }, "Gemini Live WebSocket error");
        if (!setupDone && !this.closed) reject(err);
      });

      this.ws.on("close", (code, reason) => {
        log.info({ code, reason: reason.toString() }, "Gemini Live connection closed");
        if (!setupDone && !this.closed) reject(new Error(`Connection closed before setup: ${code}`));
        this.ws = null;
      });
    });
  }

  private sendSetup(model: string): void {
    const tools = this.config.tools?.length
      ? [{ functionDeclarations: this.config.tools }]
      : undefined;

    // System instruction: voice behavior framing + full identity context
    // The baseInstruction now contains IDENTITY.md + systemPrompt + user profile + daily note
    // (built by voice-handler's buildVoiceSystemInstruction)
    const baseInstruction = this.config.systemInstruction ?? "";
    const voiceBehavior = [
      "VOICE INTERFACE BEHAVIOR:",
      "You are speaking aloud as this assistant in a live voice conversation.",
      "When you receive a text message to speak, deliver it naturally and clearly as your own response — do not add commentary, greetings, or extra words.",
      "Match the language of the text you are given (English or Marathi).",
      "LANGUAGE RESTRICTION: Only accept and transcribe input in English or Marathi. If the user speaks in any other language, respond in English saying you only understand English and Marathi.",
    ].join("\n");
    const voiceRelayInstruction = baseInstruction
      ? `${baseInstruction}\n\n${voiceBehavior}`
      : voiceBehavior;

    const setup: Record<string, unknown> = {
      setup: {
        model: `models/${model}`,
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: this.config.voice ?? "Orus",
              },
            },
          },
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        systemInstruction: {
          parts: [{ text: voiceRelayInstruction }],
        },
        ...(tools && { tools }),
      },
    };

    log.info({ model, voice: this.config.voice ?? "Orus" }, "Sending setup");
    this.send(setup);
  }

  private handleMessage(msg: Record<string, unknown>): void {
    const serverContent = msg.serverContent as Record<string, unknown> | undefined;
    if (serverContent) {
      // Audio from model — only forward if not muted
      const modelTurn = serverContent.modelTurn as { parts?: Array<Record<string, unknown>> } | undefined;
      if (modelTurn?.parts) {
        for (const part of modelTurn.parts) {
          const inlineData = part.inlineData as { mimeType?: string; data?: string } | undefined;
          if (inlineData?.data && !this.audioMuted) {
            for (const cb of this.audioCallbacks) cb(inlineData.data);
          }
        }
      }

      // User speech transcription
      const inputTranscription = serverContent.inputTranscription as { text?: string } | undefined;
      if (inputTranscription?.text) {
        log.info({ text: inputTranscription.text }, "User said");
        for (const cb of this.transcriptCallbacks) cb(inputTranscription.text, "user");
      }

      // Model speech transcription (text of what Gemini is speaking)
      const outputTranscription = serverContent.outputTranscription as { text?: string } | undefined;
      if (outputTranscription?.text && !this.audioMuted) {
        log.info({ text: outputTranscription.text }, "Model said");
        for (const cb of this.transcriptCallbacks) cb(outputTranscription.text, "model");
      }

      if (serverContent.turnComplete) {
        log.debug({ muted: this.audioMuted }, "Turn complete");
        for (const cb of this.turnCompleteCallbacks) cb();
      }
      return;
    }

    // Tool calls
    const toolCall = msg.toolCall as { functionCalls?: Array<{ id: string; name: string; args: Record<string, unknown> }> } | undefined;
    if (toolCall?.functionCalls) {
      for (const call of toolCall.functionCalls) {
        log.info({ tool: call.name }, "Tool call from Gemini");
        for (const cb of this.toolCallCallbacks) cb(call);
      }
      return;
    }

    // Log unhandled messages for debugging
    const keys = Object.keys(msg);
    if (keys.length > 0) {
      log.debug({ keys }, "Unhandled Gemini message");
    }
  }

  /** Send raw audio from microphone */
  sendAudio(pcm16Base64: string): void {
    this.send({
      realtimeInput: {
        mediaChunks: [
          { mimeType: "audio/pcm;rate=16000", data: pcm16Base64 },
        ],
      },
    });
  }

  /** Send text for Gemini to speak aloud (TTS via Live API) */
  sendTextTurn(text: string): void {
    log.info({ chars: text.length }, "Sending text for TTS");
    this.send({
      clientContent: {
        turns: [
          { role: "user", parts: [{ text }] },
        ],
        turnComplete: true,
      },
    });
  }

  sendToolResult(callId: string, functionName: string, result: string): void {
    this.send({
      toolResponse: {
        functionResponses: [
          { id: callId, name: functionName, response: { result } },
        ],
      },
    });
  }

  onAudioOutput(cb: AudioCallback): void {
    this.audioCallbacks.push(cb);
  }

  onTranscript(cb: TranscriptCallback): void {
    this.transcriptCallbacks.push(cb);
  }

  onToolCall(cb: ToolCallCallback): void {
    this.toolCallCallbacks.push(cb);
  }

  onTurnComplete(cb: TurnCompleteCallback): void {
    this.turnCompleteCallbacks.push(cb);
  }

  close(): void {
    this.closed = true;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.audioCallbacks = [];
    this.transcriptCallbacks = [];
    this.toolCallCallbacks = [];
    this.turnCompleteCallbacks = [];
  }

  private send(data: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(data));
    }
  }
}
