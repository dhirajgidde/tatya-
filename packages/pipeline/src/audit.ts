import { appendFileSync, statSync, renameSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

export type AuditAction =
  | "message_received"
  | "llm_called"
  | "tool_invoked"
  | "response_sent"
  | "promise_guard_violation"
  | "error";

export interface AuditEntry {
  timestamp: string;
  sessionKey: string;
  channelId: string;
  action: AuditAction;
  details: Record<string, unknown>;
}

export interface AuditLoggerConfig {
  logPath: string;
  maxFileSize: number;
}

export class AuditLogger {
  private logPath: string;
  private maxFileSize: number;

  constructor(config: AuditLoggerConfig) {
    this.logPath = config.logPath;
    this.maxFileSize = config.maxFileSize;
    const dir = dirname(this.logPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
  }

  log(entry: Omit<AuditEntry, "timestamp">): void {
    const fullEntry: AuditEntry = {
      timestamp: new Date().toISOString(),
      ...entry,
    };

    this.rotateIfNeeded();
    appendFileSync(this.logPath, JSON.stringify(fullEntry) + "\n");
  }

  private rotateIfNeeded(): void {
    try {
      const stat = statSync(this.logPath);
      if (stat.size >= this.maxFileSize) {
        const rotated = `${this.logPath}.${Date.now()}`;
        renameSync(this.logPath, rotated);
      }
    } catch {
      // File doesn't exist yet, no rotation needed
    }
  }
}
