/**
 * Procedure Store — observed tool sequence tracking.
 *
 * Phase 4: CRUD operations on the procedures table. Records tool
 * call sequences from dispatch, tracks success/failure rates,
 * and provides procedure suggestions for recurring patterns.
 * Zero extra LLM calls.
 */

import type Database from "better-sqlite3";
import { generateId } from "@tatya/core";

// --- Types ---

export interface ProcedureStep {
  toolName: string;
  isError: boolean;
}

export interface Procedure {
  id: string;
  name: string;
  description?: string;
  steps: ProcedureStep[];
  triggerPattern?: string;
  successCount: number;
  failureCount: number;
  lastUsed?: number;       // unix seconds
  avgDurationMs?: number;
  createdAt: number;
  updatedAt: number;
  source: "observed" | "taught" | "skill";
}

// --- Row type for SQLite ---

interface ProcedureRow {
  id: string;
  name: string;
  description: string | null;
  steps: string | null;
  trigger_pattern: string | null;
  success_count: number;
  failure_count: number;
  last_used: number | null;
  avg_duration_ms: number | null;
  created_at: number;
  updated_at: number;
  source: string;
}

function safeJsonParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
}

export class ProcedureStore {
  private db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  /**
   * Record a new procedure, or match existing by name and update counts.
   */
  record(opts: {
    name: string;
    description?: string;
    steps: ProcedureStep[];
    triggerPattern?: string;
    source?: "observed" | "taught" | "skill";
    durationMs?: number;
  }): Procedure {
    const now = Math.floor(Date.now() / 1000);
    const source = opts.source ?? "observed";

    // Check for existing procedure by name
    const existing = this.db.prepare(
      "SELECT * FROM procedures WHERE name = ?",
    ).get(opts.name) as ProcedureRow | undefined;

    if (existing) {
      // Determine success/failure from steps
      const hasError = opts.steps.some(s => s.isError);

      if (hasError) {
        this.db.prepare(`
          UPDATE procedures
          SET failure_count = failure_count + 1, last_used = ?, updated_at = ?
          WHERE id = ?
        `).run(now, now, existing.id);
      } else {
        // Update avg_duration_ms if provided
        let newAvg = existing.avg_duration_ms;
        if (opts.durationMs !== undefined) {
          const total = existing.success_count + existing.failure_count;
          if (existing.avg_duration_ms !== null && total > 0) {
            newAvg = (existing.avg_duration_ms * total + opts.durationMs) / (total + 1);
          } else {
            newAvg = opts.durationMs;
          }
        }

        this.db.prepare(`
          UPDATE procedures
          SET success_count = success_count + 1, last_used = ?, avg_duration_ms = ?, updated_at = ?
          WHERE id = ?
        `).run(now, newAvg, now, existing.id);
      }

      return this.rowToProcedure({
        ...existing,
        success_count: existing.success_count + (hasError ? 0 : 1),
        failure_count: existing.failure_count + (hasError ? 1 : 0),
        last_used: now,
        updated_at: now,
      });
    }

    // Insert new procedure
    const id = generateId();
    const hasError = opts.steps.some(s => s.isError);

    this.db.prepare(`
      INSERT INTO procedures (id, name, description, steps, trigger_pattern, success_count, failure_count, last_used, avg_duration_ms, created_at, updated_at, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      opts.name,
      opts.description ?? null,
      JSON.stringify(opts.steps),
      opts.triggerPattern ?? null,
      hasError ? 0 : 1,
      hasError ? 1 : 0,
      now,
      opts.durationMs ?? null,
      now,
      now,
      source,
    );

    return {
      id,
      name: opts.name,
      description: opts.description,
      steps: opts.steps,
      triggerPattern: opts.triggerPattern,
      successCount: hasError ? 0 : 1,
      failureCount: hasError ? 1 : 0,
      lastUsed: now,
      avgDurationMs: opts.durationMs,
      createdAt: now,
      updatedAt: now,
      source,
    };
  }

  /**
   * Get a procedure by ID.
   */
  get(id: string): Procedure | undefined {
    const row = this.db.prepare("SELECT * FROM procedures WHERE id = ?").get(id) as ProcedureRow | undefined;
    return row ? this.rowToProcedure(row) : undefined;
  }

  /**
   * Find a procedure by name.
   */
  findByName(name: string): Procedure | undefined {
    const row = this.db.prepare("SELECT * FROM procedures WHERE name = ?").get(name) as ProcedureRow | undefined;
    return row ? this.rowToProcedure(row) : undefined;
  }

  /**
   * Find procedures whose trigger_pattern matches the input text (SQL LIKE).
   */
  findByTrigger(text: string): Procedure[] {
    // Find procedures where the text matches the trigger_pattern
    const rows = this.db.prepare(
      "SELECT * FROM procedures WHERE trigger_pattern IS NOT NULL AND ? LIKE '%' || trigger_pattern || '%'",
    ).all(text) as ProcedureRow[];
    return rows.map(r => this.rowToProcedure(r));
  }

  /**
   * Record a successful execution. Increments success_count, updates last_used and avg_duration_ms.
   */
  recordSuccess(id: string, durationMs?: number): void {
    const now = Math.floor(Date.now() / 1000);

    if (durationMs !== undefined) {
      const row = this.db.prepare("SELECT success_count, failure_count, avg_duration_ms FROM procedures WHERE id = ?").get(id) as Pick<ProcedureRow, "success_count" | "failure_count" | "avg_duration_ms"> | undefined;
      if (row) {
        const total = row.success_count + row.failure_count;
        const newAvg = row.avg_duration_ms !== null && total > 0
          ? (row.avg_duration_ms * total + durationMs) / (total + 1)
          : durationMs;
        this.db.prepare(
          "UPDATE procedures SET success_count = success_count + 1, last_used = ?, avg_duration_ms = ?, updated_at = ? WHERE id = ?",
        ).run(now, newAvg, now, id);
        return;
      }
    }

    this.db.prepare(
      "UPDATE procedures SET success_count = success_count + 1, last_used = ?, updated_at = ? WHERE id = ?",
    ).run(now, now, id);
  }

  /**
   * Record a failed execution. Increments failure_count, updates last_used.
   */
  recordFailure(id: string): void {
    const now = Math.floor(Date.now() / 1000);
    this.db.prepare(
      "UPDATE procedures SET failure_count = failure_count + 1, last_used = ?, updated_at = ? WHERE id = ?",
    ).run(now, now, id);
  }

  /**
   * Get frequently used procedures (by total usage count, desc).
   */
  getFrequent(limit = 5): Procedure[] {
    const rows = this.db.prepare(
      "SELECT * FROM procedures ORDER BY (success_count + failure_count) DESC LIMIT ?",
    ).all(limit) as ProcedureRow[];
    return rows.map(r => this.rowToProcedure(r));
  }

  /**
   * Get reliable procedures (by success rate, desc). Requires min 3 total uses.
   */
  getReliable(limit = 5): Procedure[] {
    const rows = this.db.prepare(`
      SELECT * FROM procedures
      WHERE (success_count + failure_count) >= 3
      ORDER BY CAST(success_count AS REAL) / (success_count + failure_count) DESC
      LIMIT ?
    `).all(limit) as ProcedureRow[];
    return rows.map(r => this.rowToProcedure(r));
  }

  private rowToProcedure(row: ProcedureRow): Procedure {
    return {
      id: row.id,
      name: row.name,
      description: row.description ?? undefined,
      steps: safeJsonParse(row.steps, []),
      triggerPattern: row.trigger_pattern ?? undefined,
      successCount: row.success_count,
      failureCount: row.failure_count,
      lastUsed: row.last_used ?? undefined,
      avgDurationMs: row.avg_duration_ms ?? undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      source: row.source as "observed" | "taught" | "skill",
    };
  }
}
