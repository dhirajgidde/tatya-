/**
 * Goal Store — persistent goal tracking for cognitive architecture.
 *
 * Phase 3: CRUD operations on the goals table. Goals track user intents
 * across messages and sessions, enabling implicit planning in the LLM's
 * tool loop via goal-aware system prompts.
 */

import type Database from "better-sqlite3";
import { generateId } from "@tatya/core";

// --- Types ---

export type GoalType = "immediate" | "session" | "persistent" | "background";
export type GoalStatus = "active" | "paused" | "completed" | "failed" | "abandoned";

export interface Goal {
  id: string;
  type: GoalType;
  description: string;
  status: GoalStatus;
  priority: number;        // 0-1
  createdAt: number;       // unix seconds
  updatedAt: number;       // unix seconds
  completedAt?: number;    // unix seconds
  parentGoalId?: string;
  progress: number;        // 0-1
  blockedBy?: string[];
  context: Record<string, unknown>;
  sessionKey?: string;
  channelId?: string;
}

// --- Row type for SQLite result ---

interface GoalRow {
  id: string;
  type: string;
  description: string;
  status: string;
  priority: number;
  created_at: number;
  updated_at: number;
  completed_at: number | null;
  parent_goal_id: string | null;
  progress: number;
  blocked_by: string | null;
  context: string | null;
  session_key: string | null;
  channel_id: string | null;
}

function safeJsonParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
}

export class GoalStore {
  private db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  /**
   * Create a new goal.
   */
  create(opts: {
    type: GoalType;
    description: string;
    priority?: number;
    parentGoalId?: string;
    sessionKey?: string;
    channelId?: string;
    context?: Record<string, unknown>;
  }): Goal {
    const id = generateId();
    const now = Math.floor(Date.now() / 1000);
    const priority = opts.priority ?? 0.5;
    const context = opts.context ?? {};

    this.db.prepare(`
      INSERT INTO goals (id, type, description, status, priority, created_at, updated_at, parent_goal_id, progress, blocked_by, context, session_key, channel_id)
      VALUES (?, ?, ?, 'active', ?, ?, ?, ?, 0.0, '[]', ?, ?, ?)
    `).run(
      id,
      opts.type,
      opts.description,
      priority,
      now,
      now,
      opts.parentGoalId ?? null,
      JSON.stringify(context),
      opts.sessionKey ?? null,
      opts.channelId ?? null,
    );

    return {
      id,
      type: opts.type,
      description: opts.description,
      status: "active",
      priority,
      createdAt: now,
      updatedAt: now,
      parentGoalId: opts.parentGoalId,
      progress: 0,
      blockedBy: [],
      context,
      sessionKey: opts.sessionKey,
      channelId: opts.channelId,
    };
  }

  /**
   * Get a goal by ID.
   */
  get(id: string): Goal | undefined {
    const row = this.db.prepare("SELECT * FROM goals WHERE id = ?").get(id) as GoalRow | undefined;
    return row ? this.rowToGoal(row) : undefined;
  }

  /**
   * Get all active goals for a session (newest first).
   */
  getActive(sessionKey: string): Goal[] {
    const rows = this.db.prepare(
      "SELECT * FROM goals WHERE session_key = ? AND status = 'active' ORDER BY created_at DESC",
    ).all(sessionKey) as GoalRow[];
    return rows.map(r => this.rowToGoal(r));
  }

  /**
   * Update mutable fields on a goal.
   */
  update(id: string, updates: Partial<Pick<Goal, "type" | "description" | "status" | "priority" | "progress" | "blockedBy" | "context">>): void {
    const now = Math.floor(Date.now() / 1000);
    const sets: string[] = ["updated_at = ?"];
    const values: unknown[] = [now];

    if (updates.type !== undefined) { sets.push("type = ?"); values.push(updates.type); }
    if (updates.description !== undefined) { sets.push("description = ?"); values.push(updates.description); }
    if (updates.status !== undefined) { sets.push("status = ?"); values.push(updates.status); }
    if (updates.priority !== undefined) { sets.push("priority = ?"); values.push(updates.priority); }
    if (updates.progress !== undefined) { sets.push("progress = ?"); values.push(updates.progress); }
    if (updates.blockedBy !== undefined) { sets.push("blocked_by = ?"); values.push(JSON.stringify(updates.blockedBy)); }
    if (updates.context !== undefined) { sets.push("context = ?"); values.push(JSON.stringify(updates.context)); }

    values.push(id);
    this.db.prepare(`UPDATE goals SET ${sets.join(", ")} WHERE id = ?`).run(...values);
  }

  /**
   * Mark a goal as completed.
   */
  complete(id: string): void {
    const now = Math.floor(Date.now() / 1000);
    this.db.prepare(
      "UPDATE goals SET status = 'completed', completed_at = ?, progress = 1.0, updated_at = ? WHERE id = ?",
    ).run(now, now, id);
  }

  /**
   * Mark a goal as failed.
   */
  fail(id: string): void {
    const now = Math.floor(Date.now() / 1000);
    this.db.prepare(
      "UPDATE goals SET status = 'failed', completed_at = ?, updated_at = ? WHERE id = ?",
    ).run(now, now, id);
  }

  /**
   * Mark a goal as abandoned (e.g. stale session goal).
   */
  abandon(id: string): void {
    const now = Math.floor(Date.now() / 1000);
    this.db.prepare(
      "UPDATE goals SET status = 'abandoned', completed_at = ?, updated_at = ? WHERE id = ?",
    ).run(now, now, id);
  }

  /**
   * Get child goals of a parent goal.
   */
  getChildren(parentGoalId: string): Goal[] {
    const rows = this.db.prepare(
      "SELECT * FROM goals WHERE parent_goal_id = ? ORDER BY created_at ASC",
    ).all(parentGoalId) as GoalRow[];
    return rows.map(r => this.rowToGoal(r));
  }

  /**
   * Get recent goals for a session (all statuses, newest first).
   */
  recent(sessionKey: string, limit = 10): Goal[] {
    const rows = this.db.prepare(
      "SELECT * FROM goals WHERE session_key = ? ORDER BY created_at DESC LIMIT ?",
    ).all(sessionKey, limit) as GoalRow[];
    return rows.map(r => this.rowToGoal(r));
  }

  private rowToGoal(row: GoalRow): Goal {
    return {
      id: row.id,
      type: row.type as GoalType,
      description: row.description,
      status: row.status as GoalStatus,
      priority: row.priority,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at ?? undefined,
      parentGoalId: row.parent_goal_id ?? undefined,
      progress: row.progress,
      blockedBy: safeJsonParse(row.blocked_by, undefined),
      context: safeJsonParse(row.context, {}),
      sessionKey: row.session_key ?? undefined,
      channelId: row.channel_id ?? undefined,
    };
  }
}
