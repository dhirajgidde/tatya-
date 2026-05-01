import type { PluginDefinition, PluginContext } from "@tatya/core";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

export interface HealthMonitorOptions {
  channelSender: (channelId: string, to: string, message: string) => Promise<void>;
}

interface HealthHistoryEntry {
  timestamp: string;
  statusCode: number;
  responseTimeMs: number;
  ok: boolean;
}

interface HealthCheck {
  id: string;
  name: string;
  url: string;
  method: string;
  interval: number;
  expectedStatus: number;
  timeout: number;
  alertChannelId: string;
  alertTo: string;
  enabled: boolean;
  currentStatus: "unknown" | "up" | "down";
  lastCheckedAt: string;
  consecutiveFailures: number;
  createdAt: string;
  history: HealthHistoryEntry[];
}

interface HealthData {
  checks: HealthCheck[];
}

const DATA_PATH = "./data/health-checks.json";
const MAX_HISTORY = 20;

function loadData(): HealthData {
  if (!existsSync(DATA_PATH)) return { checks: [] };
  try {
    return JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return { checks: [] };
  }
}

function saveData(data: HealthData): void {
  mkdirSync(dirname(DATA_PATH), { recursive: true });
  writeFileSync(DATA_PATH, JSON.stringify(data, null, 2));
}

async function performCheck(check: HealthCheck): Promise<HealthHistoryEntry> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), check.timeout);
  const start = Date.now();

  try {
    const res = await fetch(check.url, {
      method: check.method,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    const responseTimeMs = Date.now() - start;
    const ok = res.status === check.expectedStatus;
    return {
      timestamp: new Date().toISOString(),
      statusCode: res.status,
      responseTimeMs,
      ok,
    };
  } catch (err) {
    clearTimeout(timeoutId);
    const responseTimeMs = Date.now() - start;
    return {
      timestamp: new Date().toISOString(),
      statusCode: 0,
      responseTimeMs,
      ok: false,
    };
  }
}

function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

export function createHealthMonitorPlugin(options: HealthMonitorOptions): PluginDefinition {
  let checkerInterval: ReturnType<typeof setInterval> | undefined;

  return {
    id: "tatya-health-monitor",
    name: "Server Health Monitor",

    async activate(ctx: PluginContext) {
      // add_health_check
      ctx.registerTool(
        "add_health_check",
        "Add a URL endpoint to monitor for uptime. Sends alerts on status changes.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Friendly name for this endpoint" },
            url: { type: "string", description: "URL to monitor" },
            method: { type: "string", description: "HTTP method (GET, POST, HEAD). Default: GET", enum: ["GET", "POST", "HEAD"] },
            interval: { type: "number", description: "Check interval in seconds. Default: 300" },
            expectedStatus: { type: "number", description: "Expected HTTP status code. Default: 200" },
            timeout: { type: "number", description: "Request timeout in milliseconds. Default: 10000" },
            alertChannelId: { type: "string", description: "Channel to send alerts to" },
            alertTo: { type: "string", description: "Recipient for alerts" },
            enabled: { type: "string", description: "Enable monitoring (true/false). Default: true" },
          },
          required: ["name", "url"],
        },
        async (args) => {
          const data = loadData();
          const check: HealthCheck = {
            id: `hc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            name: String(args.name),
            url: String(args.url),
            method: args.method ? String(args.method) : "GET",
            interval: args.interval ? Number(args.interval) : 300,
            expectedStatus: args.expectedStatus ? Number(args.expectedStatus) : 200,
            timeout: args.timeout ? Number(args.timeout) : 10000,
            alertChannelId: args.alertChannelId ? String(args.alertChannelId) : "",
            alertTo: args.alertTo ? String(args.alertTo) : "",
            enabled: args.enabled !== undefined ? String(args.enabled) !== "false" : true,
            currentStatus: "unknown",
            lastCheckedAt: "",
            consecutiveFailures: 0,
            createdAt: new Date().toISOString(),
            history: [],
          };
          data.checks.push(check);
          saveData(data);
          return JSON.stringify({ added: check });
        },
      );

      // list_health_checks
      ctx.registerTool(
        "list_health_checks",
        "List all monitored endpoints with their current status.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          const data = loadData();
          return JSON.stringify({
            count: data.checks.length,
            checks: data.checks.map((c) => ({
              id: c.id,
              name: c.name,
              url: c.url,
              currentStatus: c.currentStatus,
              lastCheckedAt: c.lastCheckedAt,
              consecutiveFailures: c.consecutiveFailures,
              enabled: c.enabled,
            })),
          });
        },
      );

      // remove_health_check
      ctx.registerTool(
        "remove_health_check",
        "Remove a health check endpoint by ID.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Health check ID to remove" },
          },
          required: ["id"],
        },
        async (args) => {
          const data = loadData();
          const id = String(args.id);
          const idx = data.checks.findIndex((c) => c.id === id);
          if (idx === -1) return JSON.stringify({ error: `Health check not found: ${id}` });
          const removed = data.checks.splice(idx, 1)[0];
          saveData(data);
          return JSON.stringify({ deleted: removed });
        },
      );

      // check_health_now
      ctx.registerTool(
        "check_health_now",
        "Immediately check one or all endpoints and return results.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Health check ID to check (omit for all)" },
          },
        },
        async (args) => {
          const data = loadData();
          const targets = args.id
            ? data.checks.filter((c) => c.id === String(args.id))
            : data.checks.filter((c) => c.enabled);

          if (targets.length === 0) {
            return JSON.stringify({ error: args.id ? `Health check not found: ${args.id}` : "No health checks configured" });
          }

          const results: Array<{ name: string; url: string; ok: boolean; statusCode: number; responseTimeMs: number }> = [];

          for (const check of targets) {
            const entry = await performCheck(check);
            check.lastCheckedAt = entry.timestamp;
            check.history.push(entry);
            if (check.history.length > MAX_HISTORY) {
              check.history = check.history.slice(-MAX_HISTORY);
            }

            const previousStatus = check.currentStatus;
            if (entry.ok) {
              check.currentStatus = "up";
              check.consecutiveFailures = 0;
            } else {
              check.currentStatus = "down";
              check.consecutiveFailures += 1;
            }

            // Send alerts on status transitions
            if (check.alertChannelId && check.alertTo) {
              if (previousStatus === "up" && check.currentStatus === "down") {
                const alertMsg = `🔴 DOWN: ${check.name} (${check.url}) — Status ${entry.statusCode}, ${entry.responseTimeMs}ms`;
                options.channelSender(check.alertChannelId, check.alertTo, alertMsg).catch((err) => {
                  ctx.logger.error({ err }, "Failed to send DOWN alert");
                });
              } else if (previousStatus === "down" && check.currentStatus === "up") {
                const downtime = check.history.length > 1 ? formatDuration(Date.now() - new Date(check.history[check.history.length - 2].timestamp).getTime()) : "unknown";
                const alertMsg = `🟢 RECOVERY: ${check.name} (${check.url}) is back up — Downtime: ~${downtime}`;
                options.channelSender(check.alertChannelId, check.alertTo, alertMsg).catch((err) => {
                  ctx.logger.error({ err }, "Failed to send RECOVERY alert");
                });
              }
            }

            results.push({
              name: check.name,
              url: check.url,
              ok: entry.ok,
              statusCode: entry.statusCode,
              responseTimeMs: entry.responseTimeMs,
            });
          }

          saveData(data);
          return JSON.stringify({ results });
        },
      );

      // Service: health-monitor-checker
      ctx.registerService(
        "health-monitor-checker",
        async () => {
          checkerInterval = setInterval(async () => {
            const data = loadData();
            const now = Date.now();

            for (const check of data.checks) {
              if (!check.enabled) continue;

              // Check if enough time has passed since last check
              if (check.lastCheckedAt) {
                const elapsed = now - new Date(check.lastCheckedAt).getTime();
                if (elapsed < check.interval * 1000) continue;
              }

              const entry = await performCheck(check);
              const previousStatus = check.currentStatus;
              check.lastCheckedAt = entry.timestamp;
              check.history.push(entry);
              if (check.history.length > MAX_HISTORY) {
                check.history = check.history.slice(-MAX_HISTORY);
              }

              if (entry.ok) {
                check.currentStatus = "up";
                check.consecutiveFailures = 0;
              } else {
                check.currentStatus = "down";
                check.consecutiveFailures += 1;
              }

              // Send alerts on status transitions
              if (check.alertChannelId && check.alertTo) {
                if (previousStatus === "up" && check.currentStatus === "down") {
                  const alertMsg = `🔴 DOWN: ${check.name} (${check.url}) — Status ${entry.statusCode}, ${entry.responseTimeMs}ms`;
                  options.channelSender(check.alertChannelId, check.alertTo, alertMsg).catch((err) => {
                    ctx.logger.error({ err }, "Failed to send DOWN alert");
                  });
                } else if (previousStatus === "down" && check.currentStatus === "up") {
                  const downtime = check.history.length > 1 ? formatDuration(now - new Date(check.history[check.history.length - 2].timestamp).getTime()) : "unknown";
                  const alertMsg = `🟢 RECOVERY: ${check.name} (${check.url}) is back up — Downtime: ~${downtime}`;
                  options.channelSender(check.alertChannelId, check.alertTo, alertMsg).catch((err) => {
                    ctx.logger.error({ err }, "Failed to send RECOVERY alert");
                  });
                }
              }

              saveData(data);
            }
          }, 60_000);
        },
        async () => {
          if (checkerInterval) {
            clearInterval(checkerInterval);
            checkerInterval = undefined;
          }
        },
      );

      ctx.logger.info("Health monitor plugin activated (4 tools, 1 service)");
    },
  };
}
