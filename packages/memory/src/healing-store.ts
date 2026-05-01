/**
 * Healing Store — self-healing event tracking for error recovery.
 *
 * Records error events, proposed fixes, and their outcomes. Supports
 * approval workflows where fixes can be approved/denied before
 * application, and tracks whether applied fixes were successful
 * or needed to be rolled back.
 */

import type Database from "better-sqlite3";
import { generateId } from "@tatya/core";

// --- Types ---

export type FixStrategy = "retry" | "modify_args" | "skip" | "alternative_tool";

export interface HealingEvent {
  id: string;
  errorType: string;
  errorMessage: string;
  errorContext: Record<string, unknown>;
  proposedFix: string;
  fixStrategy: FixStrategy;
  approved?: boolean;
  applied: boolean;
  rolledBack: boolean;
  success?: boolean;
  sessionKey?: string;
  channelId?: string;
  createdAt: number;
  resolvedAt?: number;
}

// --- Row type for SQLite result ---

interface HealingEventRow {
  id: string;
  error_type: string;
  error_message: string;
  error_context: string | null;
  proposed_fix: string;
  fix_strategy: string;
  approved: number | null;
  applied: number;
  rolled_back: number;
  success: number | null;
  session_key: string | null;
  channel_id: string | null;
  created_at: number;
  resolved_at: number | null;
}

function safeJsonParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
}

export class HealingStore {
  private db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  /**
   * Create a new healing event.
   */
  create(opts: {
    errorType: string;
    errorMessage: string;
    errorContext?: Record<string, unknown>;
    proposedFix: string;
    fixStrategy?: FixStrategy;
    sessionKey?: string;
    channelId?: string;
  }): HealingEvent {
    const id = generateId();
    const now = Math.floor(Date.now() / 1000);
    const errorContext = opts.errorContext ?? {};
    const fixStrategy = opts.fixStrategy ?? "retry";

    // Truncate error context to prevent DB bloat (max ~10KB)
    let contextJson = JSON.stringify(errorContext);
    if (contextJson.length > 10_000) {
      contextJson = contextJson.slice(0, 10_000) + '..."truncated"}';
    }

    this.db.prepare(`
      INSERT INTO healing_events (id, error_type, error_message, error_context, proposed_fix, fix_strategy, approved, applied, rolled_back, success, session_key, channel_id, created_at, resolved_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL, 0, 0, NULL, ?, ?, ?, NULL)
    `).run(
      id,
      opts.errorType,
      opts.errorMessage,
      contextJson,
      opts.proposedFix,
      fixStrategy,
      opts.sessionKey ?? null,
      opts.channelId ?? null,
      now,
    );

    return {
      id,
      errorType: opts.errorType,
      errorMessage: opts.errorMessage,
      errorContext,
      proposedFix: opts.proposedFix,
      fixStrategy,
      applied: false,
      rolledBack: false,
      sessionKey: opts.sessionKey,
      channelId: opts.channelId,
      createdAt: now,
    };
  }

  /**
   * Get a healing event by ID.
   */
  get(id: string): HealingEvent | undefined {
    const row = this.db.prepare("SELECT * FROM healing_events WHERE id = ?").get(id) as HealingEventRow | undefined;
    return row ? this.rowToEvent(row) : undefined;
  }

  /**
   * Approve a pending healing event.
   */
  approve(id: string): void {
    this.db.prepare(
      "UPDATE healing_events SET approved = 1 WHERE id = ?",
    ).run(id);
  }

  /**
   * Deny a pending healing event.
   */
  deny(id: string): void {
    const now = Math.floor(Date.now() / 1000);
    this.db.prepare(
      "UPDATE healing_events SET approved = 0, resolved_at = ? WHERE id = ?",
    ).run(now, id);
  }

  /**
   * Mark a healing event as applied with a success/failure outcome.
   */
  markApplied(id: string, success: boolean): void {
    const now = Math.floor(Date.now() / 1000);
    this.db.prepare(
      "UPDATE healing_events SET applied = 1, success = ?, resolved_at = ? WHERE id = ?",
    ).run(success ? 1 : 0, now, id);
  }

  /**
   * Mark a healing event as rolled back.
   */
  markRolledBack(id: string): void {
    const now = Math.floor(Date.now() / 1000);
    this.db.prepare(
      "UPDATE healing_events SET rolled_back = 1, resolved_at = ? WHERE id = ?",
    ).run(now, id);
  }

  /**
   * Get recent healing events, optionally filtered by session key (newest first).
   */
  getRecent(sessionKey?: string, limit = 10): HealingEvent[] {
    if (sessionKey) {
      const rows = this.db.prepare(
        "SELECT * FROM healing_events WHERE session_key = ? ORDER BY created_at DESC LIMIT ?",
      ).all(sessionKey, limit) as HealingEventRow[];
      return rows.map(r => this.rowToEvent(r));
    }
    const rows = this.db.prepare(
      "SELECT * FROM healing_events ORDER BY created_at DESC LIMIT ?",
    ).all(limit) as HealingEventRow[];
    return rows.map(r => this.rowToEvent(r));
  }

  /**
   * Get pending healing events (where approved IS NULL, newest first).
   */
  getPending(): HealingEvent[] {
    const rows = this.db.prepare(
      "SELECT * FROM healing_events WHERE approved IS NULL ORDER BY created_at DESC",
    ).all() as HealingEventRow[];
    return rows.map(r => this.rowToEvent(r));
  }

  private rowToEvent(row: HealingEventRow): HealingEvent {
    return {
      id: row.id,
      errorType: row.error_type,
      errorMessage: row.error_message,
      errorContext: safeJsonParse(row.error_context, {}),
      proposedFix: row.proposed_fix,
      fixStrategy: row.fix_strategy as FixStrategy,
      approved: row.approved === null ? undefined : row.approved === 1,
      applied: row.applied === 1,
      rolledBack: row.rolled_back === 1,
      success: row.success === null ? undefined : row.success === 1,
      sessionKey: row.session_key ?? undefined,
      channelId: row.channel_id ?? undefined,
      createdAt: row.created_at,
      resolvedAt: row.resolved_at ?? undefined,
    };
  }
}
