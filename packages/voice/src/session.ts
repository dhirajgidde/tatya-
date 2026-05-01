import { createLogger } from "@tatya/core";
import type { TTSProvider, STTSession, VoiceConfig } from "./types.js";

const log = createLogger("voice:session");

export interface VoiceSessionDeps {
  ttsProvider: TTSProvider;
  sttSession?: STTSession;
  onTranscript: (text: string) => Promise<string>;
  onAudioOutput?: (audio: Buffer) => void;
}

export class VoiceSession {
  private tts: TTSProvider;
  private stt: STTSession | null;
  private onTranscript: (text: string) => Promise<string>;
  private onAudioOutput: ((audio: Buffer) => void) | null;
  private running = false;

  constructor(deps: VoiceSessionDeps) {
    this.tts = deps.ttsProvider;
    this.stt = deps.sttSession ?? null;
    this.onTranscript = deps.onTranscript;
    this.onAudioOutput = deps.onAudioOutput ?? null;
  }

  async start(): Promise<void> {
    this.running = true;

    if (this.stt) {
      await this.stt.connect();

      this.stt.onTranscript(async (transcript) => {
        if (!this.running) return;

        log.info({ transcript }, "User speech transcribed");

        try {
          // Send transcript through the pipeline and get response
          const responseText = await this.onTranscript(transcript);

          // Synthesize response to audio
          const audio = await this.tts.synthesize(responseText);
          log.info({ audioSize: audio.length }, "Response synthesized");

          this.onAudioOutput?.(audio);
        } catch (err) {
          log.error({ err }, "Voice session error");
        }
      });

      this.stt.onSpeechStart(() => {
        log.info("Speech detected");
      });

      this.stt.onPartial((partial) => {
        log.debug({ partial }, "Partial transcript");
      });
    }

    log.info("Voice session started");
  }

  async processTextInput(text: string): Promise<Buffer> {
    const responseText = await this.onTranscript(text);
    const audio = await this.tts.synthesize(responseText);
    this.onAudioOutput?.(audio);
    return audio;
  }

  sendAudio(data: Buffer): void {
    this.stt?.sendAudio(data);
  }

  async stop(): Promise<void> {
    this.running = false;
    this.stt?.close();
    log.info("Voice session stopped");
  }

  get isRunning(): boolean {
    return this.running;
  }
}
