/**
 * Autonomy Engine — heuristic proactive action evaluation.
 *
 * Phase 6 + Phase 1 Proactive Intelligence:
 * Evaluates all active sessions for proactive notifications/reminders.
 * Also evaluates system sensor data for environment-aware alerts.
 * Uses Pattern B (direct channelSender) — bypasses LLM pipeline entirely.
 * Zero extra LLM calls — all logic is heuristic with cooldown safety.
 */

import type { WorldModelState } from "@tatya/memory";
import type { SensorAlert, SystemSnapshot } from "./sensors.js";

// --- Types ---

export type AutonomyActionType = "reminder" | "check_in" | "suggestion" | "alert" | "briefing";

export interface AutonomyAction {
  type: AutonomyActionType;
  sessionKey: string;
  channelId: string;
  to: string;
  message: string;
  priority: number;   // 0-1
  reason: string;     // for logging
}

export interface AutonomyEvalInput {
  worldModelStates: WorldModelState[];
  sessionInfo: Map<string, { channelId: string; from: string }>;
  lastActionTimes: Map<string, number>;  // "${sessionKey}:${type}" → timestamp ms
  nowMs?: number;                        // injectable for testing
  /** Sensor alerts from environment monitoring (Phase 1) */
  sensorAlerts?: SensorAlert[];
  /** System snapshot for environment-aware suggestions (Phase 1) */
  systemSnapshot?: SystemSnapshot;
  /** Primary session key to send system alerts to (Phase 1) */
  primarySessionKey?: string;
}

// --- Cooldown constants (milliseconds) ---

const COOLDOWN_REMINDER_MS = 30 * 60 * 1000;       // 30 minutes
const COOLDOWN_CHECK_IN_MS = 60 * 60 * 1000;       // 60 minutes
const COOLDOWN_SUGGESTION_MS = 24 * 60 * 60 * 1000; // 24 hours

// --- Time-of-day helper ---

function timeOfDayGreeting(hour: number): string {
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  return "evening";
}

// --- Cooldown check ---

function isCooledDown(
  lastActionTimes: Map<string, number>,
  sessionKey: string,
  type: AutonomyActionType,
  cooldownMs: number,
  nowMs: number,
): boolean {
  const key = `${sessionKey}:${type}`;
  const lastTime = lastActionTimes.get(key);
  if (!lastTime) return true;
  return (nowMs - lastTime) >= cooldownMs;
}

/**
 * Evaluate all active sessions for proactive actions.
 * Returns actions sorted by priority descending.
 */
export function evaluateAutonomy(input: AutonomyEvalInput): AutonomyAction[] {
  const { worldModelStates, sessionInfo, lastActionTimes, nowMs: nowMsInput } = input;
  const nowMs = nowMsInput ?? Date.now();
  const nowS = Math.floor(nowMs / 1000);
  const currentHour = new Date(nowMs).getHours();
  const actions: AutonomyAction[] = [];

  for (const state of worldModelStates) {
    const info = sessionInfo.get(state.sessionKey);
    if (!info) continue;

    const idleSeconds = nowS - state.lastActiveAt;

    // Pattern 1: Stale goal reminder
    // Trigger: activeGoals > 0, idle 1-24h, cooldown 30min
    if (
      state.activeGoalCount > 0 &&
      idleSeconds >= 3600 &&
      idleSeconds <= 86400 &&
      isCooledDown(lastActionTimes, state.sessionKey, "reminder", COOLDOWN_REMINDER_MS, nowMs)
    ) {
      const goalDesc = state.pendingGoalDescriptions[0] ?? "your goals";
      actions.push({
        type: "reminder",
        sessionKey: state.sessionKey,
        channelId: info.channelId,
        to: info.from,
        message: `Just checking in \u2014 you have ${state.activeGoalCount} active goal(s). Would you like to continue working on "${goalDesc}"?`,
        priority: 0.4,
        reason: `stale_goal: ${state.activeGoalCount} goals, idle ${Math.round(idleSeconds / 60)}min`,
      });
    }

    // Pattern 2: Frustration check-in
    // Trigger: mood="frustrated" + trend="declining", idle 5-60min, cooldown 60min
    if (
      state.userMood === "frustrated" &&
      state.moodTrend === "declining" &&
      idleSeconds >= 300 &&
      idleSeconds <= 3600 &&
      isCooledDown(lastActionTimes, state.sessionKey, "check_in", COOLDOWN_CHECK_IN_MS, nowMs)
    ) {
      actions.push({
        type: "check_in",
        sessionKey: state.sessionKey,
        channelId: info.channelId,
        to: info.from,
        message: "I noticed our last few interactions were tricky. Is there anything I can help clarify or approach differently?",
        priority: 0.5,
        reason: `frustration: mood=${state.userMood}, trend=${state.moodTrend}, idle ${Math.round(idleSeconds / 60)}min`,
      });
    }

    // Pattern 3: Low satisfaction follow-up
    // Trigger: avgSatisfaction < 0.4, idle < 1h, interactions >= 3, cooldown 60min
    if (
      state.avgResponseSatisfaction < 0.4 &&
      state.avgResponseSatisfaction > 0 &&
      idleSeconds < 3600 &&
      state.interactionCount >= 3 &&
      isCooledDown(lastActionTimes, state.sessionKey, "check_in", COOLDOWN_CHECK_IN_MS, nowMs)
    ) {
      actions.push({
        type: "check_in",
        sessionKey: state.sessionKey,
        channelId: info.channelId,
        to: info.from,
        message: "I want to make sure I'm being helpful. Let me know if you'd like me to adjust my approach.",
        priority: 0.3,
        reason: `low_satisfaction: avg=${state.avgResponseSatisfaction.toFixed(2)}, interactions=${state.interactionCount}`,
      });
    }

    // Pattern 4: Inactivity suggestion
    // Trigger: preferredHours >= 3 data points, absent > 24h, current hour matches, cooldown 24h
    if (
      state.preferredHours.length >= 3 &&
      idleSeconds > 86400 &&
      state.preferredHours.includes(currentHour) &&
      isCooledDown(lastActionTimes, state.sessionKey, "suggestion", COOLDOWN_SUGGESTION_MS, nowMs)
    ) {
      const greeting = timeOfDayGreeting(currentHour);
      actions.push({
        type: "suggestion",
        sessionKey: state.sessionKey,
        channelId: info.channelId,
        to: info.from,
        message: `Good ${greeting}! I'm here if you need anything today.`,
        priority: 0.2,
        reason: `inactivity: absent ${Math.round(idleSeconds / 3600)}h, preferred hour match`,
      });
    }
  }

  // --- Phase 1: System/Environment-aware patterns ---

  // Pattern 5: System alerts (CPU, memory, disk, network)
  // Forward sensor alerts to the primary session (or first available session)
  if (input.sensorAlerts && input.sensorAlerts.length > 0) {
    const targetKey = input.primarySessionKey ?? worldModelStates[0]?.sessionKey;
    const targetInfo = targetKey ? sessionInfo.get(targetKey) : undefined;

    if (targetInfo) {
      for (const alert of input.sensorAlerts) {
        const cooldownKey = `system:${alert.sensor}`;
        const cooldownMs = alert.level === "critical" ? 5 * 60 * 1000 : 30 * 60 * 1000;
        const lastTime = lastActionTimes.get(cooldownKey);
        const cooled = !lastTime || (nowMs - lastTime) >= cooldownMs;

        if (cooled) {
          actions.push({
            type: "alert",
            sessionKey: targetKey!,
            channelId: targetInfo.channelId,
            to: targetInfo.from,
            message: alert.message,
            priority: alert.level === "critical" ? 0.9 : 0.6,
            reason: `sensor_${alert.sensor}: ${alert.level}, value=${alert.value}`,
          });
        }
      }
    }
  }

  // Pattern 6: Daily morning briefing trigger
  // Trigger: between 7-9 AM, user has preferred hours data, cooldown 24h
  if (currentHour >= 7 && currentHour <= 9) {
    for (const state of worldModelStates) {
      const info = sessionInfo.get(state.sessionKey);
      if (!info) continue;
      if (state.interactionCount < 5) continue; // only for established sessions

      const briefingCooldownKey = `${state.sessionKey}:briefing`;
      const lastBriefing = lastActionTimes.get(briefingCooldownKey);
      const cooled = !lastBriefing || (nowMs - lastBriefing) >= COOLDOWN_SUGGESTION_MS;

      if (cooled) {
        const greeting = timeOfDayGreeting(currentHour);
        const goalNote = state.activeGoalCount > 0
          ? ` You have ${state.activeGoalCount} active goal(s) pending.`
          : "";
        actions.push({
          type: "briefing",
          sessionKey: state.sessionKey,
          channelId: info.channelId,
          to: info.from,
          message: `Good ${greeting}!${goalNote} Let me know if you'd like a summary of what's happening today.`,
          priority: 0.3,
          reason: `daily_briefing: hour=${currentHour}, goals=${state.activeGoalCount}`,
        });
      }
    }
  }

  // Pattern 7: Night owl reminder
  // Trigger: user active past midnight (0-4 AM), interaction in last 30 min
  if (currentHour >= 0 && currentHour <= 4) {
    for (const state of worldModelStates) {
      const info = sessionInfo.get(state.sessionKey);
      if (!info) continue;

      const idleSec = nowS - state.lastActiveAt;
      if (idleSec <= 1800 && state.interactionCount >= 3) {
        const cooldownKey = `${state.sessionKey}:night_owl`;
        const lastTime = lastActionTimes.get(cooldownKey);
        const cooled = !lastTime || (nowMs - lastTime) >= 4 * 60 * 60 * 1000; // 4h cooldown

        if (cooled) {
          actions.push({
            type: "suggestion",
            sessionKey: state.sessionKey,
            channelId: info.channelId,
            to: info.from,
            message: "It's getting late. Need me to wrap up anything before you call it a night?",
            priority: 0.15,
            reason: `night_owl: hour=${currentHour}, idle ${Math.round(idleSec / 60)}min`,
          });
        }
      }
    }
  }

  // Pattern 8: Productive streak acknowledgment
  // Trigger: 10+ interactions today, mood positive/excited, no acknowledgment yet today
  for (const state of worldModelStates) {
    const info = sessionInfo.get(state.sessionKey);
    if (!info) continue;

    if (
      state.interactionCount >= 10 &&
      (state.userMood === "positive" || state.userMood === "excited") &&
      state.moodTrend !== "declining"
    ) {
      const ackKey = `${state.sessionKey}:productive_ack`;
      const lastAck = lastActionTimes.get(ackKey);
      const cooled = !lastAck || (nowMs - lastAck) >= COOLDOWN_SUGGESTION_MS;

      if (cooled) {
        actions.push({
          type: "suggestion",
          sessionKey: state.sessionKey,
          channelId: info.channelId,
          to: info.from,
          message: "We've been on a good streak today. Keep going, or want me to save a summary of what we've done?",
          priority: 0.2,
          reason: `productive_streak: interactions=${state.interactionCount}, mood=${state.userMood}`,
        });
      }
    }
  }

  // Sort by priority descending
  actions.sort((a, b) => b.priority - a.priority);

  return actions;
}
