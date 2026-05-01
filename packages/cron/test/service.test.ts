import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { existsSync, readFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { CronService, type CronJob } from "../src/service.js";

function createTempDir(): string {
  const dir = join(tmpdir(), `tatya-cron-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("CronService", () => {
  let tmpDir: string;
  let storePath: string;

  beforeEach(() => {
    tmpDir = createTempDir();
    storePath = join(tmpDir, "cron.json");
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("creates with empty store", () => {
    const service = new CronService(storePath);
    expect(service.list()).toEqual([]);
    service.stopAll();
  });

  it("adds a job and persists to disk", () => {
    const service = new CronService(storePath);
    const job = service.add("test-job", "0 9 * * *", "do something");

    expect(job.name).toBe("test-job");
    expect(job.pattern).toBe("0 9 * * *");
    expect(job.handler).toBe("do something");
    expect(job.enabled).toBe(true);
    expect(job.failCount).toBe(0);
    expect(job.id).toBeTruthy();

    // Verify persisted to disk
    expect(existsSync(storePath)).toBe(true);
    const stored = JSON.parse(readFileSync(storePath, "utf-8"));
    expect(stored).toHaveLength(1);
    expect(stored[0].name).toBe("test-job");

    service.stopAll();
  });

  it("adds a job with metadata", () => {
    const service = new CronService(storePath);
    const meta = { channelId: "telegram", to: "user123", message: "Hello!" };
    const job = service.add("notify-job", "0 9 * * *", "send notification", meta);

    expect(job.meta).toEqual(meta);

    // Verify meta persisted
    const stored = JSON.parse(readFileSync(storePath, "utf-8"));
    expect(stored[0].meta).toEqual(meta);

    service.stopAll();
  });

  it("lists all jobs", () => {
    const service = new CronService(storePath);
    service.add("job-1", "0 9 * * *", "task 1");
    service.add("job-2", "0 17 * * *", "task 2");

    const jobs = service.list();
    expect(jobs).toHaveLength(2);
    expect(jobs.map((j) => j.name)).toContain("job-1");
    expect(jobs.map((j) => j.name)).toContain("job-2");

    service.stopAll();
  });

  it("removes a job", () => {
    const service = new CronService(storePath);
    const job = service.add("removable", "0 9 * * *", "will be removed");

    expect(service.list()).toHaveLength(1);

    const removed = service.remove(job.id);
    expect(removed).toBe(true);
    expect(service.list()).toHaveLength(0);

    // Verify removal persisted
    const stored = JSON.parse(readFileSync(storePath, "utf-8"));
    expect(stored).toHaveLength(0);

    service.stopAll();
  });

  it("returns false when removing non-existent job", () => {
    const service = new CronService(storePath);
    expect(service.remove("nonexistent")).toBe(false);
    service.stopAll();
  });

  it("loads jobs from existing store on construction", () => {
    // Pre-populate store
    const jobs = [
      { id: "abc123", name: "existing-job", pattern: "0 9 * * *", handler: "do stuff", enabled: true, failCount: 0 },
    ];
    writeFileSync(storePath, JSON.stringify(jobs));

    const service = new CronService(storePath);
    expect(service.list()).toHaveLength(1);
    expect(service.list()[0].name).toBe("existing-job");

    service.stopAll();
  });

  it("loads jobs with meta from existing store", () => {
    const jobs = [
      {
        id: "abc123", name: "notify-job", pattern: "0 9 * * *",
        handler: "send notification", enabled: true, failCount: 0,
        meta: { channelId: "telegram", to: "user1", message: "Wake up!" },
      },
    ];
    writeFileSync(storePath, JSON.stringify(jobs));

    const service = new CronService(storePath);
    const loaded = service.list();
    expect(loaded[0].meta).toEqual({ channelId: "telegram", to: "user1", message: "Wake up!" });

    service.stopAll();
  });

  it("calls onFire callback when cron job triggers", async () => {
    const service = new CronService(storePath);
    const firedJobs: CronJob[] = [];

    service.onFire(async (job) => {
      firedJobs.push(job);
    });

    // Use a pattern that fires every second for testing
    const job = service.add("fast-job", "* * * * * *", "do it now", { channelId: "test", to: "user", message: "ping" });

    // Wait for at least one firing
    await new Promise((resolve) => setTimeout(resolve, 1500));

    expect(firedJobs.length).toBeGreaterThanOrEqual(1);
    expect(firedJobs[0].id).toBe(job.id);
    expect(firedJobs[0].name).toBe("fast-job");
    expect(firedJobs[0].meta?.message).toBe("ping");

    // Verify lastRun was updated
    const updated = service.list().find((j) => j.id === job.id);
    expect(updated?.lastRun).toBeTruthy();
    expect(updated?.failCount).toBe(0);

    service.stopAll();
  });

  it("increments failCount when onFire callback throws", async () => {
    const service = new CronService(storePath);

    service.onFire(async () => {
      throw new Error("Notification delivery failed");
    });

    const job = service.add("failing-job", "* * * * * *", "will fail");

    // Wait for at least one firing
    await new Promise((resolve) => setTimeout(resolve, 1500));

    const updated = service.list().find((j) => j.id === job.id);
    expect(updated?.failCount).toBeGreaterThanOrEqual(1);

    service.stopAll();
  });

  it("warns when no onFire callback is registered", async () => {
    const service = new CronService(storePath);
    // Don't register onFire — this simulates the old broken behavior

    const job = service.add("orphan-job", "* * * * * *", "nobody listens");

    // Wait for one firing
    await new Promise((resolve) => setTimeout(resolve, 1500));

    // Job should still be enabled (no errors thrown, just a warning)
    const updated = service.list().find((j) => j.id === job.id);
    expect(updated?.enabled).toBe(true);
    // lastRun should NOT be set since the callback wasn't executed
    expect(updated?.lastRun).toBeUndefined();

    service.stopAll();
  });

  it("startAll schedules persisted jobs", async () => {
    // Create a job first
    const service1 = new CronService(storePath);
    service1.add("persisted", "* * * * * *", "persist task", { channelId: "test", to: "u", message: "hi" });
    service1.stopAll();

    // Simulate restart: new service instance, register callback, startAll
    const service2 = new CronService(storePath);
    const firedJobs: CronJob[] = [];
    service2.onFire(async (job) => {
      firedJobs.push(job);
    });
    service2.startAll();

    await new Promise((resolve) => setTimeout(resolve, 1500));

    expect(firedJobs.length).toBeGreaterThanOrEqual(1);
    expect(firedJobs[0].name).toBe("persisted");

    service2.stopAll();
  });

  it("stopAll stops all running jobs", () => {
    const service = new CronService(storePath);
    service.add("job1", "* * * * *", "task1");
    service.add("job2", "* * * * *", "task2");

    // Should not throw
    service.stopAll();

    // Jobs still in the list, just not running
    expect(service.list()).toHaveLength(2);
  });
});
