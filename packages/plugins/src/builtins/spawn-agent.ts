import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { chunkText } from "@tatya/core";
import type { PluginDefinition, PluginContext, InboundMessage } from "@tatya/core";

export interface SpawnAgentOptions {
  dispatchFn: (msg: InboundMessage) => Promise<string | void>;
  channelSender: (channelId: string, to: string, message: string) => Promise<void>;
  maxConcurrent?: number;
  maxDepth?: number;
  defaultTimeoutSeconds?: number;
  storePath?: string;
  fallbackChannelId?: string;
  fallbackTo?: string;
}

interface SpawnedTask {
  id: string;
  task: string;
  channelId: string;
  to: string;
  agentId?: string;
  status: "running" | "completed" | "failed";
  startedAt: number;
  completedAt?: number;
  result?: string;
  error?: string;
  depth: number;
  model?: string;
  provider?: string;
}

const NOTIFY_RETRIES = 3;

/**
 * Extract the real user ID from potentially nested synthetic agent IDs.
 * "123456789" → "123456789"
 * "agent:raya:123456789" → "123456789"
 * "agent:dagadu:agent:raya:123456789" → "123456789"
 */
function extractRealUserId(from: string): string {
  let id = from;
  while (id.startsWith("agent:")) {
    const rest = id.slice(6); // Remove "agent:"
    const colonIdx = rest.indexOf(":");
    if (colonIdx === -1) break;
    id = rest.slice(colonIdx + 1);
  }
  return id;
}

const tasks = new Map<string, SpawnedTask>();

/** Get a summary of all tasks — used by heartbeat status providers. */
export function getTaskSummary(): { running: number; completed: number; failed: number; total: number } {
  let running = 0;
  let completed = 0;
  let failed = 0;
  for (const t of tasks.values()) {
    if (t.status === "running") running++;
    else if (t.status === "completed") completed++;
    else if (t.status === "failed") failed++;
  }
  return { running, completed, failed, total: tasks.size };
}

// --- Persistence helpers (Fix 6) ---

function loadTasks(path: string): void {
  if (!existsSync(path)) return;
  try {
    const data = JSON.parse(readFileSync(path, "utf-8")) as SpawnedTask[];
    for (const t of data) tasks.set(t.id, t);
  } catch { /* ignore corrupt file */ }
}

function saveTasks(path: string): void {
  const dir = dirname(path);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const serializable = [...tasks.values()].map(t => ({
    ...t,
    result: t.result ? t.result.slice(0, 500) : undefined,
  }));
  writeFileSync(path, JSON.stringify(serializable, null, 2));
}

export function createSpawnAgentPlugin(options: SpawnAgentOptions): PluginDefinition {
  const maxConcurrent = options.maxConcurrent ?? 3;
  const maxDepth = options.maxDepth ?? 3;
  const defaultTimeoutSeconds = options.defaultTimeoutSeconds ?? 120;
  const storePath = options.storePath;

  function getRunningCount(): number {
    let count = 0;
    for (const t of tasks.values()) {
      if (t.status === "running") count++;
    }
    return count;
  }

  /** Persist task state to disk if storePath is configured. */
  function persist(): void {
    if (storePath) saveTasks(storePath);
  }

  /** Deliver a message with retry + backoff. Returns true if delivered. */
  async function deliverWithRetry(
    channelId: string,
    to: string,
    message: string,
    logger: PluginContext["logger"],
    taskId: string,
    label: string,
  ): Promise<boolean> {
    for (let attempt = 0; attempt < NOTIFY_RETRIES; attempt++) {
      try {
        await options.channelSender(channelId, to, message);
        return true;
      } catch (err) {
        logger.warn({ taskId, attempt, err }, `${label} delivery failed`);
        if (attempt < NOTIFY_RETRIES - 1) {
          await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
        }
      }
    }
    // Primary exhausted — try fallback (Fix 8)
    if (options.fallbackChannelId && options.fallbackTo) {
      try {
        await options.channelSender(options.fallbackChannelId, options.fallbackTo, message);
        logger.info({ taskId }, `${label} delivered via fallback channel`);
        return true;
      } catch (err) {
        logger.error({ taskId, err }, `${label} fallback delivery also failed`);
      }
    }
    logger.error({ taskId }, `All ${label} delivery attempts exhausted`);
    return false;
  }

  return {
    id: "tatya-spawn-agent",
    name: "Spawn Agent",

    async activate(ctx: PluginContext) {
      // Fix 6: Load persisted tasks on startup
      if (storePath) {
        loadTasks(storePath);
        const loaded = tasks.size;
        if (loaded > 0) {
          ctx.logger.info({ loaded, storePath }, "Loaded persisted spawn tasks");
          // Mark stale "running" tasks as failed — they were from a previous process
          let staleCount = 0;
          for (const [, task] of tasks) {
            if (task.status === "running") {
              task.status = "failed";
              task.error = "Process restarted while task was running";
              task.completedAt = Date.now();
              staleCount++;
            }
          }
          if (staleCount > 0) {
            persist();
            ctx.logger.warn({ staleCount }, "Marked stale running tasks as failed (from previous process)");
          }
        }
      }

      // spawn_agent
      ctx.registerTool(
        "spawn_agent",
        `Spawn an independent background task that runs asynchronously and delivers results to the user.

CRITICAL — Writing good task descriptions:
The spawned agent (e.g. dagadu) runs in a SEPARATE session with NO access to your current conversation. The 'task' field is the ONLY instruction it receives. You MUST write self-contained, detailed instructions that include:
1. WHAT to do — specific, actionable steps (not vague like "look into this")
2. WHY — what the user originally asked for and the goal
3. CONTEXT — any relevant details, URLs, names, numbers, or constraints from the conversation
4. OUTPUT FORMAT — what the result should look like (summary, list, analysis, etc.)

BAD:  "research llm models"
GOOD: "Research the latest Gemini model family. Find: release dates, key capabilities, pricing, and benchmark comparisons vs GPT-4o. The user wants a concise comparison table. Check ai.google.dev and recent tech news."

Use the 'context' field to pass the user's original message or relevant conversation background.
Use agentId 'dagadu' for background work. Supports timeout, model/provider override, and spawn depth limiting.`,
        {
          type: "object",
          properties: {
            task: { type: "string", description: "Detailed, self-contained instructions for the spawned agent. Must include all context needed — the agent cannot see your conversation." },
            context: { type: "string", description: "Background context: the user's original message, relevant conversation history, or any details the agent needs to understand the task fully." },
            channelId: { type: "string", description: "Channel to deliver results via (e.g. telegram)" },
            to: { type: "string", description: "Recipient identifier for result delivery" },
            agentId: { type: "string", description: "Target a specific agent by ID. Use 'dagadu' for background work." },
            timeout_seconds: { type: "string", description: "Timeout in seconds (default: 120, max: 600)" },
            model: { type: "string", description: "Override the LLM model for this spawned task (e.g. 'gemini-2.5-flash')" },
            provider: { type: "string", description: "Override the LLM provider for this spawned task (e.g. 'gemini', 'groq', 'openai')" },
          },
          required: ["task", "channelId", "to"],
        },
        async (args) => {
          const task = args.task as string | undefined;
          if (!task || !task.trim()) {
            throw new Error("spawn_agent requires a non-empty 'task' parameter.");
          }
          const context = args.context as string | undefined;
          const channelId = (args._msgChannelId as string) || (args.channelId as string);
          // Extract real user ID — nested spawns have synthetic IDs like "agent:dagadu:agent:raya:123456789"
          const rawTo = (args._msgFrom as string) || (args.to as string);
          const to = extractRealUserId(rawTo);
          const agentId = args.agentId as string | undefined;

          // Depth limit — prevent recursive spawn bombs
          const currentDepth = typeof args._spawnDepth === "number" ? args._spawnDepth : 0;
          if (currentDepth >= maxDepth) {
            throw new Error(`Spawn depth limit reached (${maxDepth}). Cannot spawn further sub-agents.`);
          }

          // Timeout — configurable per-spawn, clamped to [10, 600]
          const requestedTimeout = args.timeout_seconds ? parseInt(String(args.timeout_seconds), 10) : defaultTimeoutSeconds;
          const timeoutSeconds = Math.min(600, Math.max(10, isNaN(requestedTimeout) ? defaultTimeoutSeconds : requestedTimeout));
          const timeoutMs = timeoutSeconds * 1000;

          // Model/provider override
          const modelOverride = args.model as string | undefined;
          const providerOverride = args.provider as string | undefined;

          if (getRunningCount() >= maxConcurrent) {
            throw new Error(`Maximum concurrent tasks reached (${maxConcurrent}). Wait for a task to complete or increase spawn.maxConcurrent.`);
          }

          const taskId = randomUUID().slice(0, 8);
          const entry: SpawnedTask = {
            id: taskId,
            task,
            channelId,
            to,
            agentId,
            status: "running",
            startedAt: Date.now(),
            depth: currentDepth + 1,
            model: modelOverride,
            provider: providerOverride,
          };
          tasks.set(taskId, entry);
          persist();

          // Fix 2: Startup notification (fire-and-forget)
          options.channelSender(channelId, to,
            `[Task ${taskId}] Started: ${task.slice(0, 150)}`
          ).catch(() => {});

          // Fire and forget — runs in background with timeout and retry
          (async () => {
            // Fix 5: Progress heartbeat — every 60s while running
            const progressInterval = setInterval(async () => {
              const elapsed = Math.round((Date.now() - entry.startedAt) / 1000);
              try {
                await options.channelSender(channelId, to,
                  `[Task ${taskId}] Still working... (${elapsed}s elapsed)`);
              } catch { /* ignore */ }
            }, 60_000);

            try {
              // Build the full task text — include context so the agent has full background
              let fullTaskText = context
                ? `<context>\n${context}\n</context>\n\n<task>\n${task}\n</task>`
                : task;

              // When spawning Dagadu, remind the agent of coding capabilities
              if (agentId === "dagadu") {
                fullTaskText += "\n\n<capabilities>You have access to claw_code (full coding agent), claw_code_read (read-only), run_shell, read_file, write_file, and all standard tools. Use them proactively.</capabilities>";
              }

              // Fix 7: Dedicated session key for agent-spawned tasks
              const syntheticMsg: InboundMessage = {
                id: `spawn-${taskId}`,
                channelId,
                from: agentId ? `agent:${agentId}:${to}` : to,
                text: fullTaskText,
                timestamp: Date.now(),
                metadata: {
                  source: "spawn_agent",
                  taskId,
                  spawnDepth: currentDepth + 1,
                  ...(agentId ? { requestedAgent: agentId } : {}),
                  ...(modelOverride ? { modelOverride } : {}),
                  ...(providerOverride ? { providerOverride } : {}),
                },
              };

              // Dispatch with timeout to prevent hanging tasks
              const reply = await Promise.race([
                options.dispatchFn(syntheticMsg),
                new Promise<never>((_, reject) =>
                  setTimeout(() => reject(new Error(`Spawned task timed out after ${timeoutSeconds}s`)), timeoutMs),
                ),
              ]);

              entry.status = "completed";
              entry.completedAt = Date.now();
              if (reply) entry.result = reply;
              persist();

              // Fix 1 (CRITICAL): Deliver results on success with retry + chunking (Fix 10)
              if (reply) {
                const resultChunks = chunkText(String(reply), 3800);
                for (const chunk of resultChunks) {
                  const msg = `[Task ${taskId}] Done:\n\n${chunk}`;
                  await deliverWithRetry(channelId, to, msg, ctx.logger, taskId, "Result");
                }
                // Fix 4: Delivery confirmation logging
                ctx.logger.info({ taskId, channelId, to, chunks: resultChunks.length },
                  "Task result delivered to user");
              } else {
                // No reply content — still notify completion
                await deliverWithRetry(channelId, to,
                  `[Task ${taskId}] Completed (no output).`, ctx.logger, taskId, "Completion");
              }
            } catch (err) {
              entry.status = "failed";
              entry.completedAt = Date.now();
              entry.error = (err as Error).message;
              persist();
              ctx.logger.error({ taskId, err, channelId, to, agentId, depth: entry.depth }, "Spawned task failed");

              // Fix 3: Timeout-specific notification
              const isTimeout = (err as Error).message.includes("timed out");
              const errorMsg = `${isTimeout ? "[Task " + taskId + "] Timed out" : "[Task " + taskId + "] Failed"}: ${entry.error}`;
              await deliverWithRetry(channelId, to, errorMsg, ctx.logger, taskId, "Failure");
            } finally {
              clearInterval(progressInterval);
            }
          })();

          return JSON.stringify({
            taskId,
            status: "spawned",
            task: task.slice(0, 100),
            agentId: agentId ?? "default",
            timeout: timeoutSeconds,
            depth: currentDepth + 1,
            model: modelOverride ?? "default",
            provider: providerOverride ?? "default",
          });
        },
      );

      // get_task_result
      ctx.registerTool(
        "get_task_result",
        "Get the result of a previously spawned task by ID.",
        {
          type: "object",
          properties: {
            taskId: { type: "string", description: "Task ID from spawn_agent" },
          },
          required: ["taskId"],
        },
        async (args) => {
          const taskId = args.taskId as string;
          const task = tasks.get(taskId);
          if (!task) return JSON.stringify({ error: "Task not found" });
          return JSON.stringify({
            taskId,
            status: task.status,
            agentId: task.agentId ?? "default",
            result: task.result ?? null,
            error: task.error ?? null,
            startedAt: new Date(task.startedAt).toISOString(),
            completedAt: task.completedAt ? new Date(task.completedAt).toISOString() : null,
            depth: task.depth,
          });
        },
      );

      // list_spawned_tasks
      ctx.registerTool(
        "list_spawned_tasks",
        "List all spawned background tasks and their current status.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          const result = Array.from(tasks.values()).map((t) => ({
            id: t.id,
            task: t.task.slice(0, 100),
            status: t.status,
            channelId: t.channelId,
            to: t.to,
            agentId: t.agentId,
            depth: t.depth,
            startedAt: new Date(t.startedAt).toISOString(),
            completedAt: t.completedAt ? new Date(t.completedAt).toISOString() : undefined,
            error: t.error,
          }));
          if (result.length === 0) return "No spawned tasks.";
          return JSON.stringify(result, null, 2);
        },
      );

      // Cleanup service — clear completed tasks older than 1 hour
      ctx.registerService(
        "spawn-cleanup",
        async () => {
          // Cleanup runs every 10 minutes
          const cleanup = setInterval(() => {
            const cutoff = Date.now() - 60 * 60 * 1000;
            let deleted = false;
            for (const [id, task] of tasks) {
              if (task.status !== "running" && (task.completedAt ?? 0) < cutoff) {
                tasks.delete(id);
                deleted = true;
              }
            }
            if (deleted) persist();
          }, 10 * 60 * 1000);
          (ctx as unknown as Record<string, unknown>).__spawnCleanupInterval = cleanup;
        },
        async () => {
          const cleanup = (ctx as unknown as Record<string, unknown>).__spawnCleanupInterval as ReturnType<typeof setInterval> | undefined;
          if (cleanup) clearInterval(cleanup);
        },
      );

      ctx.logger.info("3 spawn agent tools registered (enhanced: timeout, depth limit, model override, result delivery, persistence)");
    },
  };
}
