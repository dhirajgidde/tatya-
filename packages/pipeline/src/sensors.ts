/**
 * Sensors — lightweight system & environment data collection.
 *
 * Phase 1 Proactive Intelligence: All sensors are zero-LLM-cost.
 * They collect raw data that the autonomy engine evaluates heuristically.
 * Sensors run on configurable intervals and emit structured snapshots.
 */

import { execSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createLogger } from "@tatya/core";

const log = createLogger("sensors");

// --- Types ---

export interface SystemSnapshot {
  cpuUsagePercent: number;
  memoryUsagePercent: number;
  memoryUsedMB: number;
  memoryTotalMB: number;
  diskUsagePercent: number;
  diskUsedGB: number;
  diskTotalGB: number;
  loadAvg1m: number;
  loadAvg5m: number;
  uptimeHours: number;
  processCount: number;
  timestamp: number;
}

export interface FileChangeEvent {
  path: string;
  type: "created" | "modified" | "deleted";
  sizeBytes: number;
  timestamp: number;
}

export interface NetworkSnapshot {
  isOnline: boolean;
  latencyMs: number | null;
  timestamp: number;
}

export interface EnvironmentSnapshot {
  system: SystemSnapshot;
  network: NetworkSnapshot;
  recentFileChanges: FileChangeEvent[];
  timestamp: number;
}

export type SensorAlert = {
  sensor: string;
  level: "info" | "warning" | "critical";
  message: string;
  value: number;
  threshold: number;
  timestamp: number;
};

// --- Thresholds ---

export interface SensorThresholds {
  cpuWarning: number;        // default 80
  cpuCritical: number;       // default 95
  memoryWarning: number;     // default 80
  memoryCritical: number;    // default 95
  diskWarning: number;       // default 80
  diskCritical: number;      // default 95
  loadWarning: number;       // default 4 (per core)
  networkTimeoutMs: number;  // default 5000
}

const DEFAULT_THRESHOLDS: SensorThresholds = {
  cpuWarning: 80,
  cpuCritical: 95,
  memoryWarning: 80,
  memoryCritical: 95,
  diskWarning: 80,
  diskCritical: 95,
  loadWarning: 4,
  networkTimeoutMs: 5000,
};

// --- System sensor ---

export function collectSystemSnapshot(): SystemSnapshot {
  const timestamp = Date.now();

  try {
    // CPU usage from /proc/stat (instant snapshot via top)
    let cpuUsagePercent = 0;
    try {
      const topOutput = execSync("top -bn1 | head -5", { timeout: 3000, encoding: "utf-8" });
      const cpuMatch = topOutput.match(/%Cpu.*?(\d+\.?\d*)\s*id/);
      if (cpuMatch) {
        cpuUsagePercent = Math.round(100 - parseFloat(cpuMatch[1]));
      }
    } catch {
      // Fallback: parse /proc/stat
      cpuUsagePercent = 0;
    }

    // Memory from /proc/meminfo
    let memoryUsedMB = 0;
    let memoryTotalMB = 0;
    let memoryUsagePercent = 0;
    try {
      const meminfo = readFileSync("/proc/meminfo", "utf-8");
      const totalMatch = meminfo.match(/MemTotal:\s+(\d+)/);
      const availMatch = meminfo.match(/MemAvailable:\s+(\d+)/);
      if (totalMatch && availMatch) {
        memoryTotalMB = Math.round(parseInt(totalMatch[1]) / 1024);
        const availMB = Math.round(parseInt(availMatch[1]) / 1024);
        memoryUsedMB = memoryTotalMB - availMB;
        memoryUsagePercent = Math.round((memoryUsedMB / memoryTotalMB) * 100);
      }
    } catch { /* ignore */ }

    // Disk usage from df
    let diskUsagePercent = 0;
    let diskUsedGB = 0;
    let diskTotalGB = 0;
    try {
      const dfOutput = execSync("df -BG / | tail -1", { timeout: 3000, encoding: "utf-8" });
      const parts = dfOutput.trim().split(/\s+/);
      if (parts.length >= 5) {
        diskTotalGB = parseFloat(parts[1]);
        diskUsedGB = parseFloat(parts[2]);
        diskUsagePercent = parseInt(parts[4]);
      }
    } catch { /* ignore */ }

    // Load average
    let loadAvg1m = 0;
    let loadAvg5m = 0;
    try {
      const loadavg = readFileSync("/proc/loadavg", "utf-8");
      const parts = loadavg.split(" ");
      loadAvg1m = parseFloat(parts[0]);
      loadAvg5m = parseFloat(parts[1]);
    } catch { /* ignore */ }

    // Uptime
    let uptimeHours = 0;
    try {
      const uptime = readFileSync("/proc/uptime", "utf-8");
      uptimeHours = Math.round(parseFloat(uptime.split(" ")[0]) / 3600 * 10) / 10;
    } catch { /* ignore */ }

    // Process count
    let processCount = 0;
    try {
      const psOutput = execSync("ps aux --no-headers | wc -l", { timeout: 3000, encoding: "utf-8" });
      processCount = parseInt(psOutput.trim());
    } catch { /* ignore */ }

    return {
      cpuUsagePercent,
      memoryUsagePercent,
      memoryUsedMB,
      memoryTotalMB,
      diskUsagePercent,
      diskUsedGB,
      diskTotalGB,
      loadAvg1m,
      loadAvg5m,
      uptimeHours,
      processCount,
      timestamp,
    };
  } catch (err) {
    log.warn({ err }, "System snapshot collection failed");
    return {
      cpuUsagePercent: 0, memoryUsagePercent: 0, memoryUsedMB: 0, memoryTotalMB: 0,
      diskUsagePercent: 0, diskUsedGB: 0, diskTotalGB: 0,
      loadAvg1m: 0, loadAvg5m: 0, uptimeHours: 0, processCount: 0, timestamp,
    };
  }
}

// --- Network sensor ---

export function collectNetworkSnapshot(timeoutMs = 5000): NetworkSnapshot {
  const timestamp = Date.now();
  try {
    const start = Date.now();
    execSync(`ping -c 1 -W ${Math.ceil(timeoutMs / 1000)} 8.8.8.8`, {
      timeout: timeoutMs + 1000,
      encoding: "utf-8",
      stdio: "pipe",
    });
    const latencyMs = Date.now() - start;
    return { isOnline: true, latencyMs, timestamp };
  } catch {
    return { isOnline: false, latencyMs: null, timestamp };
  }
}

// --- File change sensor ---

const lastSeenMtimes = new Map<string, number>();

export function collectFileChanges(watchDirs: string[]): FileChangeEvent[] {
  const events: FileChangeEvent[] = [];
  const now = Date.now();

  for (const dir of watchDirs) {
    if (!existsSync(dir)) continue;
    try {
      const files = readdirSync(dir);
      for (const file of files.slice(0, 50)) { // limit to 50 files per dir
        const fullPath = `${dir}/${file}`;
        try {
          const stat = statSync(fullPath);
          if (!stat.isFile()) continue;
          const mtimeMs = stat.mtimeMs;
          const key = fullPath;
          const lastMtime = lastSeenMtimes.get(key);

          if (lastMtime === undefined) {
            // First scan — just record, don't emit
            lastSeenMtimes.set(key, mtimeMs);
          } else if (mtimeMs > lastMtime) {
            events.push({
              path: fullPath,
              type: "modified",
              sizeBytes: stat.size,
              timestamp: now,
            });
            lastSeenMtimes.set(key, mtimeMs);
          }
        } catch { /* skip inaccessible files */ }
      }
    } catch { /* skip inaccessible dirs */ }
  }

  return events;
}

// --- Alert evaluation ---

export function evaluateAlerts(
  system: SystemSnapshot,
  network: NetworkSnapshot,
  thresholds: SensorThresholds = DEFAULT_THRESHOLDS,
): SensorAlert[] {
  const alerts: SensorAlert[] = [];
  const now = Date.now();

  // CPU alerts
  if (system.cpuUsagePercent >= thresholds.cpuCritical) {
    alerts.push({
      sensor: "cpu", level: "critical",
      message: `CPU usage critical: ${system.cpuUsagePercent}%`,
      value: system.cpuUsagePercent, threshold: thresholds.cpuCritical, timestamp: now,
    });
  } else if (system.cpuUsagePercent >= thresholds.cpuWarning) {
    alerts.push({
      sensor: "cpu", level: "warning",
      message: `CPU usage high: ${system.cpuUsagePercent}%`,
      value: system.cpuUsagePercent, threshold: thresholds.cpuWarning, timestamp: now,
    });
  }

  // Memory alerts
  if (system.memoryUsagePercent >= thresholds.memoryCritical) {
    alerts.push({
      sensor: "memory", level: "critical",
      message: `Memory usage critical: ${system.memoryUsagePercent}% (${system.memoryUsedMB}MB / ${system.memoryTotalMB}MB)`,
      value: system.memoryUsagePercent, threshold: thresholds.memoryCritical, timestamp: now,
    });
  } else if (system.memoryUsagePercent >= thresholds.memoryWarning) {
    alerts.push({
      sensor: "memory", level: "warning",
      message: `Memory usage high: ${system.memoryUsagePercent}% (${system.memoryUsedMB}MB / ${system.memoryTotalMB}MB)`,
      value: system.memoryUsagePercent, threshold: thresholds.memoryWarning, timestamp: now,
    });
  }

  // Disk alerts
  if (system.diskUsagePercent >= thresholds.diskCritical) {
    alerts.push({
      sensor: "disk", level: "critical",
      message: `Disk usage critical: ${system.diskUsagePercent}% (${system.diskUsedGB}GB / ${system.diskTotalGB}GB)`,
      value: system.diskUsagePercent, threshold: thresholds.diskCritical, timestamp: now,
    });
  } else if (system.diskUsagePercent >= thresholds.diskWarning) {
    alerts.push({
      sensor: "disk", level: "warning",
      message: `Disk usage high: ${system.diskUsagePercent}% (${system.diskUsedGB}GB / ${system.diskTotalGB}GB)`,
      value: system.diskUsagePercent, threshold: thresholds.diskWarning, timestamp: now,
    });
  }

  // Load average (compared to number of CPU cores)
  if (system.loadAvg1m >= thresholds.loadWarning) {
    alerts.push({
      sensor: "load", level: "warning",
      message: `System load high: ${system.loadAvg1m} (1min avg)`,
      value: system.loadAvg1m, threshold: thresholds.loadWarning, timestamp: now,
    });
  }

  // Network
  if (!network.isOnline) {
    alerts.push({
      sensor: "network", level: "critical",
      message: "Network appears offline — cannot reach 8.8.8.8",
      value: 0, threshold: 1, timestamp: now,
    });
  }

  return alerts;
}
