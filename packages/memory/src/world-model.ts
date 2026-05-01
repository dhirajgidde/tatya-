/**
 * World Model Store — persistent per-session state for cognitive architecture.
 *
 * Phase 6: Tracks user activity, mood trends, interaction patterns, topics,
 * goals, and tool usage. Injected as system prompt context during dispatch.
 * Follows the same Store pattern as GoalStore / MetricsStore.
 */

import type Database from "better-sqlite3";

// --- Types ---

export type UserActivity = "active" | "idle" | "away";
export type MoodTrend = "improving" | "stable" | "declining";

export interface WorldModelState {
  sessionKey: string;
  userActivity: UserActivity;
  userMood: string;                // "neutral" | "positive" | "frustrated" | "negative" | "excited"
  moodTrend: MoodTrend;
  interactionCount: number;
  avgResponseSatisfaction: number; // 0-1
  lastActiveAt: number;            // unix seconds
  preferredHours: number[];        // hours-of-day (0-23), up to 8
  recentTopics: string[];          // up to 5
  activeGoalCount: number;
  pendingGoalDescriptions: string[]; // up to 3
  frequentTools: string[];         // top 3 most-used tools
  updatedAt: number;               // unix seconds
}

// --- Row type for SQLite result ---

interface WorldModelRow {
  session_key: string;
  user_activity: string;
  user_mood: string;
  mood_trend: string;
  interaction_count: number;
  avg_response_satisfaction: number;
  last_active_at: number;
  preferred_hours: string;
  recent_topics: string;
  active_goal_count: number;
  pending_goal_descriptions: string;
  frequent_tools: string;
  updated_at: number;
}

function safeJsonParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
}

export class WorldModelStore {
  private db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  /**
   * Get the world model state for a session.
   */
  get(sessionKey: string): WorldModelState | undefined {
    const row = this.db.prepare(
      "SELECT * FROM world_model_state WHERE session_key = ?",
    ).get(sessionKey) as WorldModelRow | undefined;
    return row ? this.rowToState(row) : undefined;
  }

  /**
   * Insert or replace the world model state for a session.
   */
  upsert(state: WorldModelState): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO world_model_state
        (session_key, user_activity, user_mood, mood_trend, interaction_count,
         avg_response_satisfaction, last_active_at, preferred_hours, recent_topics,
         active_goal_count, pending_goal_descriptions, frequent_tools, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      state.sessionKey,
      state.userActivity,
      state.userMood,
      state.moodTrend,
      state.interactionCount,
      state.avgResponseSatisfaction,
      state.lastActiveAt,
      JSON.stringify(state.preferredHours),
      JSON.stringify(state.recentTopics),
      state.activeGoalCount,
      JSON.stringify(state.pendingGoalDescriptions),
      JSON.stringify(state.frequentTools),
      state.updatedAt,
    );
  }

  /**
   * Get all sessions active within a time window (default: last hour).
   */
  getActive(sinceSeconds = 3600): WorldModelState[] {
    const cutoff = Math.floor(Date.now() / 1000) - sinceSeconds;
    const rows = this.db.prepare(
      "SELECT * FROM world_model_state WHERE last_active_at > ? ORDER BY last_active_at DESC",
    ).all(cutoff) as WorldModelRow[];
    return rows.map(r => this.rowToState(r));
  }

  /**
   * Get all world model states.
   */
  getAll(): WorldModelState[] {
    const rows = this.db.prepare(
      "SELECT * FROM world_model_state ORDER BY last_active_at DESC",
    ).all() as WorldModelRow[];
    return rows.map(r => this.rowToState(r));
  }

  /**
   * Delete a session's world model state.
   */
  delete(sessionKey: string): void {
    this.db.prepare("DELETE FROM world_model_state WHERE session_key = ?").run(sessionKey);
  }

  private rowToState(row: WorldModelRow): WorldModelState {
    return {
      sessionKey: row.session_key,
      userActivity: row.user_activity as UserActivity,
      userMood: row.user_mood,
      moodTrend: row.mood_trend as MoodTrend,
      interactionCount: row.interaction_count,
      avgResponseSatisfaction: row.avg_response_satisfaction,
      lastActiveAt: row.last_active_at,
      preferredHours: safeJsonParse(row.preferred_hours, []),
      recentTopics: safeJsonParse(row.recent_topics, []),
      activeGoalCount: row.active_goal_count,
      pendingGoalDescriptions: safeJsonParse(row.pending_goal_descriptions, []),
      frequentTools: safeJsonParse(row.frequent_tools, []),
      updatedAt: row.updated_at,
    };
  }
}
