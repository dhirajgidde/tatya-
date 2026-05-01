import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Cron } from "croner";
import { createLogger, generateId } from "@tatya/core";

const log = createLogger("cron");

export interface CronJob {
  id: string;
  name: string;
  pattern: string;
  handler: string;
  enabled: boolean;
  lastRun?: number;
  nextRun?: number;
  failCount: number;
  /** Structured metadata for execution (channelId, to, message, etc.) */
  meta?: Record<string, string>;
}

/** Callback invoked when a cron job fires. Return resolved to mark success, throw to mark failure. */
export type CronFireCallback = (job: CronJob) => Promise<void>;

export class CronService {
  private jobs = new Map<string, CronJob>();
  private runners = new Map<string, Cron>();
  private onFireCallback?: CronFireCallback;

  constructor(private storePath: string) {
    mkdirSync(dirname(storePath), { recursive: true });
    this.load();
  }

  /**
   * Register a callback that fires when any cron job triggers.
   * This is the primary execution mechanism — the callback receives the full
   * CronJob (including handler text and meta) and is responsible for acting on it.
   */
  onFire(callback: CronFireCallback): void {
    this.onFireCallback = callback;
  }

  private load(): void {
    if (!existsSync(this.storePath)) return;
    const data = JSON.parse(readFileSync(this.storePath, "utf-8")) as CronJob[];
    for (const job of data) {
      this.jobs.set(job.id, job);
    }
  }

  private save(): void {
    writeFileSync(this.storePath, JSON.stringify([...this.jobs.values()], null, 2));
  }

  add(name: string, pattern: string, handler: string, meta?: Record<string, string>): CronJob {
    const job: CronJob = {
      id: generateId(),
      name,
      pattern,
      handler,
      enabled: true,
      failCount: 0,
      meta,
    };
    this.jobs.set(job.id, job);
    this.save();
    this.schedule(job);
    return job;
  }

  private schedule(job: CronJob): void {
    if (!job.enabled) return;
    const runner = new Cron(job.pattern, async () => {
      if (!this.onFireCallback) {
        log.warn({ id: job.id, name: job.name }, "Cron job fired but no onFire callback registered");
        return;
      }
      try {
        await this.onFireCallback(job);
        job.lastRun = Date.now();
        job.failCount = 0;
        log.info({ id: job.id, name: job.name }, "Cron job completed");
      } catch (err) {
        job.failCount++;
        log.error({ err, id: job.id, name: job.name, failCount: job.failCount }, "Cron job failed");
        if (job.failCount >= 5) {
          job.enabled = false;
          runner.stop();
          log.warn({ id: job.id, name: job.name }, "Cron job disabled after 5 consecutive failures");
        }
      }
      this.save();
    });
    this.runners.set(job.id, runner);
  }

  startAll(): void {
    for (const job of this.jobs.values()) {
      if (job.enabled && !this.runners.has(job.id)) {
        this.schedule(job);
      }
    }
    log.info({ count: this.runners.size }, "Cron jobs started");
  }

  remove(id: string): boolean {
    const runner = this.runners.get(id);
    if (runner) runner.stop();
    this.runners.delete(id);
    const deleted = this.jobs.delete(id);
    if (deleted) this.save();
    return deleted;
  }

  list(): CronJob[] {
    return [...this.jobs.values()];
  }

  stopAll(): void {
    for (const runner of this.runners.values()) runner.stop();
    this.runners.clear();
    log.info("All cron jobs stopped");
  }
}
