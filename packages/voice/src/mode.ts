import { createLogger } from "@tatya/core";
import type { VoiceMode } from "./types.js";

const log = createLogger("voice:mode");

export type ModeState = "idle" | "listening" | "processing" | "speaking";

export interface VoiceModeEvents {
  onStateChange?: (state: ModeState) => void;
  onListeningStart?: () => void;
  onListeningStop?: () => void;
}

export class VoiceModeController {
  private mode: VoiceMode;
  private state: ModeState = "idle";
  private wakeWord: string;
  private events: VoiceModeEvents;
  private wakeWordDetected = false;

  constructor(mode: VoiceMode = "push_to_talk", wakeWord = "hey tatya", events: VoiceModeEvents = {}) {
    this.mode = mode;
    this.wakeWord = wakeWord.toLowerCase();
    this.events = events;
  }

  get currentMode(): VoiceMode {
    return this.mode;
  }

  get currentState(): ModeState {
    return this.state;
  }

  setMode(mode: VoiceMode): void {
    this.mode = mode;
    this.state = "idle";
    this.wakeWordDetected = false;
    log.info({ mode }, "Voice mode changed");
  }

  private setState(state: ModeState): void {
    if (this.state === state) return;
    this.state = state;
    this.events.onStateChange?.(state);
    log.info({ state }, "Voice state changed");
  }

  shouldListen(): boolean {
    switch (this.mode) {
      case "always_on":
        return true;
      case "wake_word":
        return this.wakeWordDetected || this.state === "listening";
      case "push_to_talk":
        return this.state === "listening";
      default:
        return false;
    }
  }

  // Push-to-talk: user presses and holds
  startPushToTalk(): void {
    if (this.mode !== "push_to_talk") return;
    this.setState("listening");
    this.events.onListeningStart?.();
  }

  stopPushToTalk(): void {
    if (this.mode !== "push_to_talk") return;
    this.setState("processing");
    this.events.onListeningStop?.();
  }

  // Wake word detection: check partial transcript for wake word
  checkWakeWord(partialTranscript: string): boolean {
    if (this.mode !== "wake_word") return false;

    if (partialTranscript.toLowerCase().includes(this.wakeWord)) {
      this.wakeWordDetected = true;
      this.setState("listening");
      this.events.onListeningStart?.();
      log.info("Wake word detected");
      return true;
    }
    return false;
  }

  // Called when speech ends
  onSpeechEnd(): void {
    if (this.mode === "wake_word" && this.wakeWordDetected) {
      this.setState("processing");
      this.wakeWordDetected = false;
      this.events.onListeningStop?.();
    } else if (this.mode === "always_on") {
      this.setState("processing");
    }
  }

  // Called when processing starts
  onProcessingStart(): void {
    this.setState("processing");
  }

  // Called when TTS starts speaking
  onSpeakingStart(): void {
    this.setState("speaking");
  }

  // Called when TTS finishes
  onSpeakingEnd(): void {
    if (this.mode === "always_on") {
      this.setState("listening");
    } else {
      this.setState("idle");
    }
  }

  reset(): void {
    this.state = "idle";
    this.wakeWordDetected = false;
  }
}
