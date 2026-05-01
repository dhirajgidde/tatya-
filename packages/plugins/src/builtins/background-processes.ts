import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { PluginDefinition, PluginContext, TatyaConfig } from "@tatya/core";

export interface BackgroundProcessOptions {
  config: TatyaConfig;
}

/** Simple ring buffer that keeps the last `maxBytes` of text. */
class RingBuffer {
  private chunks: string[] = [];
  private totalSize = 0;
  private readonly maxBytes: number;

  constructor(maxBytes = 50 * 1024) {
    this.maxBytes = maxBytes;
  }

  append(data: string): void {
    this.chunks.push(data);
    this.totalSize += data.length;
    // Trim from front if over budget
    while (this.totalSize > this.maxBytes && this.chunks.length > 1) {
      const removed = this.chunks.shift()!;
      this.totalSize -= removed.length;
    }
  }

  toString(): string {
    return this.chunks.join("");
  }

  lastNLines(n: number): string {
    const all = this.toString();
    const lines = all.split("\n");
    return lines.slice(-n).join("\n");
  }
}

interface ManagedProcess {
  id: string;
  command: string;
  pid: number;
  status: "running" | "exited" | "killed";
  exitCode: number | null;
  startedAt: number;
  endedAt?: number;
  stdout: RingBuffer;
  stderr: RingBuffer;
  proc: ChildProcess;
}

export function createBackgroundProcessPlugin(options: BackgroundProcessOptions): PluginDefinition {
  const processes = new Map<string, ManagedProcess>();
  const blockedCommands = options.config.tools?.blockedCommands ?? [
    "rm -rf /", "sudo", "shutdown", "reboot", "mkfs", "dd if=",
  ];
  let cleanupInterval: ReturnType<typeof setInterval> | undefined;

  function isCommandBlocked(cmd: string): boolean {
    const lower = cmd.toLowerCase().trim();
    for (const blocked of blockedCommands) {
      if (lower.includes(blocked.toLowerCase())) return true;
    }
    return false;
  }

  return {
    id: "tatya-background-processes",
    name: "Background Processes",

    async activate(ctx: PluginContext) {
      // run_background
      ctx.registerTool(
        "run_background",
        "Spawn a shell command in the background. Returns a process ID that you can use with poll_process, kill_process, or list_background to monitor it. Use this for long-running commands that would exceed the 30s tool timeout.",
        {
          type: "object",
          properties: {
            command: { type: "string", description: "Shell command to run in the background" },
          },
          required: ["command"],
        },
        async (args) => {
          const command = String(args.command).trim();
          if (!command) throw new Error("Command cannot be empty");
          if (isCommandBlocked(command)) {
            throw new Error(`Command blocked by security policy: "${command}"`);
          }

          const id = randomUUID().slice(0, 8);
          const proc = spawn("sh", ["-c", command], {
            stdio: ["ignore", "pipe", "pipe"],
            detached: false,
          });

          const entry: ManagedProcess = {
            id,
            command,
            pid: proc.pid!,
            status: "running",
            exitCode: null,
            startedAt: Date.now(),
            stdout: new RingBuffer(),
            stderr: new RingBuffer(),
            proc,
          };

          proc.stdout?.on("data", (chunk: Buffer) => {
            entry.stdout.append(chunk.toString());
          });
          proc.stderr?.on("data", (chunk: Buffer) => {
            entry.stderr.append(chunk.toString());
          });

          proc.on("close", (code, signal) => {
            entry.status = signal ? "killed" : "exited";
            entry.exitCode = code;
            entry.endedAt = Date.now();
          });

          proc.on("error", (err) => {
            entry.status = "exited";
            entry.exitCode = -1;
            entry.endedAt = Date.now();
            entry.stderr.append(`Process error: ${err.message}`);
          });

          processes.set(id, entry);
          ctx.logger.info({ id, pid: proc.pid, command: command.slice(0, 80) }, "Background process spawned");

          return JSON.stringify({
            id,
            pid: proc.pid,
            status: "running",
            command: command.slice(0, 200),
          });
        },
      );

      // poll_process
      ctx.registerTool(
        "poll_process",
        "Check the status of a background process and get its recent output.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Process ID from run_background" },
            lines: { type: "string", description: "Number of output lines to return (default: 50)" },
          },
          required: ["id"],
        },
        async (args) => {
          const id = String(args.id);
          const lines = parseInt(String(args.lines ?? "50"), 10) || 50;
          const entry = processes.get(id);
          if (!entry) return JSON.stringify({ error: `Process not found: ${id}` });

          return JSON.stringify({
            id: entry.id,
            command: entry.command.slice(0, 200),
            pid: entry.pid,
            status: entry.status,
            exitCode: entry.exitCode,
            startedAt: new Date(entry.startedAt).toISOString(),
            endedAt: entry.endedAt ? new Date(entry.endedAt).toISOString() : null,
            runtimeMs: (entry.endedAt ?? Date.now()) - entry.startedAt,
            stdout: entry.stdout.lastNLines(lines),
            stderr: entry.stderr.lastNLines(Math.min(lines, 20)),
          });
        },
      );

      // kill_process
      ctx.registerTool(
        "kill_process",
        "Send a signal to a background process. Defaults to SIGTERM; use signal='SIGKILL' for force kill.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Process ID from run_background" },
            signal: { type: "string", description: "Signal to send: SIGTERM (default) or SIGKILL" },
          },
          required: ["id"],
        },
        async (args) => {
          const id = String(args.id);
          const signal = String(args.signal ?? "SIGTERM").toUpperCase();
          const entry = processes.get(id);
          if (!entry) return JSON.stringify({ error: `Process not found: ${id}` });

          if (entry.status !== "running") {
            return JSON.stringify({
              id,
              status: entry.status,
              exitCode: entry.exitCode,
              message: "Process is not running",
            });
          }

          const sig = signal === "SIGKILL" ? "SIGKILL" : "SIGTERM";
          try {
            entry.proc.kill(sig);
            ctx.logger.info({ id, pid: entry.pid, signal: sig }, "Signal sent to background process");
            return JSON.stringify({ id, signal: sig, sent: true });
          } catch (err) {
            return JSON.stringify({ id, signal: sig, sent: false, error: (err as Error).message });
          }
        },
      );

      // list_background
      ctx.registerTool(
        "list_background",
        "List all managed background processes with their status.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          if (processes.size === 0) return "No background processes.";

          const list = Array.from(processes.values()).map((p) => ({
            id: p.id,
            command: p.command.slice(0, 100),
            pid: p.pid,
            status: p.status,
            exitCode: p.exitCode,
            startedAt: new Date(p.startedAt).toISOString(),
            endedAt: p.endedAt ? new Date(p.endedAt).toISOString() : null,
            runtimeMs: (p.endedAt ?? Date.now()) - p.startedAt,
          }));

          return JSON.stringify(list, null, 2);
        },
      );

      // Cleanup service — remove completed entries older than 1 hour
      ctx.registerService(
        "background-process-cleanup",
        async () => {
          cleanupInterval = setInterval(() => {
            const cutoff = Date.now() - 60 * 60 * 1000;
            for (const [id, entry] of processes) {
              if (entry.status !== "running" && (entry.endedAt ?? 0) < cutoff) {
                processes.delete(id);
              }
            }
          }, 10 * 60 * 1000);
        },
        async () => {
          if (cleanupInterval) clearInterval(cleanupInterval);
          // Kill all running processes on shutdown
          for (const entry of processes.values()) {
            if (entry.status === "running") {
              try {
                entry.proc.kill("SIGTERM");
              } catch { /* ignore */ }
            }
          }
        },
      );

      ctx.logger.info("4 background process tools registered");
    },
  };
}
