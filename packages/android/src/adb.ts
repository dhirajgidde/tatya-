import { execFile } from "node:child_process";
import type { AdbExecResult, AdbClientOptions, AndroidDevice } from "./types.js";
import { ADB_BLOCKED_COMMANDS } from "./types.js";

/**
 * Low-level ADB command executor.
 * Uses execFile (not exec) for safety — args are passed as an array, not a shell string.
 */
export class AdbClient {
  readonly adbPath: string;
  serial: string | undefined;
  readonly timeout: number;
  readonly maxOutputBytes: number;

  constructor(opts: AdbClientOptions = {}) {
    this.adbPath = opts.adbPath ?? "adb";
    this.serial = opts.serial;
    this.timeout = opts.timeout ?? 15_000;
    this.maxOutputBytes = opts.maxOutputBytes ?? 50_000;
  }

  /**
   * Execute a raw ADB command.
   * If a serial is set, `-s <serial>` is prepended automatically.
   */
  async exec(args: string[], timeoutMs?: number): Promise<AdbExecResult> {
    const fullArgs = this.serial ? ["-s", this.serial, ...args] : args;
    const timeout = timeoutMs ?? this.timeout;

    return new Promise((resolve, reject) => {
      execFile(
        this.adbPath,
        fullArgs,
        { timeout, maxBuffer: 2 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error && !stdout && !stderr) {
            reject(new Error(`ADB command failed: ${error.message}`));
            return;
          }
          resolve({
            stdout: this.truncate(stdout),
            stderr: this.truncate(stderr),
            exitCode: error ? (error as NodeJS.ErrnoException & { code?: number }).code as unknown as number ?? 1 : 0,
          });
        },
      );
    });
  }

  /**
   * Execute a shell command on the device.
   * Checks against blocked commands before execution.
   */
  async shell(command: string, timeoutMs?: number): Promise<string> {
    this.checkBlocked(command);
    const result = await this.exec(["shell", command], timeoutMs);
    if (result.stderr && !result.stdout) {
      throw new Error(`ADB shell error: ${result.stderr}`);
    }
    return result.stdout;
  }

  /** Connect to a device over TCP/IP. */
  async connect(host: string, port: number = 5555): Promise<string> {
    const result = await this.exec(["connect", `${host}:${port}`]);
    const output = result.stdout.trim();
    if (output.includes("connected to") || output.includes("already connected")) {
      this.serial = `${host}:${port}`;
      return output;
    }
    throw new Error(`Failed to connect: ${output}`);
  }

  /** Disconnect from device(s). */
  async disconnect(target?: string): Promise<string> {
    const args = target ? ["disconnect", target] : ["disconnect"];
    const result = await this.exec(args);
    return result.stdout.trim();
  }

  /** List connected devices. */
  async devices(): Promise<AndroidDevice[]> {
    const result = await this.exec(["devices", "-l"]);
    const lines = result.stdout.trim().split("\n").slice(1); // skip header
    const devices: AndroidDevice[] = [];

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      const parts = trimmed.split(/\s+/);
      if (parts.length < 2) continue;

      const serial = parts[0];
      const state = parts[1];
      const props: Record<string, string> = {};

      for (let i = 2; i < parts.length; i++) {
        const kv = parts[i].split(":");
        if (kv.length === 2) {
          props[kv[0]] = kv[1];
        }
      }

      devices.push({
        serial,
        state,
        model: props.model,
        product: props.product,
        transportId: props.transport_id,
      });
    }

    return devices;
  }

  /** Push a file to the device. */
  async push(local: string, remote: string): Promise<string> {
    const result = await this.exec(["push", local, remote], 60_000);
    return result.stdout.trim() || result.stderr.trim();
  }

  /** Pull a file from the device. */
  async pull(remote: string, local: string): Promise<string> {
    const result = await this.exec(["pull", remote, local], 60_000);
    return result.stdout.trim() || result.stderr.trim();
  }

  /** Check if a command contains blocked patterns. */
  checkBlocked(command: string): void {
    const lower = command.toLowerCase();
    for (const blocked of ADB_BLOCKED_COMMANDS) {
      if (lower.includes(blocked.toLowerCase())) {
        throw new Error(`Blocked command: "${blocked}" is not allowed for safety`);
      }
    }
  }

  /** Truncate output to maxOutputBytes. */
  private truncate(content: string): string {
    if (Buffer.byteLength(content, "utf-8") <= this.maxOutputBytes) return content;
    const buf = Buffer.from(content, "utf-8");
    return buf.subarray(0, this.maxOutputBytes).toString("utf-8") + "\n... [output truncated]";
  }
}
