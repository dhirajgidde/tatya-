export type {
  TTSProvider,
  TTSOptions,
  STTProvider,
  STTSession,
  STTSessionConfig,
  VoiceMode,
  VoiceConfig,
} from "./types.js";

export { registerTTSProvider, getTTSProvider, listTTSProviders } from "./tts/index.js";
export { ElevenLabsTTSProvider } from "./tts/elevenlabs.js";
export type { ElevenLabsConfig } from "./tts/elevenlabs.js";
export { OpenAITTSProvider, OPENAI_TTS_VOICES } from "./tts/openai-tts.js";
export type { OpenAITTSConfig, OpenAITTSVoice } from "./tts/openai-tts.js";
export { EdgeTTSProvider } from "./tts/edge-tts.js";
export type { EdgeTTSConfig } from "./tts/edge-tts.js";
export { SarvamTTSProvider, SARVAM_TTS_VOICES, SARVAM_TTS_LANGUAGES } from "./tts/sarvam-tts.js";
export type { SarvamTTSConfig, SarvamTTSVoice, SarvamTTSLanguage } from "./tts/sarvam-tts.js";
export { splitSentences, synthesizeChunked } from "./tts/chunked-tts.js";
export type { ChunkedTTSCallbacks } from "./tts/chunked-tts.js";
export { preprocessKolhapuri, listRules as listKolhapuriRules } from "./tts/kolhapuri-preprocessor.js";

export { registerSTTProvider, getSTTProvider, listSTTProviders } from "./stt/index.js";
export { OpenAIRealtimeSTTProvider } from "./stt/openai-realtime.js";
export type { OpenAIRealtimeConfig } from "./stt/openai-realtime.js";
export { SarvamSTTProvider } from "./stt/sarvam-stt.js";
export type { SarvamSTTConfig, SarvamSTTLanguage, SarvamSTTMode } from "./stt/sarvam-stt.js";

export { VoiceSession } from "./session.js";
export type { VoiceSessionDeps } from "./session.js";
export { VoiceModeController } from "./mode.js";
export type { ModeState, VoiceModeEvents } from "./mode.js";
export { GeminiLiveSession } from "./gemini-live.js";
export type { GeminiLiveConfig, GeminiToolDeclaration } from "./gemini-live.js";
