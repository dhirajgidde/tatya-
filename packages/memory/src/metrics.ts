/**
 * Metrics Store — CRUD on performance_metrics table.
 *
 * Phase 5: Records per-cycle performance data (tokens, latency,
 * confidence, satisfaction) for metacognition and dashboard display.
 * Follows the same Store pattern as GoalStore / LearningStore.
 */

import type Database from "better-sqlite3";
import { generateId } from "@tatya/core";

// --- Types ---

export interface PerformanceMetric {
  id: string;
  cycleId: string;
  sessionKey?: string;
  startedAt: number;       // unix seconds
  endedAt: number;         // unix seconds
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
  memoryRecalls: number;
  confidence?: number;
  userSatisfaction?: number;
  context: Record<string, unknown>;
}

export interface MetricAverages {
  avgConfidence: number;
  avgSatisfaction: number;
  avgTokens: number;
  avgToolCalls: number;
  avgLatencyMs: number;
  totalCycles: number;
}

// --- Row type for SQLite result ---

interface PerformanceMetricRow {
  id: string;
  cycle_id: string;
  session_key: string | null;
  started_at: number;
  ended_at: number;
  input_tokens: number;
  output_tokens: number;
  tool_calls: number;
  memory_recalls: number;
  confidence: number | null;
  user_satisfaction: number | null;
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

export class MetricsStore {
  private db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  /**
   * Record a new performance metric for a cognitive cycle.
   */
  record(opts: {
    cycleId: string;
    sessionKey?: string;
    startedAt: number;
    endedAt: number;
    inputTokens: number;
    outputTokens: number;
    toolCalls: number;
    memoryRecalls: number;
    confidence?: number;
    context?: Record<string, unknown>;
  }): PerformanceMetric {
    const id = generateId();
    const context = opts.context ?? {};

    this.db.prepare(`
      INSERT INTO performance_metrics (id, cycle_id, session_key, started_at, ended_at, input_tokens, output_tokens, tool_calls, memory_recalls, confidence, context)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      opts.cycleId,
      opts.sessionKey ?? null,
      opts.startedAt,
      opts.endedAt,
      opts.inputTokens,
      opts.outputTokens,
      opts.toolCalls,
      opts.memoryRecalls,
      opts.confidence ?? null,
      JSON.stringify(context),
    );

    return {
      id,
      cycleId: opts.cycleId,
      sessionKey: opts.sessionKey,
      startedAt: opts.startedAt,
      endedAt: opts.endedAt,
      inputTokens: opts.inputTokens,
      outputTokens: opts.outputTokens,
      toolCalls: opts.toolCalls,
      memoryRecalls: opts.memoryRecalls,
      confidence: opts.confidence,
      userSatisfaction: undefined,
      context,
    };
  }

  /**
   * Get a metric by ID.
   */
  get(id: string): PerformanceMetric | undefined {
    const row = this.db.prepare("SELECT * FROM performance_metrics WHERE id = ?").get(id) as PerformanceMetricRow | undefined;
    return row ? this.rowToMetric(row) : undefined;
  }

  /**
   * Get a metric by cycle ID.
   */
  getByCycleId(cycleId: string): PerformanceMetric | undefined {
    const row = this.db.prepare("SELECT * FROM performance_metrics WHERE cycle_id = ?").get(cycleId) as PerformanceMetricRow | undefined;
    return row ? this.rowToMetric(row) : undefined;
  }

  /**
   * Get recent metrics, optionally filtered by session key (newest first).
   */
  getRecent(sessionKey?: string, limit = 20): PerformanceMetric[] {
    if (sessionKey) {
      const rows = this.db.prepare(
        "SELECT * FROM performance_metrics WHERE session_key = ? ORDER BY ended_at DESC LIMIT ?",
      ).all(sessionKey, limit) as PerformanceMetricRow[];
      return rows.map(r => this.rowToMetric(r));
    }
    const rows = this.db.prepare(
      "SELECT * FROM performance_metrics ORDER BY ended_at DESC LIMIT ?",
    ).all(limit) as PerformanceMetricRow[];
    return rows.map(r => this.rowToMetric(r));
  }

  /**
   * Get aggregate averages over a time window.
   */
  getAverages(sessionKey?: string, windowSeconds = 3600): MetricAverages {
    const cutoff = Math.floor(Date.now() / 1000) - windowSeconds;

    const sql = sessionKey
      ? `SELECT
           AVG(confidence) as avg_confidence,
           AVG(user_satisfaction) as avg_satisfaction,
           AVG(input_tokens + output_tokens) as avg_tokens,
           AVG(tool_calls) as avg_tool_calls,
           AVG((ended_at - started_at) * 1000) as avg_latency_ms,
           COUNT(*) as total_cycles
         FROM performance_metrics
         WHERE session_key = ? AND ended_at > ?`
      : `SELECT
           AVG(confidence) as avg_confidence,
           AVG(user_satisfaction) as avg_satisfaction,
           AVG(input_tokens + output_tokens) as avg_tokens,
           AVG(tool_calls) as avg_tool_calls,
           AVG((ended_at - started_at) * 1000) as avg_latency_ms,
           COUNT(*) as total_cycles
         FROM performance_metrics
         WHERE ended_at > ?`;

    const params = sessionKey ? [sessionKey, cutoff] : [cutoff];
    const row = this.db.prepare(sql).get(...params) as Record<string, number | null>;

    return {
      avgConfidence: row.avg_confidence ?? 0,
      avgSatisfaction: row.avg_satisfaction ?? 0,
      avgTokens: row.avg_tokens ?? 0,
      avgToolCalls: row.avg_tool_calls ?? 0,
      avgLatencyMs: row.avg_latency_ms ?? 0,
      totalCycles: row.total_cycles ?? 0,
    };
  }

  /**
   * Update user satisfaction score for a cycle (retroactive feedback).
   */
  updateSatisfaction(cycleId: string, satisfaction: number): void {
    this.db.prepare(
      "UPDATE performance_metrics SET user_satisfaction = ? WHERE cycle_id = ?",
    ).run(satisfaction, cycleId);
  }

  private rowToMetric(row: PerformanceMetricRow): PerformanceMetric {
    return {
      id: row.id,
      cycleId: row.cycle_id,
      sessionKey: row.session_key ?? undefined,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      toolCalls: row.tool_calls,
      memoryRecalls: row.memory_recalls,
      confidence: row.confidence ?? undefined,
      userSatisfaction: row.user_satisfaction ?? undefined,
      context: safeJsonParse(row.context, {}),
    };
  }
}
