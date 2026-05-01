import type { PluginDefinition, PluginContext, InboundMessage } from "@tatya/core";
import type { AgentThreadStore } from "@tatya/memory";

export interface PersistentThreadsPluginOptions {
  threadStore: AgentThreadStore;
  cronService?: {
    add(name: string, pattern: string, handler: string, meta?: Record<string, string>): { id: string };
    remove(id: string): boolean;
  };
  dispatchFn: (msg: InboundMessage) => Promise<string | void>;
  channelSender: (channelId: string, to: string, message: string) => Promise<void>;
  maxConcurrent?: number;
  maxTokensPerExecution?: number;
  maxActivePerUser?: number;
  maxRunsCap?: number;
  onThreadExecutor?: (executor: (threadId: string) => Promise<void>) => void;
}

const EXECUTION_TIMEOUT_MS = 120_000; // 2 minute timeout per execution

export function createPersistentThreadsPlugin(options: PersistentThreadsPluginOptions): PluginDefinition {
  const { threadStore, dispatchFn, channelSender } = options;
  const maxConcurrent = options.maxConcurrent ?? 3;
  const maxTokensPerExecution = options.maxTokensPerExecution ?? 50_000;
  const cronIds = new Map<string, string>(); // threadId → cronJobId
  let runningCount = 0;

  async function executeThread(threadId: string, logger: PluginContext["logger"]): Promise<void> {
    const thread = threadStore.get(threadId);
    if (!thread) {
      logger.warn({ threadId }, "Thread not found for execution");
      return;
    }

    if (thread.status !== "active") {
      logger.info({ threadId, status: thread.status }, "Skipping execution of non-active thread");
      return;
    }

    if (runningCount >= maxConcurrent) {
      logger.warn({ threadId, runningCount, maxConcurrent }, "Max concurrent thread executions reached, skipping");
      return;
    }

    // Enforce cumulative token budget per thread
    if (thread.totalTokens >= maxTokensPerExecution) {
      logger.warn({ threadId, totalTokens: thread.totalTokens, maxTokensPerExecution }, "Thread exceeded token budget, auto-completing");
      threadStore.complete(threadId);

      const cronJobId = cronIds.get(threadId);
      if (cronJobId && options.cronService) {
        options.cronService.remove(cronJobId);
        cronIds.delete(threadId);
      }

      if (thread.channelId && thread.toRecipient) {
        try {
          await channelSender(thread.channelId, thread.toRecipient, `[Thread: ${thread.name}] Auto-completed — token budget exhausted (${thread.totalTokens.toLocaleString()} tokens used, limit: ${maxTokensPerExecution.toLocaleString()}).`);
        } catch {
          // Best effort notification
        }
      }
      return;
    }

    runningCount++;

    try {
      // Load checkpoint context from thread data
      const checkpointContext = thread.runCount > 0
        ? `\n\nPrevious execution context:\n${thread.checkpointData.summary ?? ""}\nRun count: ${thread.runCount}\nLast result: ${thread.lastResult ?? "none"}`
        : "";

      const channelId = thread.channelId ?? "system";
      const from = thread.toRecipient ?? "persistent-thread";

      const threadContext = `\n\n[Thread ID: ${threadId}] If the monitoring condition is met, call complete_thread with id="${threadId}".`;

      const syntheticMsg: InboundMessage = {
        id: `thread-${threadId}-${Date.now()}`,
        channelId,
        from,
        text: `${thread.task}${checkpointContext}${threadContext}`,
        timestamp: Date.now(),
        metadata: {
          source: "persistent_thread",
          threadId,
          runCount: thread.runCount,
        },
      };

      // Dispatch with timeout
      const reply = await Promise.race([
        dispatchFn(syntheticMsg),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`Thread execution timed out after ${EXECUTION_TIMEOUT_MS / 1000}s`)), EXECUTION_TIMEOUT_MS),
        ),
      ]);

      const result = reply ?? "Completed (no output)";

      // Estimate token usage from input + output lengths (rough: ~4 chars per token)
      const inputLen = syntheticMsg.text.length;
      const outputLen = typeof result === "string" ? result.length : String(result).length;
      const estimatedTokens = Math.ceil((inputLen + outputLen) / 4);

      // Record the run
      threadStore.recordRun(threadId, typeof result === "string" ? result : String(result), estimatedTokens);

      // Update checkpoint
      threadStore.updateCheckpoint(threadId, {
        lastResult: typeof result === "string" ? result.slice(0, 2000) : String(result).slice(0, 2000),
        runCount: thread.runCount + 1,
        lastRunAt: Date.now(),
      });

      // Send result to user if channel info is available
      if (thread.channelId && thread.toRecipient) {
        const truncatedResult = typeof result === "string" ? result.slice(0, 3000) : String(result).slice(0, 3000);
        try {
          await channelSender(thread.channelId, thread.toRecipient, `[Thread: ${thread.name}]\n${truncatedResult}`);
        } catch (sendErr) {
          logger.error({ err: sendErr, threadId }, "Failed to deliver thread result to user");

          // Fallback delivery for ephemeral channels (webchat/voice)
          const fallbackChannelId = thread.checkpointData.fallbackChannelId as string | undefined;
          const fallbackTo = thread.checkpointData.fallbackTo as string | undefined;
          if (fallbackChannelId && fallbackTo) {
            try {
              await channelSender(fallbackChannelId, fallbackTo, `[Thread: ${thread.name}]\n${truncatedResult}`);
              logger.info({ threadId, fallbackChannelId, fallbackTo }, "Thread result delivered via fallback channel");
            } catch (fallbackErr) {
              logger.error({ err: fallbackErr, threadId }, "Fallback delivery also failed");
            }
          }
        }
      }

      // Check if maxRuns reached
      const updatedThread = threadStore.get(threadId);
      if (thread.maxRuns && updatedThread && updatedThread.runCount >= thread.maxRuns) {
        logger.info({ threadId, runCount: updatedThread.runCount, maxRuns: thread.maxRuns }, "Thread reached max runs, completing");
        threadStore.complete(threadId);

        // Remove cron
        const cronJobId = cronIds.get(threadId);
        if (cronJobId && options.cronService) {
          options.cronService.remove(cronJobId);
          cronIds.delete(threadId);
        }

        if (thread.channelId && thread.toRecipient) {
          try {
            await channelSender(thread.channelId, thread.toRecipient, `[Thread: ${thread.name}] Completed after ${updatedThread.runCount} runs.`);
          } catch {
            // Best effort notification
          }
        }
      }

      logger.info({ threadId, name: thread.name }, "Thread execution completed");
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      logger.error({ err, threadId }, "Thread execution failed");

      threadStore.recordError(threadId, errMsg);

      // Auto-fail after 5 consecutive errors
      const updatedAfterError = threadStore.get(threadId);
      if (updatedAfterError && updatedAfterError.errorCount >= 5) {
        logger.warn({ threadId, errorCount: updatedAfterError.errorCount }, "Thread auto-failed after 5 consecutive errors");
        threadStore.fail(threadId);

        const cronJobId = cronIds.get(threadId);
        if (cronJobId && options.cronService) {
          options.cronService.remove(cronJobId);
          cronIds.delete(threadId);
        }

        if (thread.channelId && thread.toRecipient) {
          try {
            await channelSender(thread.channelId, thread.toRecipient, `[Thread: ${thread.name}] Auto-failed after ${updatedAfterError.errorCount} consecutive errors. Last error: ${errMsg}`);
          } catch {
            // Best effort notification
          }
        }
      }
    } finally {
      runningCount--;
    }
  }

  function registerCronForThread(
    threadId: string,
    threadName: string,
    schedule: string,
    logger: PluginContext["logger"],
  ): void {
    if (!options.cronService) return;

    try {
      const job = options.cronService.add(
        `thread-${threadId}`,
        schedule,
        `persistent-thread:${threadId}`,
        { threadId },
      );
      cronIds.set(threadId, job.id);
      logger.info({ threadId, threadName, schedule, cronJobId: job.id }, "Cron registered for thread");
    } catch (err) {
      logger.error({ err, threadId, schedule }, "Failed to register cron for thread");
    }
  }

  return {
    id: "tatya-persistent-threads",
    name: "Persistent Threads",

    async activate(ctx: PluginContext) {
      // Crash recovery: re-register crons for all active threads with schedules
      try {
        const allThreads = threadStore.list();
        for (const thread of allThreads) {
          if (thread.status === "active" && thread.schedule) {
            registerCronForThread(thread.id, thread.name, thread.schedule, ctx.logger);
          }
        }
        const recoveredCount = cronIds.size;
        if (recoveredCount > 0) {
          ctx.logger.info({ recoveredCount }, "Restored cron schedules for active threads");
        }
      } catch (err) {
        ctx.logger.error({ err }, "Failed to recover thread cron schedules");
      }

      // create_thread
      const maxActivePerUser = options.maxActivePerUser ?? 5;
      const maxRunsCap = options.maxRunsCap ?? 200;

      ctx.registerTool(
        "create_thread",
        "Create a persistent background thread that runs a task repeatedly on a schedule or on-demand. Threads maintain state across executions via checkpoints. Each execution goes through the full LLM pipeline with tools. Use complete_thread from within execution to signal condition met.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Thread name" },
            task: { type: "string", description: "Task description / instructions for the thread" },
            channel_id: { type: "string", description: "Channel to deliver results via. Defaults to the current channel." },
            to: { type: "string", description: "Recipient identifier. Defaults to the current user." },
            schedule: { type: "string", description: "Cron schedule pattern (e.g. '0 9 * * *' for daily at 9am). If omitted, thread runs on-demand only." },
            max_runs: { type: "string", description: "Maximum number of runs before auto-completing. Scheduled threads default to 50, unscheduled to 1. Max 200." },
            fallback_channel_id: { type: "string", description: "Fallback channel for delivery if primary fails (e.g. 'telegram'). Useful for voice/webchat." },
            fallback_to: { type: "string", description: "Fallback recipient for delivery if primary fails." },
          },
          required: ["name", "task"],
        },
        async (args) => {
          const name = String(args.name);
          const task = String(args.task);
          const channelId = args.channel_id ? String(args.channel_id) : (args._msgChannelId ? String(args._msgChannelId) : undefined);
          const to = args.to ? String(args.to) : (args._msgFrom ? String(args._msgFrom) : undefined);
          const schedule = args.schedule ? String(args.schedule) : undefined;
          const fallbackChannelId = args.fallback_channel_id ? String(args.fallback_channel_id)
            : (args._fallbackChannelId ? String(args._fallbackChannelId) : undefined);
          const fallbackTo = args.fallback_to ? String(args.fallback_to)
            : (args._fallbackTo ? String(args._fallbackTo) : undefined);

          // Per-user limit check
          const recipient = to ?? (args._msgFrom ? String(args._msgFrom) : "unknown");
          const activeThreads = threadStore.getActiveByRecipient(recipient);
          if (activeThreads.length >= maxActivePerUser) {
            return JSON.stringify({
              error: `Maximum active threads reached (${maxActivePerUser}) for this user. Stop an existing thread first.`,
              activeThreads: activeThreads.map(t => ({ id: t.id, name: t.name })),
            });
          }

          // Smart maxRuns defaults: scheduled=50, unscheduled=1, capped at maxRunsCap
          let maxRuns = args.max_runs ? parseInt(String(args.max_runs), 10) : undefined;
          if (!maxRuns || isNaN(maxRuns)) {
            maxRuns = schedule ? 50 : 1;
          }
          maxRuns = Math.min(maxRuns, maxRunsCap);

          if (!channelId || !to) {
            ctx.logger.warn({ channelId, to }, "Thread created with fallback channel/recipient — results may not be delivered");
          }

          const thread = threadStore.create({
            name,
            task,
            channelId: channelId ?? "system",
            toRecipient: to ?? "unknown",
            schedule,
            maxRuns,
          });

          // Store fallback delivery info in checkpoint_data
          if (fallbackChannelId || fallbackTo) {
            threadStore.updateCheckpoint(thread.id, {
              fallbackChannelId: fallbackChannelId ?? undefined,
              fallbackTo: fallbackTo ?? undefined,
            });
          }

          // Register cron if schedule provided
          if (schedule && options.cronService) {
            registerCronForThread(thread.id, name, schedule, ctx.logger);
          }

          ctx.logger.info({ threadId: thread.id, name, schedule, maxRuns }, "Persistent thread created");
          return JSON.stringify({
            created: true,
            id: thread.id,
            name: thread.name,
            task: thread.task.slice(0, 200),
            channelId: thread.channelId,
            to: thread.toRecipient,
            schedule: thread.schedule ?? null,
            maxRuns: thread.maxRuns ?? null,
            fallbackChannelId: fallbackChannelId ?? null,
            fallbackTo: fallbackTo ?? null,
            status: thread.status,
          });
        },
      );

      // list_threads
      ctx.registerTool(
        "list_threads",
        "List all persistent threads with their status and run counts.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          const threads = threadStore.list();
          if (threads.length === 0) {
            return JSON.stringify({ count: 0, threads: [] });
          }
          return JSON.stringify({
            count: threads.length,
            threads: threads.map((t) => ({
              id: t.id,
              name: t.name,
              status: t.status,
              schedule: t.schedule ?? null,
              maxRuns: t.maxRuns ?? null,
              runCount: t.runCount,
              lastRunAt: t.lastRunAt ?? null,
              createdAt: t.createdAt,
            })),
          });
        },
      );

      // stop_thread
      ctx.registerTool(
        "stop_thread",
        "Stop a persistent thread. The thread will no longer execute on its schedule.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Thread ID to stop" },
          },
          required: ["id"],
        },
        async (args) => {
          const threadId = String(args.id);
          const thread = threadStore.get(threadId);
          if (!thread) {
            return JSON.stringify({ error: `Thread not found: ${threadId}` });
          }

          threadStore.stop(threadId);

          // Remove cron if exists
          const cronJobId = cronIds.get(threadId);
          if (cronJobId && options.cronService) {
            options.cronService.remove(cronJobId);
            cronIds.delete(threadId);
          }

          ctx.logger.info({ threadId, name: thread.name }, "Thread stopped");
          return JSON.stringify({ stopped: true, id: threadId, name: thread.name });
        },
      );

      // resume_thread
      ctx.registerTool(
        "resume_thread",
        "Resume a stopped persistent thread. Re-registers its cron schedule if one was configured.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Thread ID to resume" },
          },
          required: ["id"],
        },
        async (args) => {
          const threadId = String(args.id);
          const thread = threadStore.get(threadId);
          if (!thread) {
            return JSON.stringify({ error: `Thread not found: ${threadId}` });
          }

          if (thread.status === "active") {
            return JSON.stringify({ error: `Thread is already active: ${threadId}` });
          }

          if (thread.status === "completed") {
            return JSON.stringify({ error: `Thread is completed and cannot be resumed: ${threadId}` });
          }

          threadStore.resume(threadId);

          // Re-register cron if schedule exists
          if (thread.schedule) {
            registerCronForThread(threadId, thread.name, thread.schedule, ctx.logger);
          }

          ctx.logger.info({ threadId, name: thread.name }, "Thread resumed");
          return JSON.stringify({ resumed: true, id: threadId, name: thread.name, schedule: thread.schedule ?? null });
        },
      );

      // get_thread_status
      ctx.registerTool(
        "get_thread_status",
        "Get detailed status of a persistent thread including checkpoint, run history, and configuration.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Thread ID" },
          },
          required: ["id"],
        },
        async (args) => {
          const threadId = String(args.id);
          const thread = threadStore.get(threadId);
          if (!thread) {
            return JSON.stringify({ error: `Thread not found: ${threadId}` });
          }

          return JSON.stringify({
            id: thread.id,
            name: thread.name,
            task: thread.task,
            status: thread.status,
            channelId: thread.channelId ?? null,
            to: thread.toRecipient ?? null,
            schedule: thread.schedule ?? null,
            maxRuns: thread.maxRuns ?? null,
            createdAt: thread.createdAt,
            runCount: thread.runCount,
            lastRunAt: thread.lastRunAt ?? null,
            lastResult: thread.lastResult ? thread.lastResult.slice(0, 500) : null,
            totalTokens: thread.totalTokens,
            errorCount: thread.errorCount,
            checkpointData: thread.checkpointData,
          });
        },
      );

      // complete_thread
      ctx.registerTool(
        "complete_thread",
        "Signal that a monitoring thread's condition has been met. Completes the thread, removes its cron schedule, and stops further executions. Call this from within a thread execution when the target condition is detected.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Thread ID to complete" },
            reason: { type: "string", description: "Why the thread is being completed (e.g. 'Price dropped below EUR 50')" },
          },
          required: ["id"],
        },
        async (args) => {
          const threadId = String(args.id);
          const reason = args.reason ? String(args.reason) : undefined;
          const thread = threadStore.get(threadId);
          if (!thread) {
            return JSON.stringify({ error: `Thread not found: ${threadId}` });
          }

          if (thread.status !== "active") {
            return JSON.stringify({ error: `Thread is not active (status: ${thread.status}): ${threadId}` });
          }

          // Store completion reason in checkpoint
          if (reason) {
            const existingCheckpoint = thread.checkpointData ?? {};
            threadStore.updateCheckpoint(threadId, {
              ...existingCheckpoint,
              completionReason: reason,
              completedAt: Date.now(),
            });
          }

          threadStore.complete(threadId);

          // Remove cron if exists
          const cronJobId = cronIds.get(threadId);
          if (cronJobId && options.cronService) {
            options.cronService.remove(cronJobId);
            cronIds.delete(threadId);
          }

          ctx.logger.info({ threadId, name: thread.name, reason }, "Thread completed via complete_thread");
          return JSON.stringify({ completed: true, id: threadId, name: thread.name, reason: reason ?? null });
        },
      );

      // Export the thread executor to the caller (start.ts) so cron can invoke it
      if (options.onThreadExecutor) {
        options.onThreadExecutor((threadId: string) => executeThread(threadId, ctx.logger));
      }

      ctx.logger.info(`Persistent threads plugin activated (6 tools, ${cronIds.size} crons restored)`);
    },
  };
}
