/**
 * Agent Thread Store — persistent background agent thread tracking.
 *
 * Manages long-running agent threads that can be scheduled, paused,
 * resumed, and completed. Tracks run counts, token usage, checkpoints,
 * and error counts for autonomous agent execution.
 */

import type Database from "better-sqlite3";
import { generateId } from "@tatya/core";

// --- Types ---

export type ThreadStatus = "active" | "paused" | "completed" | "failed";

export interface AgentThread {
  id: string;
  name: string;
  task: string;
  status: ThreadStatus;
  agentId?: string;
  channelId: string;
  toRecipient: string;
  checkpointData: Record<string, unknown>;
  lastRunAt?: number;
  nextRunAt?: number;
  schedule?: string;
  createdAt: number;
  runCount: number;
  totalTokens: number;
  lastResult?: string;
  errorCount: number;
  maxRuns?: number;
}

// --- Row type for SQLite result ---

interface AgentThreadRow {
  id: string;
  name: string;
  task: string;
  status: string;
  agent_id: string | null;
  channel_id: string;
  to_recipient: string;
  checkpoint_data: string | null;
  last_run_at: number | null;
  next_run_at: number | null;
  schedule: string | null;
  created_at: number;
  run_count: number;
  total_tokens: number;
  last_result: string | null;
  error_count: number;
  max_runs: number | null;
}

function safeJsonParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
}

export class AgentThreadStore {
  private db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  /**
   * Create a new agent thread.
   */
  create(opts: {
    name: string;
    task: string;
    channelId: string;
    toRecipient: string;
    agentId?: string;
    schedule?: string;
    maxRuns?: number;
  }): AgentThread {
    const id = generateId();
    const now = Math.floor(Date.now() / 1000);

    this.db.prepare(`
      INSERT INTO agent_threads (id, name, task, status, agent_id, channel_id, to_recipient, checkpoint_data, last_run_at, next_run_at, schedule, created_at, run_count, total_tokens, last_result, error_count, max_runs)
      VALUES (?, ?, ?, 'active', ?, ?, ?, '{}', NULL, NULL, ?, ?, 0, 0, NULL, 0, ?)
    `).run(
      id,
      opts.name,
      opts.task,
      opts.agentId ?? null,
      opts.channelId,
      opts.toRecipient,
      opts.schedule ?? null,
      now,
      opts.maxRuns ?? null,
    );

    return {
      id,
      name: opts.name,
      task: opts.task,
      status: "active",
      agentId: opts.agentId,
      channelId: opts.channelId,
      toRecipient: opts.toRecipient,
      checkpointData: {},
      schedule: opts.schedule,
      createdAt: now,
      runCount: 0,
      totalTokens: 0,
      errorCount: 0,
      maxRuns: opts.maxRuns,
    };
  }

  /**
   * Get a thread by ID.
   */
  get(id: string): AgentThread | undefined {
    const row = this.db.prepare("SELECT * FROM agent_threads WHERE id = ?").get(id) as AgentThreadRow | undefined;
    return row ? this.rowToThread(row) : undefined;
  }

  /**
   * Get all active threads.
   */
  getActive(): AgentThread[] {
    const rows = this.db.prepare(
      "SELECT * FROM agent_threads WHERE status = 'active' ORDER BY created_at DESC",
    ).all() as AgentThreadRow[];
    return rows.map(r => this.rowToThread(r));
  }

  /**
   * Get all active threads for a specific recipient.
   */
  getActiveByRecipient(toRecipient: string): AgentThread[] {
    const rows = this.db.prepare(
      "SELECT * FROM agent_threads WHERE status = 'active' AND to_recipient = ? ORDER BY created_at DESC",
    ).all(toRecipient) as AgentThreadRow[];
    return rows.map(r => this.rowToThread(r));
  }

  /**
   * List all threads (newest first).
   */
  list(): AgentThread[] {
    const rows = this.db.prepare(
      "SELECT * FROM agent_threads ORDER BY created_at DESC",
    ).all() as AgentThreadRow[];
    return rows.map(r => this.rowToThread(r));
  }

  /**
   * Update the checkpoint data for a thread.
   */
  updateCheckpoint(id: string, data: Record<string, unknown>): void {
    this.db.prepare(
      "UPDATE agent_threads SET checkpoint_data = ? WHERE id = ?",
    ).run(JSON.stringify(data), id);
  }

  /**
   * Record a completed run: increment run_count and total_tokens,
   * set last_run_at and last_result, compute next_run_at if scheduled.
   */
  recordRun(id: string, result: string, tokens: number): void {
    const now = Math.floor(Date.now() / 1000);

    // Get current thread to check schedule
    const row = this.db.prepare("SELECT schedule FROM agent_threads WHERE id = ?").get(id) as Pick<AgentThreadRow, "schedule"> | undefined;

    let nextRunAt: number | null = null;
    if (row?.schedule) {
      // Simple schedule parsing: assume schedule is interval in seconds for simplicity
      // More complex cron parsing would be handled by the cron package
      const intervalMatch = row.schedule.match(/^(\d+)s?$/);
      if (intervalMatch) {
        nextRunAt = now + parseInt(intervalMatch[1], 10);
      }
    }

    this.db.prepare(`
      UPDATE agent_threads
      SET run_count = run_count + 1, total_tokens = total_tokens + ?, last_run_at = ?, last_result = ?, next_run_at = ?
      WHERE id = ?
    `).run(tokens, now, result, nextRunAt, id);
  }

  /**
   * Record an error: increment error_count.
   */
  recordError(id: string, error: string): void {
    this.db.prepare(
      "UPDATE agent_threads SET error_count = error_count + 1, last_result = ? WHERE id = ?",
    ).run(error, id);
  }

  /**
   * Pause a thread (set status to 'paused').
   */
  stop(id: string): void {
    this.db.prepare(
      "UPDATE agent_threads SET status = 'paused' WHERE id = ?",
    ).run(id);
  }

  /**
   * Resume a paused thread (set status to 'active').
   */
  resume(id: string): void {
    this.db.prepare(
      "UPDATE agent_threads SET status = 'active' WHERE id = ?",
    ).run(id);
  }

  /**
   * Mark a thread as completed.
   */
  complete(id: string): void {
    this.db.prepare(
      "UPDATE agent_threads SET status = 'completed' WHERE id = ?",
    ).run(id);
  }

  /**
   * Mark a thread as failed.
   */
  fail(id: string): void {
    this.db.prepare(
      "UPDATE agent_threads SET status = 'failed' WHERE id = ?",
    ).run(id);
  }

  private rowToThread(row: AgentThreadRow): AgentThread {
    return {
      id: row.id,
      name: row.name,
      task: row.task,
      status: row.status as ThreadStatus,
      agentId: row.agent_id ?? undefined,
      channelId: row.channel_id,
      toRecipient: row.to_recipient,
      checkpointData: safeJsonParse(row.checkpoint_data, {}),
      lastRunAt: row.last_run_at ?? undefined,
      nextRunAt: row.next_run_at ?? undefined,
      schedule: row.schedule ?? undefined,
      createdAt: row.created_at,
      runCount: row.run_count,
      totalTokens: row.total_tokens,
      lastResult: row.last_result ?? undefined,
      errorCount: row.error_count,
      maxRuns: row.max_runs ?? undefined,
    };
  }
}
