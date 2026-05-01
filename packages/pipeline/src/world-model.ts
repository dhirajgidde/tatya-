/**
 * World Model — heuristic update logic and system prompt context builder.
 *
 * Phase 6: Updates per-session world model state from perception, goals,
 * topics, and tool usage. Builds a lightweight system prompt context block.
 * Zero LLM calls — all logic is heuristic.
 */

import type { WorldModelState, UserActivity, MoodTrend } from "@tatya/memory";
import type { PerceptionResult } from "./perception.js";

// --- Types ---

export interface UpdateWorldModelInput {
  sessionKey: string;
  currentState: WorldModelState | undefined;
  perception?: PerceptionResult;
  activeGoals: Array<{ description: string; status: string }>;
  recentTopics: string[];
  toolCallSequence?: Array<{ name: string; isError: boolean }>;
  avgSatisfaction: number;
}

// --- Mood mapping ---

const MOOD_RANK: Record<string, number> = {
  frustrated: 0,
  negative: 1,
  neutral: 2,
  positive: 3,
  excited: 4,
};

function sentimentToMood(sentiment: string | undefined): string {
  switch (sentiment) {
    case "positive": return "positive";
    case "negative": return "negative";
    case "frustrated": return "frustrated";
    case "excited": return "excited";
    default: return "neutral";
  }
}

function computeMoodTrend(prevMood: string | undefined, currentMood: string): MoodTrend {
  if (!prevMood) return "stable";
  const prevRank = MOOD_RANK[prevMood] ?? 2;
  const currRank = MOOD_RANK[currentMood] ?? 2;
  if (currRank > prevRank) return "improving";
  if (currRank < prevRank) return "declining";
  return "stable";
}

// --- Tool frequency tracking ---

interface ToolCount {
  name: string;
  count: number;
}

function mergeToolFrequency(
  existingTools: string[],
  newTools: Array<{ name: string; isError: boolean }>,
): string[] {
  // Parse existing tools into counts (stored as simple names, count = position weight)
  const counts = new Map<string, number>();
  for (const name of existingTools) {
    counts.set(name, (counts.get(name) ?? 0) + 2); // existing tools get weight 2
  }
  for (const tc of newTools) {
    counts.set(tc.name, (counts.get(tc.name) ?? 0) + 1);
  }

  const sorted: ToolCount[] = [];
  for (const [name, count] of counts) {
    sorted.push({ name, count });
  }
  sorted.sort((a, b) => b.count - a.count);

  return sorted.slice(0, 3).map(t => t.name);
}

// --- Core functions ---

/**
 * Compute updated world model state from current signals.
 * Pure function — does not touch the database.
 */
export function updateWorldModel(input: UpdateWorldModelInput): WorldModelState {
  const { sessionKey, currentState, perception, activeGoals, recentTopics, toolCallSequence, avgSatisfaction } = input;
  const nowS = Math.floor(Date.now() / 1000);
  const currentHour = new Date().getHours();

  // Activity: always "active" when a message is received
  const userActivity: UserActivity = "active";

  // Mood
  const currentMood = sentimentToMood(perception?.sentiment);
  const moodTrend = computeMoodTrend(currentState?.userMood, currentMood);

  // Interaction count
  const interactionCount = (currentState?.interactionCount ?? 0) + 1;

  // Preferred hours: add current hour, deduplicate, keep last 8
  const prevHours = currentState?.preferredHours ?? [];
  const hoursSet = new Set([...prevHours, currentHour]);
  const preferredHours = [...hoursSet].slice(-8);

  // Recent topics: keep last 5
  const topics = recentTopics.length > 0
    ? recentTopics.slice(-5)
    : (currentState?.recentTopics ?? []);

  // Active goals
  const activeGoalsList = activeGoals.filter(g => g.status === "active");
  const activeGoalCount = activeGoalsList.length;
  const pendingGoalDescriptions = activeGoalsList
    .slice(0, 3)
    .map(g => g.description.length > 80 ? g.description.slice(0, 80) + "..." : g.description);

  // Tool frequency
  const frequentTools = toolCallSequence
    ? mergeToolFrequency(currentState?.frequentTools ?? [], toolCallSequence)
    : (currentState?.frequentTools ?? []);

  return {
    sessionKey,
    userActivity,
    userMood: currentMood,
    moodTrend,
    interactionCount,
    avgResponseSatisfaction: avgSatisfaction,
    lastActiveAt: nowS,
    preferredHours,
    recentTopics: topics,
    activeGoalCount,
    pendingGoalDescriptions,
    frequentTools,
    updatedAt: nowS,
  };
}

/**
 * Build a lightweight system prompt context from world model state.
 * Returns empty string for first interactions or when no state exists.
 * Typically ~50-100 tokens when emitted.
 */
export function buildWorldModelContext(state: WorldModelState | undefined): string {
  if (!state) return "";
  if (state.interactionCount <= 1 && state.activeGoalCount === 0) return "";

  const now = new Date();
  const hour = now.getHours();
  const timeOfDay = hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening";
  const dayOfWeek = now.toLocaleDateString("en-US", { weekday: "long" });

  const lines: string[] = [];
  lines.push(`Current time: ${timeOfDay}, ${dayOfWeek}. User is ${state.userActivity}, mood: ${state.userMood} (${state.moodTrend}).`);
  lines.push(`${state.interactionCount} interactions. Active goals: ${state.activeGoalCount}.`);

  if (state.recentTopics.length > 0) {
    lines.push(`Recent topics: ${state.recentTopics.join(", ")}.`);
  }

  return `\n\n<world_model>\n${lines.join("\n")}\n</world_model>`;
}
