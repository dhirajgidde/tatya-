/**
 * Task Graph Store — persistent DAG-based task execution tracking.
 *
 * Manages directed acyclic graphs of tasks (nodes) with dependency
 * edges. Supports tracking execution status, token usage, and
 * determining which nodes are ready to execute based on completed
 * dependencies.
 */

import type Database from "better-sqlite3";
import { generateId } from "@tatya/core";

// --- Types ---

export type TaskGraphStatus = "pending" | "running" | "completed" | "failed";
export type TaskNodeStatus = "pending" | "running" | "completed" | "failed" | "skipped";

export interface TaskGraph {
  id: string;
  goal: string;
  status: TaskGraphStatus;
  createdAt: number;
  completedAt?: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  sessionKey?: string;
  channelId?: string;
  result?: string;
}

export interface TaskNode {
  id: string;
  graphId: string;
  task: string;
  agentId?: string;
  model?: string;
  provider?: string;
  status: TaskNodeStatus;
  result?: string;
  error?: string;
  inputTokens: number;
  outputTokens: number;
  startedAt?: number;
  completedAt?: number;
  nodeIndex: number;
}

export interface TaskEdge {
  id: string;
  graphId: string;
  fromNodeId: string;
  toNodeId: string;
}

// --- Row types for SQLite ---

interface TaskGraphRow {
  id: string;
  goal: string;
  status: string;
  created_at: number;
  completed_at: number | null;
  total_input_tokens: number;
  total_output_tokens: number;
  session_key: string | null;
  channel_id: string | null;
  result: string | null;
}

interface TaskNodeRow {
  id: string;
  graph_id: string;
  task: string;
  agent_id: string | null;
  model: string | null;
  provider: string | null;
  status: string;
  result: string | null;
  error: string | null;
  input_tokens: number;
  output_tokens: number;
  started_at: number | null;
  completed_at: number | null;
  node_index: number;
}

interface TaskEdgeRow {
  id: string;
  graph_id: string;
  from_node_id: string;
  to_node_id: string;
}

export class TaskGraphStore {
  private db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  /**
   * Create a new task graph.
   */
  create(goal: string, sessionKey?: string, channelId?: string): TaskGraph {
    const id = generateId();
    const now = Math.floor(Date.now() / 1000);

    this.db.prepare(`
      INSERT INTO task_graphs (id, goal, status, created_at, completed_at, total_input_tokens, total_output_tokens, session_key, channel_id, result)
      VALUES (?, ?, 'pending', ?, NULL, 0, 0, ?, ?, NULL)
    `).run(id, goal, now, sessionKey ?? null, channelId ?? null);

    return {
      id,
      goal,
      status: "pending",
      createdAt: now,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      sessionKey,
      channelId,
    };
  }

  /**
   * Get a task graph by ID.
   */
  get(id: string): TaskGraph | undefined {
    const row = this.db.prepare("SELECT * FROM task_graphs WHERE id = ?").get(id) as TaskGraphRow | undefined;
    return row ? this.rowToGraph(row) : undefined;
  }

  /**
   * List task graphs, optionally filtered by session key (newest first).
   */
  list(sessionKey?: string): TaskGraph[] {
    if (sessionKey) {
      const rows = this.db.prepare(
        "SELECT * FROM task_graphs WHERE session_key = ? ORDER BY created_at DESC",
      ).all(sessionKey) as TaskGraphRow[];
      return rows.map(r => this.rowToGraph(r));
    }
    const rows = this.db.prepare(
      "SELECT * FROM task_graphs ORDER BY created_at DESC",
    ).all() as TaskGraphRow[];
    return rows.map(r => this.rowToGraph(r));
  }

  /**
   * Add a node to a task graph.
   */
  addNode(graphId: string, task: string, nodeIndex: number, opts?: { agentId?: string; model?: string; provider?: string }): TaskNode {
    const id = generateId();

    this.db.prepare(`
      INSERT INTO task_nodes (id, graph_id, task, agent_id, model, provider, status, result, error, input_tokens, output_tokens, started_at, completed_at, node_index)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, 0, 0, NULL, NULL, ?)
    `).run(
      id,
      graphId,
      task,
      opts?.agentId ?? null,
      opts?.model ?? null,
      opts?.provider ?? null,
      nodeIndex,
    );

    return {
      id,
      graphId,
      task,
      agentId: opts?.agentId,
      model: opts?.model,
      provider: opts?.provider,
      status: "pending",
      inputTokens: 0,
      outputTokens: 0,
      nodeIndex,
    };
  }

  /**
   * Add a dependency edge between two nodes in a task graph.
   */
  addEdge(graphId: string, fromNodeId: string, toNodeId: string): TaskEdge {
    const id = generateId();

    this.db.prepare(`
      INSERT INTO task_edges (id, graph_id, from_node_id, to_node_id)
      VALUES (?, ?, ?, ?)
    `).run(id, graphId, fromNodeId, toNodeId);

    return {
      id,
      graphId,
      fromNodeId,
      toNodeId,
    };
  }

  /**
   * Get all nodes in a task graph, ordered by node_index.
   */
  getNodes(graphId: string): TaskNode[] {
    const rows = this.db.prepare(
      "SELECT * FROM task_nodes WHERE graph_id = ? ORDER BY node_index ASC",
    ).all(graphId) as TaskNodeRow[];
    return rows.map(r => this.rowToNode(r));
  }

  /**
   * Get all edges in a task graph.
   */
  getEdges(graphId: string): TaskEdge[] {
    const rows = this.db.prepare(
      "SELECT * FROM task_edges WHERE graph_id = ?",
    ).all(graphId) as TaskEdgeRow[];
    return rows.map(r => this.rowToEdge(r));
  }

  /**
   * Get nodes that are ready to execute: pending nodes whose
   * incoming dependencies (fromNodeId edges) are all completed.
   */
  getReadyNodes(graphId: string): TaskNode[] {
    const edges = this.getEdges(graphId);
    const nodes = this.getNodes(graphId);

    // Build a map of nodeId -> set of dependency nodeIds
    const dependencyMap = new Map<string, Set<string>>();
    for (const edge of edges) {
      if (!dependencyMap.has(edge.toNodeId)) {
        dependencyMap.set(edge.toNodeId, new Set());
      }
      dependencyMap.get(edge.toNodeId)!.add(edge.fromNodeId);
    }

    // Build a map of nodeId -> status for quick lookup
    const statusMap = new Map<string, TaskNodeStatus>();
    for (const node of nodes) {
      statusMap.set(node.id, node.status);
    }

    // A node is ready if it is pending and all its dependencies are completed
    return nodes.filter(node => {
      if (node.status !== "pending") return false;

      const deps = dependencyMap.get(node.id);
      if (!deps || deps.size === 0) return true;

      for (const depId of deps) {
        if (statusMap.get(depId) !== "completed") return false;
      }
      return true;
    });
  }

  /**
   * Update a node's status, optionally setting result, error, and token counts.
   */
  updateNodeStatus(nodeId: string, status: TaskNodeStatus, result?: string, error?: string, tokens?: { input: number; output: number }): void {
    const now = Math.floor(Date.now() / 1000);
    const sets: string[] = ["status = ?"];
    const values: unknown[] = [status];

    if (status === "running") {
      sets.push("started_at = ?");
      values.push(now);
    }
    if (status === "completed" || status === "failed" || status === "skipped") {
      sets.push("completed_at = ?");
      values.push(now);
    }
    if (result !== undefined) {
      sets.push("result = ?");
      values.push(result);
    }
    if (error !== undefined) {
      sets.push("error = ?");
      values.push(error);
    }
    if (tokens) {
      sets.push("input_tokens = ?");
      values.push(tokens.input);
      sets.push("output_tokens = ?");
      values.push(tokens.output);
    }

    values.push(nodeId);
    this.db.prepare(`UPDATE task_nodes SET ${sets.join(", ")} WHERE id = ?`).run(...values);
  }

  /**
   * Update a graph's overall status, optionally setting a result.
   */
  updateGraphStatus(graphId: string, status: TaskGraphStatus, result?: string): void {
    const now = Math.floor(Date.now() / 1000);
    const sets: string[] = ["status = ?"];
    const values: unknown[] = [status];

    if (status === "completed" || status === "failed") {
      sets.push("completed_at = ?");
      values.push(now);
    }
    if (result !== undefined) {
      sets.push("result = ?");
      values.push(result);
    }

    values.push(graphId);
    this.db.prepare(`UPDATE task_graphs SET ${sets.join(", ")} WHERE id = ?`).run(...values);
  }

  /**
   * Add token counts to a graph's running totals.
   */
  addGraphTokens(graphId: string, input: number, output: number): void {
    this.db.prepare(
      "UPDATE task_graphs SET total_input_tokens = total_input_tokens + ?, total_output_tokens = total_output_tokens + ? WHERE id = ?",
    ).run(input, output, graphId);
  }

  // --- Private helpers ---

  private rowToGraph(row: TaskGraphRow): TaskGraph {
    return {
      id: row.id,
      goal: row.goal,
      status: row.status as TaskGraphStatus,
      createdAt: row.created_at,
      completedAt: row.completed_at ?? undefined,
      totalInputTokens: row.total_input_tokens,
      totalOutputTokens: row.total_output_tokens,
      sessionKey: row.session_key ?? undefined,
      channelId: row.channel_id ?? undefined,
      result: row.result ?? undefined,
    };
  }

  private rowToNode(row: TaskNodeRow): TaskNode {
    return {
      id: row.id,
      graphId: row.graph_id,
      task: row.task,
      agentId: row.agent_id ?? undefined,
      model: row.model ?? undefined,
      provider: row.provider ?? undefined,
      status: row.status as TaskNodeStatus,
      result: row.result ?? undefined,
      error: row.error ?? undefined,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      startedAt: row.started_at ?? undefined,
      completedAt: row.completed_at ?? undefined,
      nodeIndex: row.node_index,
    };
  }

  private rowToEdge(row: TaskEdgeRow): TaskEdge {
    return {
      id: row.id,
      graphId: row.graph_id,
      fromNodeId: row.from_node_id,
      toNodeId: row.to_node_id,
    };
  }
}
