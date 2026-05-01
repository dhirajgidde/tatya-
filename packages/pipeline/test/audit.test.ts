import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { AuditLogger } from "../src/audit.js";

describe("AuditLogger", () => {
  let tmpDir: string;
  let logPath: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tatya-audit-test-"));
    logPath = join(tmpDir, "audit.jsonl");
  });

  it("writes structured JSON lines", () => {
    const logger = new AuditLogger({ logPath, maxFileSize: 10 * 1024 * 1024 });

    logger.log({
      sessionKey: "test:user1",
      channelId: "telegram",
      action: "message_received",
      details: { from: "user1", text: "hello" },
    });

    const content = readFileSync(logPath, "utf-8").trim();
    const entry = JSON.parse(content);
    expect(entry.timestamp).toBeDefined();
    expect(entry.sessionKey).toBe("test:user1");
    expect(entry.channelId).toBe("telegram");
    expect(entry.action).toBe("message_received");
    expect(entry.details.text).toBe("hello");
  });

  it("appends multiple entries", () => {
    const logger = new AuditLogger({ logPath, maxFileSize: 10 * 1024 * 1024 });

    logger.log({ sessionKey: "s1", channelId: "test", action: "message_received", details: {} });
    logger.log({ sessionKey: "s1", channelId: "test", action: "llm_called", details: {} });
    logger.log({ sessionKey: "s1", channelId: "test", action: "response_sent", details: {} });

    const lines = readFileSync(logPath, "utf-8").trim().split("\n");
    expect(lines).toHaveLength(3);

    const actions = lines.map((l) => JSON.parse(l).action);
    expect(actions).toEqual(["message_received", "llm_called", "response_sent"]);
  });

  it("rotates when file exceeds maxFileSize", () => {
    const logger = new AuditLogger({ logPath, maxFileSize: 100 }); // Very small for testing

    // Write enough to exceed 100 bytes
    const largeDetails = { data: "x".repeat(80) };
    logger.log({ sessionKey: "s1", channelId: "test", action: "message_received", details: largeDetails });
    // This second write should trigger rotation
    logger.log({ sessionKey: "s1", channelId: "test", action: "llm_called", details: largeDetails });

    // The current log file should exist with just the latest entry
    const content = readFileSync(logPath, "utf-8").trim();
    const lines = content.split("\n").filter(Boolean);
    expect(lines.length).toBe(1);
    expect(JSON.parse(lines[0]).action).toBe("llm_called");
  });

  it("supports all action types", () => {
    const logger = new AuditLogger({ logPath, maxFileSize: 10 * 1024 * 1024 });
    const actions = ["message_received", "llm_called", "tool_invoked", "response_sent", "error"] as const;

    for (const action of actions) {
      logger.log({ sessionKey: "s1", channelId: "test", action, details: {} });
    }

    const lines = readFileSync(logPath, "utf-8").trim().split("\n");
    expect(lines).toHaveLength(5);
  });
});
