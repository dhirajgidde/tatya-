import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { createLogger, formatForTTS, type InboundMessage } from "@tatya/core";
import { GeminiLiveSession, type GeminiLiveConfig } from "@tatya/voice";
import type { Gateway } from "./server.js";

const log = createLogger("voice-handler");

const MAX_TTS_LENGTH = 4000;

type VoiceState = "idle" | "listening" | "processing" | "speaking";

interface ClientVoiceSession {
  gemini: GeminiLiveSession;
  state: VoiceState;
  /** Accumulated user transcript fragments for the current turn */
  pendingTranscript: string;
  /** Stable user identity for session/memory (survives reconnects) */
  userId: string;
}

export interface VoiceHandlerDeps {
  gateway: Gateway;
  geminiApiKey: string;
  geminiModel?: string;
  geminiVoice?: string;
  systemPrompt?: string;
  /** IDENTITY.md content — the full personality/values/boundaries of the assistant */
  identityContent?: string;
  /** Directory containing user profile .md files (e.g. ./data/users) */
  userProfileDir?: string;
  /** Directory containing daily notes (e.g. ./data/memory/notes) */
  dailyNotesDir?: string;
  /** Route a message through the full Tatya pipeline, returns reply text */
  processMessage: (msg: InboundMessage) => Promise<string>;
  /** Telegram chat ID for routing voice sessions to Telegram instead of webchat */
  telegramChatId?: string;
}

const sessions = new Map<string, ClientVoiceSession>();

function setState(clientId: string, session: ClientVoiceSession, state: VoiceState, gateway: Gateway): void {
  session.state = state;
  gateway.sendTo(clientId, { type: "voice:state", state });
}

/** Build a rich system instruction with identity, user profile, and daily note context */
function buildVoiceSystemInstruction(deps: VoiceHandlerDeps, userId: string): string {
  const parts: string[] = [];

  // 1. Identity (IDENTITY.md — personality, values, boundaries)
  if (deps.identityContent) {
    parts.push(deps.identityContent);
  }

  // 2. Base system prompt (capabilities, general instructions)
  if (deps.systemPrompt) {
    parts.push(deps.systemPrompt);
  }

  // 3. Session context — route to Telegram when telegramChatId is configured
  const channelId = deps.telegramChatId ? "telegram" : "webchat";
  const fromId = deps.telegramChatId ?? userId;
  parts.push(`<session_info>Session: ${channelId}:${fromId}:default, Channel: ${channelId}, User: ${fromId}</session_info>`);

  // 4. User profile
  if (deps.userProfileDir) {
    const sessionKey = `${channelId}:${fromId}:default`;
    const sanitizedKey = sessionKey.replace(/[^a-zA-Z0-9_:-]/g, "_");
    const profilePath = resolve(deps.userProfileDir, `${sanitizedKey}.md`);
    const defaultProfilePath = resolve(deps.userProfileDir, "default.md");
    const effectivePath = existsSync(profilePath) ? profilePath : (existsSync(defaultProfilePath) ? defaultProfilePath : null);
    if (effectivePath) {
      try {
        const profileContent = readFileSync(effectivePath, "utf-8").trim();
        if (profileContent) {
          parts.push(`<user_profile>\n${profileContent}\n</user_profile>`);
        }
      } catch { /* skip */ }
    }
  }

  // 5. Daily note
  if (deps.dailyNotesDir) {
    const now = new Date();
    const yyyymm = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}`;
    const yyyymmdd = `${yyyymm}${String(now.getDate()).padStart(2, "0")}`;
    const notePath = resolve(deps.dailyNotesDir, yyyymm, `${yyyymmdd}.md`);
    if (existsSync(notePath)) {
      try {
        const noteContent = readFileSync(notePath, "utf-8").trim();
        if (noteContent) {
          parts.push(`<daily_note date="${yyyymmdd}">\n${noteContent}\n</daily_note>`);
        }
      } catch { /* skip */ }
    }
  }

  return parts.filter(Boolean).join("\n\n");
}

export function registerVoiceHandlers(deps: VoiceHandlerDeps): void {
  const { gateway } = deps;

  gateway.onClientDisconnect((clientId) => {
    const session = sessions.get(clientId);
    if (session) {
      session.gemini.close();
      sessions.delete(clientId);
      log.info({ clientId }, "Voice session cleaned up on disconnect");
    }
  });

  gateway.registerRpc("voice.start", async (_params, clientId) => {
    // Close existing session
    const existing = sessions.get(clientId);
    if (existing) {
      existing.gemini.close();
      sessions.delete(clientId);
    }

    // Resolve stable userId (set by the "identify" RPC from the browser)
    const userId = gateway.getUserId(clientId);

    const systemInstruction = buildVoiceSystemInstruction(deps, userId);

    const config: GeminiLiveConfig = {
      apiKey: deps.geminiApiKey,
      model: deps.geminiModel,
      systemInstruction,
      // Tools NOT passed — pipeline handles all tool execution (Fix 4)
      voice: deps.geminiVoice,
    };

    const gemini = new GeminiLiveSession(config);
    const session: ClientVoiceSession = {
      gemini,
      state: "idle",
      pendingTranscript: "",
      userId,
    };

    // --- Wire up the hybrid flow ---

    // 1. Audio from Gemini → forward to browser (only when state=speaking, controlled by mute)
    gemini.onAudioOutput((pcm24kBase64) => {
      gateway.sendTo(clientId, { type: "voice:audio", audio: pcm24kBase64, sampleRate: 24000 });
    });

    // 2. Transcripts — forward to client for display only (pipeline handles persistence)
    gemini.onTranscript((text, role) => {
      if (role === "user") {
        // Accumulate user speech transcript
        session.pendingTranscript = text; // Gemini sends cumulative transcript
        gateway.sendTo(clientId, { type: "voice:transcript", text, role: "user" });
      } else if (role === "model" && session.state === "speaking") {
        // Only forward model transcript when we're in speaking state (our pipeline response)
        gateway.sendTo(clientId, { type: "voice:transcript", text, role: "assistant" });
        // NOTE: No manual transcriptStore append — pipeline handles persistence (Fix 3)
      }
    });

    // 3. Turn complete — this is where the magic happens
    gemini.onTurnComplete(async () => {
      if (session.state === "listening" && session.pendingTranscript.trim()) {
        // User finished speaking → route through Tatya pipeline
        const userText = session.pendingTranscript.trim();
        session.pendingTranscript = "";

        log.info({ clientId, userId, text: userText }, "Routing voice transcript through pipeline");
        setState(clientId, session, "processing", gateway);

        // NOTE: No manual transcriptStore append — pipeline handles persistence (Fix 3)

        try {
          // Route through full Tatya pipeline (cognitiveDispatch)
          // Use Telegram channel/from when telegramChatId is configured
          const voiceChannelId = deps.telegramChatId ? "telegram" : "webchat";
          const voiceFrom = deps.telegramChatId ?? userId;
          const inbound: InboundMessage = {
            id: `voice-${Date.now()}`,
            channelId: voiceChannelId,
            from: voiceFrom,
            text: userText,
            timestamp: Date.now(),
            metadata: { source: "voice" },
          };

          const reply = await deps.processMessage(inbound);

          if (reply && (session.state as string) === "processing") {
            // Unmute audio and send pipeline response to Gemini for TTS
            setState(clientId, session, "speaking", gateway);
            gemini.audioMuted = false;

            // Fix 5: Truncate long replies for TTS, send full text separately
            // Apply TTS formatting to strip markdown, code blocks, URLs, etc.
            const cleanReply = formatForTTS(reply);
            if (cleanReply.length > MAX_TTS_LENGTH) {
              const ttsText = cleanReply.slice(0, MAX_TTS_LENGTH) + "... I've sent the full response as text.";
              gemini.sendTextTurn(ttsText);
              gateway.sendTo(clientId, { type: "voice:fullReply", text: reply });
            } else {
              gemini.sendTextTurn(cleanReply);
            }
          } else {
            // Empty reply or session changed, go back to listening
            gemini.audioMuted = true;
            setState(clientId, session, "listening", gateway);
          }
        } catch (err) {
          log.error({ err, clientId, userId }, "Pipeline processing failed");
          gateway.sendTo(clientId, { type: "voice:error", message: (err as Error).message });
          gemini.audioMuted = true;
          setState(clientId, session, "listening", gateway);
        }
      } else if (session.state === "speaking") {
        // Gemini finished speaking the pipeline response → back to listening
        log.info({ clientId, userId }, "TTS complete, back to listening");
        gemini.audioMuted = true;
        setState(clientId, session, "listening", gateway);
      } else {
        // Muted turn complete (Gemini's own response to audio that we're ignoring)
        // Stay in current state, keep muted
      }
    });

    // 4. Safety net for unexpected Gemini native tool calls (tools not configured, but just in case)
    gemini.onToolCall(async (call) => {
      log.warn({ tool: call.name, clientId }, "Unexpected Gemini native tool call — tools handled by pipeline");
      gemini.sendToolResult(call.id, call.name, JSON.stringify({
        result: "Tool execution is handled by the assistant pipeline. Please wait for the response.",
      }));
    });

    // --- Connect ---
    try {
      gateway.sendTo(clientId, { type: "voice:state", state: "connecting" });
      await gemini.connect();
      sessions.set(clientId, session);

      // Start in listening mode with audio muted (Gemini's own responses are suppressed)
      gemini.audioMuted = true;
      setState(clientId, session, "listening", gateway);
      log.info({ clientId, userId }, "Voice session started (hybrid mode)");
      return { status: "ok", mode: "gemini-live" };
    } catch (err) {
      log.error({ err, clientId, userId }, "Failed to start voice session");
      gateway.sendTo(clientId, { type: "voice:error", message: (err as Error).message });
      throw err;
    }
  });

  gateway.registerRpc("voice.audio", async (params, clientId) => {
    const session = sessions.get(clientId);
    if (!session) throw new Error("No active voice session");
    const audio = params.audio as string;
    if (!audio) throw new Error("audio is required");
    session.gemini.sendAudio(audio);
    return { status: "ok" };
  });

  gateway.registerRpc("voice.stop", async (_params, clientId) => {
    const session = sessions.get(clientId);
    if (session) {
      session.gemini.close();
      sessions.delete(clientId);
      gateway.sendTo(clientId, { type: "voice:state", state: "idle" });
      log.info({ clientId }, "Voice session stopped");
    }
    return { status: "ok" };
  });

  log.info("Voice RPC handlers registered (hybrid: Gemini STT + Pipeline + Gemini TTS)");
}
