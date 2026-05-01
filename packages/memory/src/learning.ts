/**
 * Learning Store — persistent learning event tracking.
 *
 * Phase 4: CRUD operations on the learning_events table. Records
 * preferences, feedback, corrections, patterns, and skill outcomes.
 * Zero extra LLM calls — all detection is heuristic.
 */

import type Database from "better-sqlite3";
import { generateId } from "@tatya/core";

// --- Types ---

export type LearningType = "preference" | "feedback" | "pattern" | "correction" | "skill_outcome";

export interface LearningEvent {
  id: string;
  type: LearningType;
  sessionKey?: string;
  description: string;
  lesson?: string;
  confidence: number;       // 0-1
  appliedCount: number;
  createdAt: number;        // unix seconds
  context: Record<string, unknown>;
}

// --- Row type for SQLite result ---

interface LearningEventRow {
  id: string;
  type: string;
  session_key: string | null;
  description: string;
  lesson: string | null;
  confidence: number;
  applied_count: number;
  created_at: number;
  context: string | null;
}

function safeJsonParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
}

export class LearningStore {
  private db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  /**
   * Record a new learning event.
   */
  record(opts: {
    type: LearningType;
    sessionKey?: string;
    description: string;
    lesson?: string;
    confidence?: number;
    context?: Record<string, unknown>;
  }): LearningEvent {
    const id = generateId();
    const now = Math.floor(Date.now() / 1000);
    const confidence = opts.confidence ?? 0.5;
    const context = opts.context ?? {};

    this.db.prepare(`
      INSERT INTO learning_events (id, type, session_key, description, lesson, confidence, applied_count, created_at, context)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
    `).run(
      id,
      opts.type,
      opts.sessionKey ?? null,
      opts.description,
      opts.lesson ?? null,
      confidence,
      now,
      JSON.stringify(context),
    );

    return {
      id,
      type: opts.type,
      sessionKey: opts.sessionKey,
      description: opts.description,
      lesson: opts.lesson,
      confidence,
      appliedCount: 0,
      createdAt: now,
      context,
    };
  }

  /**
   * Get a learning event by ID.
   */
  get(id: string): LearningEvent | undefined {
    const row = this.db.prepare("SELECT * FROM learning_events WHERE id = ?").get(id) as LearningEventRow | undefined;
    return row ? this.rowToEvent(row) : undefined;
  }

  /**
   * Get recent learning events for a session (newest first).
   */
  getRecent(sessionKey: string, limit = 10): LearningEvent[] {
    const rows = this.db.prepare(
      "SELECT * FROM learning_events WHERE session_key = ? ORDER BY created_at DESC LIMIT ?",
    ).all(sessionKey, limit) as LearningEventRow[];
    return rows.map(r => this.rowToEvent(r));
  }

  /**
   * Get learning events by type across all sessions (newest first).
   */
  getByType(type: LearningType, limit = 20): LearningEvent[] {
    const rows = this.db.prepare(
      "SELECT * FROM learning_events WHERE type = ? ORDER BY created_at DESC LIMIT ?",
    ).all(type, limit) as LearningEventRow[];
    return rows.map(r => this.rowToEvent(r));
  }

  /**
   * Get unapplied learning events (applied_count = 0, newest first).
   */
  getUnapplied(limit = 10): LearningEvent[] {
    const rows = this.db.prepare(
      "SELECT * FROM learning_events WHERE applied_count = 0 ORDER BY created_at DESC LIMIT ?",
    ).all(limit) as LearningEventRow[];
    return rows.map(r => this.rowToEvent(r));
  }

  /**
   * Increment the applied count for a learning event.
   */
  markApplied(id: string): void {
    this.db.prepare(
      "UPDATE learning_events SET applied_count = applied_count + 1 WHERE id = ?",
    ).run(id);
  }

  /**
   * Get preference-type learning events for a session with confidence > 0.5 (newest first).
   */
  getPreferences(sessionKey: string): LearningEvent[] {
    const rows = this.db.prepare(
      "SELECT * FROM learning_events WHERE session_key = ? AND type = 'preference' AND confidence > 0.5 ORDER BY created_at DESC",
    ).all(sessionKey) as LearningEventRow[];
    return rows.map(r => this.rowToEvent(r));
  }

  private rowToEvent(row: LearningEventRow): LearningEvent {
    return {
      id: row.id,
      type: row.type as LearningType,
      sessionKey: row.session_key ?? undefined,
      description: row.description,
      lesson: row.lesson ?? undefined,
      confidence: row.confidence,
      appliedCount: row.applied_count,
      createdAt: row.created_at,
      context: safeJsonParse(row.context, {}),
    };
  }
}
