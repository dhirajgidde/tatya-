export interface TTSProvider {
  id: string;
  synthesize(text: string, options?: TTSOptions): Promise<Buffer>;
}

export interface TTSOptions {
  voice?: string;
  speed?: number;
  format?: "mp3" | "pcm" | "opus";
  instructions?: string;
}

export interface STTProvider {
  id: string;
  createSession(config?: STTSessionConfig): STTSession;
}

export interface STTSessionConfig {
  model?: string;
  language?: string;
  vadThreshold?: number;
  silenceDurationMs?: number;
}

export interface STTSession {
  connect(): Promise<void>;
  sendAudio(data: Buffer): void;
  onPartial(callback: (partial: string) => void): void;
  onTranscript(callback: (transcript: string) => void): void;
  onSpeechStart(callback: () => void): void;
  waitForTranscript(timeoutMs?: number): Promise<string>;
  close(): void;
  isConnected(): boolean;
}

export type VoiceMode = "wake_word" | "push_to_talk" | "always_on";

export interface VoiceConfig {
  enabled: boolean;
  ttsProvider: string;
  sttProvider?: string;
  mode?: VoiceMode;
  wakeWord?: string;
  tts?: {
    voice?: string;
    speed?: number;
    apiKey?: string;
    instructions?: string;
  };
  stt?: {
    model?: string;
    apiKey?: string;
    language?: string;
  };
}
