/**
 * Autonomy Service — background proactive intelligence loop.
 *
 * Phase 1 Proactive Intelligence: Runs a periodic evaluation cycle that:
 * 1. Collects sensor data (system, network, files) — zero LLM cost
 * 2. Evaluates alerts from sensor thresholds — zero LLM cost
 * 3. Evaluates world model states for proactive actions — zero LLM cost
 * 4. Sends proactive messages via channelSender
 *
 * Replaces the inline setInterval in start.ts with a proper service class.
 */

import { createLogger } from "@tatya/core";
import type { WorldModelStore, GoalStore } from "@tatya/memory";
import { evaluateAutonomy, type AutonomyAction } from "./autonomy.js";
import {
  collectSystemSnapshot,
  collectNetworkSnapshot,
  evaluateAlerts,
  collectFileChanges,
  type SystemSnapshot,
  type NetworkSnapshot,
  type SensorAlert,
  type SensorThresholds,
  type EnvironmentSnapshot,
} from "./sensors.js";

const log = createLogger("autonomy-service");

// --- Types ---

export interface AutonomyServiceConfig {
  /** Evaluation interval in milliseconds (default: 5 minutes) */
  evaluationIntervalMs?: number;
  /** System sensor polling interval in milliseconds (default: 60 seconds) */
  sensorIntervalMs?: number;
  /** Network check interval in milliseconds (default: 5 minutes) */
  networkCheckIntervalMs?: number;
  /** Directories to watch for file changes */
  watchDirs?: string[];
  /** Sensor alert thresholds */
  thresholds?: Partial<SensorThresholds>;
  /** Primary session key for system alerts (auto-detected if not set) */
  primarySessionKey?: string;
  /** Max proactive actions per evaluation cycle (default: 3) */
  maxActionsPerCycle?: number;
  /** Quiet hours — suppress non-critical alerts (e.g., [23, 0, 1, 2, 3, 4, 5, 6]) */
  quietHours?: number[];
}

export interface AutonomyServiceDeps {
  worldModelStore: WorldModelStore;
  goalStore?: GoalStore;
  sessionLister: () => Array<{ key: string; channelId: string; from: string }>;
  channelSender: (channelId: string, to: string, message: string) => Promise<void>;
}

// --- Service ---

export class AutonomyService {
  private config: Required<AutonomyServiceConfig>;
  private deps: AutonomyServiceDeps;

  // Timers
  private evalTimer: ReturnType<typeof setInterval> | undefined;
  private sensorTimer: ReturnType<typeof setInterval> | undefined;
  private networkTimer: ReturnType<typeof setInterval> | undefined;

  // State
  private lastActionTimes = new Map<string, number>();
  private latestSystemSnapshot: SystemSnapshot | undefined;
  private latestNetworkSnapshot: NetworkSnapshot | undefined;
  private latestAlerts: SensorAlert[] = [];
  private running = false;
  private cycleCount = 0;
  private totalActionsSent = 0;

  // Environment snapshot history (last 10 for trend detection)
  private snapshotHistory: EnvironmentSnapshot[] = [];
  private readonly maxHistorySize = 10;

  constructor(deps: AutonomyServiceDeps, config: AutonomyServiceConfig = {}) {
    this.deps = deps;
    this.config = {
      evaluationIntervalMs: config.evaluationIntervalMs ?? 5 * 60 * 1000,     // 5 min
      sensorIntervalMs: config.sensorIntervalMs ?? 60 * 1000,                  // 1 min
      networkCheckIntervalMs: config.networkCheckIntervalMs ?? 5 * 60 * 1000,   // 5 min
      watchDirs: config.watchDirs ?? [],
      thresholds: config.thresholds ?? {},
      primarySessionKey: config.primarySessionKey ?? "",
      maxActionsPerCycle: config.maxActionsPerCycle ?? 3,
      quietHours: config.quietHours ?? [],
    };
  }

  /**
   * Start the autonomy service. Begins all polling timers.
   */
  start(): void {
    if (this.running) return;
    this.running = true;

    log.info({
      evalInterval: `${this.config.evaluationIntervalMs / 1000}s`,
      sensorInterval: `${this.config.sensorIntervalMs / 1000}s`,
      networkInterval: `${this.config.networkCheckIntervalMs / 1000}s`,
      watchDirs: this.config.watchDirs.length,
    }, "Autonomy service starting");

    // Initial sensor collection (non-blocking)
    this.collectSensors();
    this.collectNetwork();

    // Start timers
    this.sensorTimer = setInterval(() => this.collectSensors(), this.config.sensorIntervalMs);
    this.networkTimer = setInterval(() => this.collectNetwork(), this.config.networkCheckIntervalMs);
    this.evalTimer = setInterval(() => this.evaluate(), this.config.evaluationIntervalMs);

    log.info("Autonomy service started");
  }

  /**
   * Stop the autonomy service. Clears all timers.
   */
  stop(): void {
    if (!this.running) return;
    this.running = false;

    if (this.evalTimer) clearInterval(this.evalTimer);
    if (this.sensorTimer) clearInterval(this.sensorTimer);
    if (this.networkTimer) clearInterval(this.networkTimer);
    this.evalTimer = undefined;
    this.sensorTimer = undefined;
    this.networkTimer = undefined;

    log.info({ cycles: this.cycleCount, actionsSent: this.totalActionsSent }, "Autonomy service stopped");
  }

  /**
   * Get current service status.
   */
  status(): {
    running: boolean;
    cycleCount: number;
    totalActionsSent: number;
    latestSystemSnapshot: SystemSnapshot | undefined;
    latestAlerts: SensorAlert[];
    snapshotHistorySize: number;
  } {
    return {
      running: this.running,
      cycleCount: this.cycleCount,
      totalActionsSent: this.totalActionsSent,
      latestSystemSnapshot: this.latestSystemSnapshot,
      latestAlerts: this.latestAlerts,
      snapshotHistorySize: this.snapshotHistory.length,
    };
  }

  /**
   * Force an immediate evaluation cycle (for testing or manual trigger).
   */
  async forceEvaluate(): Promise<AutonomyAction[]> {
    return this.evaluate();
  }

  // --- Internal ---

  private collectSensors(): void {
    try {
      this.latestSystemSnapshot = collectSystemSnapshot();

      const fileChanges = this.config.watchDirs.length > 0
        ? collectFileChanges(this.config.watchDirs)
        : [];

      // Evaluate alerts
      const thresholds = {
        cpuWarning: 80, cpuCritical: 95,
        memoryWarning: 80, memoryCritical: 95,
        diskWarning: 80, diskCritical: 95,
        loadWarning: 4, networkTimeoutMs: 5000,
        ...this.config.thresholds,
      };
      // Use network snapshot only if it's fresh (< 10 minutes old), otherwise assume online
      const networkAge = this.latestNetworkSnapshot
        ? Date.now() - this.latestNetworkSnapshot.timestamp
        : Infinity;
      const networkForAlerts = networkAge < 10 * 60 * 1000
        ? this.latestNetworkSnapshot!
        : { isOnline: true, latencyMs: null, timestamp: Date.now() };

      this.latestAlerts = evaluateAlerts(
        this.latestSystemSnapshot,
        networkForAlerts,
        thresholds,
      );

      // Store snapshot in history
      const envSnapshot: EnvironmentSnapshot = {
        system: this.latestSystemSnapshot,
        network: this.latestNetworkSnapshot ?? { isOnline: true, latencyMs: null, timestamp: Date.now() },
        recentFileChanges: fileChanges,
        timestamp: Date.now(),
      };
      this.snapshotHistory.push(envSnapshot);
      if (this.snapshotHistory.length > this.maxHistorySize) {
        this.snapshotHistory.shift();
      }

      if (this.latestAlerts.length > 0) {
        log.info({ alertCount: this.latestAlerts.length, alerts: this.latestAlerts.map(a => a.message) }, "Sensor alerts detected");
      }
    } catch (err) {
      log.warn({ err }, "Sensor collection failed");
    }
  }

  private collectNetwork(): void {
    try {
      const prev = this.latestNetworkSnapshot;
      this.latestNetworkSnapshot = collectNetworkSnapshot(
        this.config.thresholds?.networkTimeoutMs ?? 5000,
      );
      // Log state transitions
      if (prev && prev.isOnline !== this.latestNetworkSnapshot.isOnline) {
        log.info({
          wasOnline: prev.isOnline,
          isOnline: this.latestNetworkSnapshot.isOnline,
          latencyMs: this.latestNetworkSnapshot.latencyMs,
        }, this.latestNetworkSnapshot.isOnline ? "Network recovered" : "Network went offline");
      }
    } catch (err) {
      log.warn({ err }, "Network check failed");
    }
  }

  private async evaluate(): Promise<AutonomyAction[]> {
    if (!this.running) return [];
    this.cycleCount++;

    try {
      // Check quiet hours
      const currentHour = new Date().getHours();
      const isQuietHour = this.config.quietHours.includes(currentHour);

      // Build session info map
      const sessionInfoMap = new Map<string, { channelId: string; from: string }>();
      for (const s of this.deps.sessionLister()) {
        sessionInfoMap.set(s.key, { channelId: s.channelId, from: s.from });
      }

      // Get world model states (24h window for inactivity pattern)
      const states = this.deps.worldModelStore.getActive(86400);
      if (states.length === 0 && this.latestAlerts.length === 0) return [];

      // Determine primary session key
      const primaryKey = this.config.primarySessionKey ||
        (states.length > 0 ? states[0].sessionKey : undefined);

      // Evaluate
      const actions = evaluateAutonomy({
        worldModelStates: states,
        sessionInfo: sessionInfoMap,
        lastActionTimes: this.lastActionTimes,
        sensorAlerts: this.latestAlerts,
        systemSnapshot: this.latestSystemSnapshot,
        primarySessionKey: primaryKey,
      });

      // Filter during quiet hours: only allow critical alerts
      const filtered = isQuietHour
        ? actions.filter(a => a.type === "alert" && a.priority >= 0.9)
        : actions;

      // Limit actions per cycle
      const toSend = filtered.slice(0, this.config.maxActionsPerCycle);

      // Execute actions
      for (const action of toSend) {
        try {
          await this.deps.channelSender(action.channelId, action.to, action.message);

          // Record cooldown
          const cooldownKey = action.type === "alert"
            ? `system:${action.reason.split(":")[0].replace("sensor_", "")}`
            : `${action.sessionKey}:${action.type}`;
          this.lastActionTimes.set(cooldownKey, Date.now());
          this.totalActionsSent++;

          log.info({
            type: action.type,
            to: action.to,
            channel: action.channelId,
            priority: action.priority,
            reason: action.reason,
          }, "Proactive action sent");
        } catch (err) {
          log.warn({ err, action: action.type, to: action.to }, "Failed to send proactive action");
        }
      }

      if (toSend.length > 0) {
        log.debug({
          cycle: this.cycleCount,
          evaluated: actions.length,
          sent: toSend.length,
          suppressed: isQuietHour ? actions.length - toSend.length : 0,
        }, "Autonomy evaluation cycle complete");
      }

      return toSend;
    } catch (err) {
      log.warn({ err }, "Autonomy evaluation cycle failed");
      return [];
    }
  }
}
