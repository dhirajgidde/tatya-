import { describe, it, expect, vi } from "vitest";
import { VoiceModeController } from "../src/mode.js";

describe("VoiceModeController", () => {
  describe("push_to_talk mode", () => {
    it("starts in idle state", () => {
      const ctrl = new VoiceModeController("push_to_talk");
      expect(ctrl.currentState).toBe("idle");
      expect(ctrl.currentMode).toBe("push_to_talk");
    });

    it("doesn't listen by default", () => {
      const ctrl = new VoiceModeController("push_to_talk");
      expect(ctrl.shouldListen()).toBe(false);
    });

    it("listens when push-to-talk is active", () => {
      const ctrl = new VoiceModeController("push_to_talk");
      ctrl.startPushToTalk();
      expect(ctrl.shouldListen()).toBe(true);
      expect(ctrl.currentState).toBe("listening");
    });

    it("stops listening when released", () => {
      const ctrl = new VoiceModeController("push_to_talk");
      ctrl.startPushToTalk();
      ctrl.stopPushToTalk();
      expect(ctrl.currentState).toBe("processing");
    });

    it("fires events", () => {
      const onStateChange = vi.fn();
      const onListeningStart = vi.fn();
      const onListeningStop = vi.fn();

      const ctrl = new VoiceModeController("push_to_talk", "hey tatya", {
        onStateChange,
        onListeningStart,
        onListeningStop,
      });

      ctrl.startPushToTalk();
      expect(onStateChange).toHaveBeenCalledWith("listening");
      expect(onListeningStart).toHaveBeenCalled();

      ctrl.stopPushToTalk();
      expect(onStateChange).toHaveBeenCalledWith("processing");
      expect(onListeningStop).toHaveBeenCalled();
    });
  });

  describe("wake_word mode", () => {
    it("doesn't listen until wake word detected", () => {
      const ctrl = new VoiceModeController("wake_word", "hey tatya");
      expect(ctrl.shouldListen()).toBe(false);
    });

    it("listens after wake word detected", () => {
      const ctrl = new VoiceModeController("wake_word", "hey tatya");
      const detected = ctrl.checkWakeWord("Hey Tatya, what time is it?");
      expect(detected).toBe(true);
      expect(ctrl.shouldListen()).toBe(true);
      expect(ctrl.currentState).toBe("listening");
    });

    it("stops after speech ends", () => {
      const ctrl = new VoiceModeController("wake_word", "hey tatya");
      ctrl.checkWakeWord("hey tatya");
      ctrl.onSpeechEnd();
      expect(ctrl.currentState).toBe("processing");
    });

    it("returns to idle after speaking", () => {
      const ctrl = new VoiceModeController("wake_word", "hey tatya");
      ctrl.checkWakeWord("hey tatya");
      ctrl.onSpeechEnd();
      ctrl.onSpeakingStart();
      expect(ctrl.currentState).toBe("speaking");
      ctrl.onSpeakingEnd();
      expect(ctrl.currentState).toBe("idle");
    });
  });

  describe("always_on mode", () => {
    it("always listens", () => {
      const ctrl = new VoiceModeController("always_on");
      expect(ctrl.shouldListen()).toBe(true);
    });

    it("cycles through states", () => {
      const ctrl = new VoiceModeController("always_on");
      ctrl.onSpeechEnd();
      expect(ctrl.currentState).toBe("processing");
      ctrl.onSpeakingStart();
      expect(ctrl.currentState).toBe("speaking");
      ctrl.onSpeakingEnd();
      expect(ctrl.currentState).toBe("listening");
    });
  });

  describe("mode switching", () => {
    it("can change mode at runtime", () => {
      const ctrl = new VoiceModeController("push_to_talk");
      ctrl.startPushToTalk();
      expect(ctrl.currentState).toBe("listening");

      ctrl.setMode("always_on");
      expect(ctrl.currentState).toBe("idle");
      expect(ctrl.currentMode).toBe("always_on");
    });

    it("resets state on mode change", () => {
      const ctrl = new VoiceModeController("wake_word");
      ctrl.checkWakeWord("hey tatya");
      ctrl.setMode("push_to_talk");
      expect(ctrl.shouldListen()).toBe(false);
    });
  });
});
