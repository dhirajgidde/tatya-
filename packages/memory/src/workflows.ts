/**
 * Workflow Store — persistent automation workflow tracking.
 *
 * CRUD operations on the workflows table. Workflows define
 * trigger-action automations that can be activated by cron,
 * message patterns, webhooks, or events.
 *
 * Enhanced with multi-step workflow support: step graph with
 * conditions, loops, and variable passing between steps.
 */

import type Database from "better-sqlite3";
import { generateId } from "@tatya/core";

// --- Types ---

export type TriggerType = "cron" | "message_pattern" | "webhook" | "event";

export interface Workflow {
  id: string;
  name: string;
  triggerType: TriggerType;
  triggerConfig: Record<string, unknown>;
  condition?: string;
  actions: Array<{ type: string; config: Record<string, unknown> }>;
  enabled: boolean;
  createdAt: number;
  lastTriggeredAt?: number;
  triggerCount: number;
  sessionKey?: string;
  channelId?: string;
}

export type WorkflowStepType = "action" | "condition" | "loop";

export interface WorkflowStep {
  id: string;
  workflowId: string;
  stepOrder: number;
  type: WorkflowStepType;
  /** For "action" steps: the action config (type + config) */
  action?: { type: string; config: Record<string, unknown> };
  /** For "condition" steps: JS-like expression evaluated against context */
  condition?: string;
  /** For "condition" steps: step ID to jump to if condition is true */
  onTrue?: string;
  /** For "condition" steps: step ID to jump to if condition is false */
  onFalse?: string;
  /** For "loop" steps: max iterations */
  maxIterations?: number;
  /** For "loop" steps: condition to continue looping */
  loopCondition?: string;
  /** For "loop" steps: step ID of the loop body's first step */
  loopBodyStepId?: string;
  /** Next step ID (for linear flow) */
  nextStepId?: string;
}

// --- Row types for SQLite ---

interface WorkflowRow {
  id: string;
  name: string;
  trigger_type: string;
  trigger_config: string | null;
  condition: string | null;
  actions: string | null;
  enabled: number;
  created_at: number;
  last_triggered_at: number | null;
  trigger_count: number;
  session_key: string | null;
  channel_id: string | null;
}

interface WorkflowStepRow {
  id: string;
  workflow_id: string;
  step_order: number;
  type: string;
  action: string | null;
  condition: string | null;
  on_true: string | null;
  on_false: string | null;
  max_iterations: number | null;
  loop_condition: string | null;
  loop_body_step_id: string | null;
  next_step_id: string | null;
}

function safeJsonParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
}

export class WorkflowStore {
  private db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
    this.ensureStepsTable();
  }

  /** Create the workflow_steps table if it doesn't exist (auto-migration). */
  private ensureStepsTable(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workflow_steps (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
        step_order INTEGER NOT NULL DEFAULT 0,
        type TEXT NOT NULL DEFAULT 'action',
        action TEXT,
        condition TEXT,
        on_true TEXT,
        on_false TEXT,
        max_iterations INTEGER,
        loop_condition TEXT,
        loop_body_step_id TEXT,
        next_step_id TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_workflow_steps_wf ON workflow_steps(workflow_id, step_order);
    `);
  }

  /**
   * Create a new workflow.
   */
  create(opts: {
    name: string;
    triggerType: TriggerType;
    triggerConfig?: Record<string, unknown>;
    condition?: string;
    actions: Array<{ type: string; config: Record<string, unknown> }>;
    sessionKey?: string;
    channelId?: string;
  }): Workflow {
    const id = generateId();
    const now = Math.floor(Date.now() / 1000);
    const triggerConfig = opts.triggerConfig ?? {};

    this.db.prepare(`
      INSERT INTO workflows (id, name, trigger_type, trigger_config, condition, actions, enabled, created_at, last_triggered_at, trigger_count, session_key, channel_id)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, NULL, 0, ?, ?)
    `).run(
      id,
      opts.name,
      opts.triggerType,
      JSON.stringify(triggerConfig),
      opts.condition ?? null,
      JSON.stringify(opts.actions),
      now,
      opts.sessionKey ?? null,
      opts.channelId ?? null,
    );

    return {
      id,
      name: opts.name,
      triggerType: opts.triggerType,
      triggerConfig,
      condition: opts.condition,
      actions: opts.actions,
      enabled: true,
      createdAt: now,
      triggerCount: 0,
      sessionKey: opts.sessionKey,
      channelId: opts.channelId,
    };
  }

  /**
   * Get a workflow by ID.
   */
  get(id: string): Workflow | undefined {
    const row = this.db.prepare("SELECT * FROM workflows WHERE id = ?").get(id) as WorkflowRow | undefined;
    return row ? this.rowToWorkflow(row) : undefined;
  }

  /**
   * List workflows, optionally filtered by session key.
   */
  list(sessionKey?: string): Workflow[] {
    if (sessionKey) {
      const rows = this.db.prepare(
        "SELECT * FROM workflows WHERE session_key = ? ORDER BY created_at DESC",
      ).all(sessionKey) as WorkflowRow[];
      return rows.map(r => this.rowToWorkflow(r));
    }
    const rows = this.db.prepare(
      "SELECT * FROM workflows ORDER BY created_at DESC",
    ).all() as WorkflowRow[];
    return rows.map(r => this.rowToWorkflow(r));
  }

  /**
   * Update mutable fields on a workflow.
   */
  update(id: string, updates: Partial<Pick<Workflow, "name" | "triggerType" | "triggerConfig" | "condition" | "actions" | "enabled" | "sessionKey" | "channelId">>): void {
    const sets: string[] = [];
    const values: unknown[] = [];

    if (updates.name !== undefined) { sets.push("name = ?"); values.push(updates.name); }
    if (updates.triggerType !== undefined) { sets.push("trigger_type = ?"); values.push(updates.triggerType); }
    if (updates.triggerConfig !== undefined) { sets.push("trigger_config = ?"); values.push(JSON.stringify(updates.triggerConfig)); }
    if (updates.condition !== undefined) { sets.push("condition = ?"); values.push(updates.condition); }
    if (updates.actions !== undefined) { sets.push("actions = ?"); values.push(JSON.stringify(updates.actions)); }
    if (updates.enabled !== undefined) { sets.push("enabled = ?"); values.push(updates.enabled ? 1 : 0); }
    if (updates.sessionKey !== undefined) { sets.push("session_key = ?"); values.push(updates.sessionKey); }
    if (updates.channelId !== undefined) { sets.push("channel_id = ?"); values.push(updates.channelId); }

    if (sets.length === 0) return;

    values.push(id);
    this.db.prepare(`UPDATE workflows SET ${sets.join(", ")} WHERE id = ?`).run(...values);
  }

  /**
   * Remove a workflow by ID. Returns true if a row was deleted.
   * Also removes associated steps via CASCADE.
   */
  remove(id: string): boolean {
    // Manually delete steps since SQLite CASCADE may not be enabled
    this.db.prepare("DELETE FROM workflow_steps WHERE workflow_id = ?").run(id);
    const result = this.db.prepare("DELETE FROM workflows WHERE id = ?").run(id);
    return result.changes > 0;
  }

  /**
   * Record a trigger event: increments trigger_count and sets last_triggered_at.
   */
  recordTrigger(id: string): void {
    const now = Math.floor(Date.now() / 1000);
    this.db.prepare(
      "UPDATE workflows SET trigger_count = trigger_count + 1, last_triggered_at = ? WHERE id = ?",
    ).run(now, id);
  }

  /**
   * Get all enabled workflows matching a given trigger type.
   */
  getByTriggerType(type: TriggerType): Workflow[] {
    const rows = this.db.prepare(
      "SELECT * FROM workflows WHERE trigger_type = ? AND enabled = 1 ORDER BY created_at DESC",
    ).all(type) as WorkflowRow[];
    return rows.map(r => this.rowToWorkflow(r));
  }

  // --- Step CRUD ---

  /**
   * Add a step to a workflow.
   */
  addStep(opts: {
    workflowId: string;
    type: WorkflowStepType;
    action?: { type: string; config: Record<string, unknown> };
    condition?: string;
    onTrue?: string;
    onFalse?: string;
    maxIterations?: number;
    loopCondition?: string;
    loopBodyStepId?: string;
    nextStepId?: string;
    stepOrder?: number;
  }): WorkflowStep {
    const id = generateId();

    // Auto-assign step_order if not provided
    const stepOrder = opts.stepOrder ?? this.getNextStepOrder(opts.workflowId);

    this.db.prepare(`
      INSERT INTO workflow_steps (id, workflow_id, step_order, type, action, condition, on_true, on_false, max_iterations, loop_condition, loop_body_step_id, next_step_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      opts.workflowId,
      stepOrder,
      opts.type,
      opts.action ? JSON.stringify(opts.action) : null,
      opts.condition ?? null,
      opts.onTrue ?? null,
      opts.onFalse ?? null,
      opts.maxIterations ?? null,
      opts.loopCondition ?? null,
      opts.loopBodyStepId ?? null,
      opts.nextStepId ?? null,
    );

    return {
      id,
      workflowId: opts.workflowId,
      stepOrder,
      type: opts.type,
      action: opts.action,
      condition: opts.condition,
      onTrue: opts.onTrue,
      onFalse: opts.onFalse,
      maxIterations: opts.maxIterations,
      loopCondition: opts.loopCondition,
      loopBodyStepId: opts.loopBodyStepId,
      nextStepId: opts.nextStepId,
    };
  }

  /**
   * Get all steps for a workflow, ordered by step_order.
   */
  getSteps(workflowId: string): WorkflowStep[] {
    const rows = this.db.prepare(
      "SELECT * FROM workflow_steps WHERE workflow_id = ? ORDER BY step_order ASC",
    ).all(workflowId) as WorkflowStepRow[];
    return rows.map(r => this.rowToStep(r));
  }

  /**
   * Get a single step by ID.
   */
  getStep(stepId: string): WorkflowStep | undefined {
    const row = this.db.prepare(
      "SELECT * FROM workflow_steps WHERE id = ?",
    ).get(stepId) as WorkflowStepRow | undefined;
    return row ? this.rowToStep(row) : undefined;
  }

  /**
   * Update a step.
   */
  updateStep(stepId: string, updates: Partial<Omit<WorkflowStep, "id" | "workflowId">>): void {
    const sets: string[] = [];
    const values: unknown[] = [];

    if (updates.stepOrder !== undefined) { sets.push("step_order = ?"); values.push(updates.stepOrder); }
    if (updates.type !== undefined) { sets.push("type = ?"); values.push(updates.type); }
    if (updates.action !== undefined) { sets.push("action = ?"); values.push(JSON.stringify(updates.action)); }
    if (updates.condition !== undefined) { sets.push("condition = ?"); values.push(updates.condition); }
    if (updates.onTrue !== undefined) { sets.push("on_true = ?"); values.push(updates.onTrue); }
    if (updates.onFalse !== undefined) { sets.push("on_false = ?"); values.push(updates.onFalse); }
    if (updates.maxIterations !== undefined) { sets.push("max_iterations = ?"); values.push(updates.maxIterations); }
    if (updates.loopCondition !== undefined) { sets.push("loop_condition = ?"); values.push(updates.loopCondition); }
    if (updates.loopBodyStepId !== undefined) { sets.push("loop_body_step_id = ?"); values.push(updates.loopBodyStepId); }
    if (updates.nextStepId !== undefined) { sets.push("next_step_id = ?"); values.push(updates.nextStepId); }

    if (sets.length === 0) return;

    values.push(stepId);
    this.db.prepare(`UPDATE workflow_steps SET ${sets.join(", ")} WHERE id = ?`).run(...values);
  }

  /**
   * Remove a step by ID.
   */
  removeStep(stepId: string): boolean {
    const result = this.db.prepare("DELETE FROM workflow_steps WHERE id = ?").run(stepId);
    return result.changes > 0;
  }

  // --- Helpers ---

  private getNextStepOrder(workflowId: string): number {
    const row = this.db.prepare(
      "SELECT MAX(step_order) as max_order FROM workflow_steps WHERE workflow_id = ?",
    ).get(workflowId) as { max_order: number | null } | undefined;
    return (row?.max_order ?? -1) + 1;
  }

  private rowToWorkflow(row: WorkflowRow): Workflow {
    return {
      id: row.id,
      name: row.name,
      triggerType: row.trigger_type as TriggerType,
      triggerConfig: safeJsonParse(row.trigger_config, {}),
      condition: row.condition ?? undefined,
      actions: safeJsonParse(row.actions, []),
      enabled: row.enabled === 1,
      createdAt: row.created_at,
      lastTriggeredAt: row.last_triggered_at ?? undefined,
      triggerCount: row.trigger_count,
      sessionKey: row.session_key ?? undefined,
      channelId: row.channel_id ?? undefined,
    };
  }

  private rowToStep(row: WorkflowStepRow): WorkflowStep {
    return {
      id: row.id,
      workflowId: row.workflow_id,
      stepOrder: row.step_order,
      type: row.type as WorkflowStepType,
      action: safeJsonParse(row.action, undefined),
      condition: row.condition ?? undefined,
      onTrue: row.on_true ?? undefined,
      onFalse: row.on_false ?? undefined,
      maxIterations: row.max_iterations ?? undefined,
      loopCondition: row.loop_condition ?? undefined,
      loopBodyStepId: row.loop_body_step_id ?? undefined,
      nextStepId: row.next_step_id ?? undefined,
    };
  }
}
