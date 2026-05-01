import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import type { PluginDefinition, PluginContext, InboundMessage } from "@tatya/core";

export interface HeartbeatOptions {
  dispatchFn: (msg: InboundMessage) => Promise<string | void>;
  channelSender?: (channelId: string, to: string, message: string) => Promise<void>;
  statusProviders?: Array<() => string>;
}

const startTime = Date.now();

/** Built-in system snapshot: uptime, memory usage. */
function systemSnapshot(): string {
  const uptimeMs = Date.now() - startTime;
  const uptimeH = Math.floor(uptimeMs / 3_600_000);
  const uptimeM = Math.floor((uptimeMs % 3_600_000) / 60_000);
  const mem = process.memoryUsage();
  const heapMB = Math.round(mem.heapUsed / 1024 / 1024);
  const rssMB = Math.round(mem.rss / 1024 / 1024);
  return `System: uptime ${uptimeH}h${uptimeM}m, heap ${heapMB}MB, rss ${rssMB}MB`;
}

export function createHeartbeatPlugin(options: HeartbeatOptions): PluginDefinition {
  let intervalHandle: ReturnType<typeof setInterval> | null = null;

  return {
    id: "tatya-heartbeat",
    name: "Heartbeat",

    async activate(ctx: PluginContext) {
      const heartbeatConfig = ctx.config.heartbeat;
      if (!heartbeatConfig?.enabled) {
        ctx.logger.info("Heartbeat disabled");
        return;
      }

      const intervalMs = (heartbeatConfig.intervalMinutes ?? 30) * 60 * 1000;
      const filePath = resolve(heartbeatConfig.filePath ?? "./HEARTBEAT.md");
      const channelId = heartbeatConfig.channelId ?? "heartbeat";
      const to = heartbeatConfig.to ?? "system";
      const mode = heartbeatConfig.mode ?? "always";

      const fire = async () => {
        // Collect status from all providers
        const statusParts: string[] = [];

        // Built-in system snapshot
        statusParts.push(systemSnapshot());

        // External status providers (spawn-agent task summary, cron status, etc.)
        if (options.statusProviders) {
          for (const provider of options.statusProviders) {
            try {
              const status = provider();
              if (status) statusParts.push(status);
            } catch {
              // Skip failed providers
            }
          }
        }

        // Read heartbeat file content
        let fileContent = "";
        if (existsSync(filePath)) {
          try {
            fileContent = readFileSync(filePath, "utf-8").trim();
          } catch {
            ctx.logger.warn({ filePath }, "Failed to read heartbeat file");
          }
        }

        // In "check_then_dispatch" mode, skip if no file content and no notable status
        if (mode === "check_then_dispatch" && !fileContent) {
          ctx.logger.debug("Heartbeat check — no file content, skipping dispatch");
          return;
        }

        // Build the combined heartbeat message
        const combinedParts: string[] = [];
        if (statusParts.length > 0) {
          combinedParts.push("<system_status>\n" + statusParts.join("\n") + "\n</system_status>");
        }
        if (fileContent) {
          combinedParts.push(fileContent);
        }

        const combinedContent = combinedParts.join("\n\n");
        if (!combinedContent.trim()) return;

        const syntheticMsg: InboundMessage = {
          id: `heartbeat-${Date.now()}`,
          channelId,
          from: "heartbeat:system",
          text: combinedContent,
          timestamp: Date.now(),
          metadata: { source: "heartbeat" },
        };

        ctx.logger.info({ mode, statusCount: statusParts.length, hasFile: !!fileContent }, "Heartbeat firing");

        try {
          const reply = await options.dispatchFn(syntheticMsg);

          // Deliver reply to configured channel if channelSender is available
          if (reply && options.channelSender && heartbeatConfig.channelId && heartbeatConfig.to) {
            try {
              await options.channelSender(heartbeatConfig.channelId, heartbeatConfig.to, reply);
              ctx.logger.info({ channelId: heartbeatConfig.channelId, to: heartbeatConfig.to }, "Heartbeat reply delivered");
            } catch (sendErr) {
              ctx.logger.error({ sendErr }, "Failed to deliver heartbeat reply");
            }
          }
        } catch (err) {
          ctx.logger.error({ err }, "Heartbeat execution failed");
        }
      };

      ctx.registerService(
        "heartbeat",
        async () => {
          intervalHandle = setInterval(fire, intervalMs);
          ctx.logger.info({ intervalMinutes: heartbeatConfig.intervalMinutes ?? 30, mode }, "Heartbeat service started");
        },
        async () => {
          if (intervalHandle) {
            clearInterval(intervalHandle);
            intervalHandle = null;
          }
          ctx.logger.info("Heartbeat service stopped");
        },
      );
    },
  };
}
