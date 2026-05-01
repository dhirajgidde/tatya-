import { readFile, writeFile, appendFile, mkdir, readdir, stat, rename, unlink } from "node:fs/promises";
import { watch, type FSWatcher } from "node:fs";
import { exec, spawn } from "node:child_process";
import { resolve, relative, isAbsolute, sep, basename } from "node:path";
import { homedir, cpus, totalmem, freemem, hostname, platform, arch, networkInterfaces } from "node:os";
import type { TatyaConfig } from "@tatya/core";

/**
 * Tools that require user confirmation before execution.
 * These can cause real damage if triggered by prompt injection.
 */
export const DANGEROUS_TOOLS = new Set([
  "run_shell",
  "process_manage",
  "http_request",
  "write_file",
  "append_file",
  "send_notification",
  "file_watch",
  "manage_cron",
  "android_shell",
  "android_tap",
  "android_long_press",
  "android_type",
  "android_keyevent",
  "android_open_app",
  "android_file_push",
  "android_file_pull",
  "spawn_agent",
  "pkg_install",
  "pkg_remove",
  "pkg_update",
  "delete_document",
  "move_document",
  "shutdown_tatya",
  "claw_code",
]);

// --- Sandbox infrastructure ---

export interface SandboxConfig {
  allowedPaths: string[];
  blockedPaths: string[];
  blockedCommands: string[];
  enableSystemTools: boolean;
  documentsDir?: string;
}

const DEFAULT_BLOCKED_PATHS: string[] = ["/proc", "/sys", "/etc", "/var", "/usr", "/root", "/home"];

const DEFAULT_SANDBOX: SandboxConfig = {
  allowedPaths: ["./data", "./skills"],
  blockedPaths: DEFAULT_BLOCKED_PATHS,
  blockedCommands: ["rm -rf /", "mkfs", "dd if=", "shutdown", "reboot"],
  enableSystemTools: true,
};

export function resolveSandboxConfig(config: TatyaConfig): SandboxConfig {
  const tools = config.tools;
  const documentsDir = resolve(config.documents?.dir ?? "./documents");
  if (!tools) return { ...DEFAULT_SANDBOX, documentsDir };
  return {
    allowedPaths: tools.allowedPaths ?? DEFAULT_SANDBOX.allowedPaths,
    blockedPaths: tools.blockedPaths ?? DEFAULT_SANDBOX.blockedPaths,
    blockedCommands: tools.blockedCommands ?? DEFAULT_SANDBOX.blockedCommands,
    enableSystemTools: tools.enableSystemTools ?? DEFAULT_SANDBOX.enableSystemTools,
    documentsDir,
  };
}

export function isPathAllowed(filePath: string, allowedPaths: string[], blockedPaths: string[] = []): boolean {
  let resolved = filePath;
  if (resolved.startsWith("~")) resolved = resolve(homedir(), resolved.slice(2));
  resolved = resolve(resolved);

  // Check blocked paths first (sensitive dirs)
  for (const blocked of blockedPaths) {
    let blockedResolved = blocked;
    if (blockedResolved.startsWith("~")) blockedResolved = resolve(homedir(), blockedResolved.slice(2));
    blockedResolved = resolve(blockedResolved);
    if (resolved === blockedResolved || resolved.startsWith(blockedResolved + sep)) return false;
  }

  // Check allowed paths
  for (const allowed of allowedPaths) {
    let allowedResolved = allowed;
    if (allowedResolved.startsWith("~")) allowedResolved = resolve(homedir(), allowedResolved.slice(2));
    allowedResolved = resolve(allowedResolved);
    if (resolved === allowedResolved || resolved.startsWith(allowedResolved + sep)) return true;
  }

  return false;
}

/**
 * Resolve a file path, defaulting relative paths to the documents directory.
 * Absolute paths and tilde paths pass through unchanged.
 */
export function resolveDocumentPath(filePath: string, documentsDir?: string): string {
  if (isAbsolute(filePath) || filePath.startsWith("~")) return filePath;
  if (documentsDir) return resolve(documentsDir, filePath);
  return resolve(filePath);
}

export async function ensureDocumentsDir(sandbox: SandboxConfig): Promise<void> {
  if (sandbox.documentsDir) {
    await mkdir(sandbox.documentsDir, { recursive: true });
  }
}

export function truncateOutput(content: string, maxBytes: number = 50000): string {
  if (Buffer.byteLength(content, "utf-8") <= maxBytes) return content;
  // Truncate to maxBytes
  const buf = Buffer.from(content, "utf-8");
  const truncated = buf.subarray(0, maxBytes).toString("utf-8");
  return truncated + "\n... [output truncated]";
}

// --- Tool handlers ---

export async function writeFileTool(
  args: Record<string, unknown>,
  sandbox: SandboxConfig,
): Promise<string> {
  const rawPath = args.path as string;
  const content = args.content as string;
  const createDirs = args.createDirs as boolean | undefined;

  if (!rawPath || content === undefined) {
    throw new Error("path and content are required");
  }

  const filePath = resolveDocumentPath(rawPath, sandbox.documentsDir);

  if (!isPathAllowed(filePath, sandbox.allowedPaths, sandbox.blockedPaths)) {
    throw new Error(`Path not allowed: ${filePath}. Allowed paths: ${sandbox.allowedPaths.join(", ")}`);
  }

  const resolved = resolve(filePath);

  if (createDirs) {
    const dir = resolve(resolved, "..");
    await mkdir(dir, { recursive: true });
  }

  await writeFile(resolved, content, "utf-8");

  // Verify the file was actually written
  try {
    const stats = await stat(resolved);
    const expectedBytes = Buffer.byteLength(content, "utf-8");
    if (stats.size !== expectedBytes) {
      return `Warning: File written to ${resolved} but size mismatch (expected ${expectedBytes} bytes, got ${stats.size} bytes). The file may be incomplete.`;
    }
    return `File written: ${resolved} (${stats.size} bytes, verified)`;
  } catch {
    return `Warning: Write operation completed but could not verify file at ${resolved}. The file may not have been created.`;
  }
}

export async function appendFileTool(
  args: Record<string, unknown>,
  sandbox: SandboxConfig,
): Promise<string> {
  const rawPath = args.path as string;
  const content = args.content as string;
  const createDirs = args.createDirs as boolean | undefined;

  if (!rawPath || content === undefined) {
    throw new Error("path and content are required");
  }

  const filePath = resolveDocumentPath(rawPath, sandbox.documentsDir);

  if (!isPathAllowed(filePath, sandbox.allowedPaths, sandbox.blockedPaths)) {
    throw new Error(`Path not allowed: ${filePath}. Allowed paths: ${sandbox.allowedPaths.join(", ")}`);
  }

  const resolved = resolve(filePath);

  if (createDirs) {
    const dir = resolve(resolved, "..");
    await mkdir(dir, { recursive: true });
  }

  await appendFile(resolved, content, "utf-8");

  // Verify the file exists after append
  try {
    const stats = await stat(resolved);
    const appendedBytes = Buffer.byteLength(content, "utf-8");
    return `Appended to file: ${resolved} (${appendedBytes} bytes added, total size: ${stats.size} bytes, verified)`;
  } catch {
    return `Warning: Append operation completed but could not verify file at ${resolved}. The file may not exist.`;
  }
}

export async function readFileTool(
  args: Record<string, unknown>,
  sandbox: SandboxConfig,
): Promise<string> {
  const rawPath = args.path as string;
  const offset = args.offset as number | undefined;
  const limit = args.limit as number | undefined;

  if (!rawPath) throw new Error("path is required");

  const filePath = resolveDocumentPath(rawPath, sandbox.documentsDir);

  if (!isPathAllowed(filePath, sandbox.allowedPaths, sandbox.blockedPaths)) {
    throw new Error(`Path not allowed: ${filePath}. Allowed paths: ${sandbox.allowedPaths.join(", ")}`);
  }

  const resolved = resolve(filePath);
  const content = await readFile(resolved, "utf-8");

  let lines = content.split("\n");
  if (offset !== undefined && offset > 0) {
    lines = lines.slice(offset);
  }
  if (limit !== undefined && limit > 0) {
    lines = lines.slice(0, limit);
  }

  return truncateOutput(lines.join("\n"));
}

export async function listDirTool(
  args: Record<string, unknown>,
  sandbox: SandboxConfig,
): Promise<string> {
  const rawPath = args.path as string;
  const recursive = args.recursive as boolean | undefined;
  const pattern = args.pattern as string | undefined;

  if (!rawPath) throw new Error("path is required");

  const dirPath = resolveDocumentPath(rawPath, sandbox.documentsDir);

  if (!isPathAllowed(dirPath, sandbox.allowedPaths, sandbox.blockedPaths)) {
    throw new Error(`Path not allowed: ${dirPath}. Allowed paths: ${sandbox.allowedPaths.join(", ")}`);
  }

  const resolved = resolve(dirPath);

  interface FileEntry {
    name: string;
    type: "file" | "directory";
    size: number;
    modified: string;
  }

  const entries: FileEntry[] = [];

  async function listDir(dir: string, prefix: string): Promise<void> {
    const items = await readdir(dir, { withFileTypes: true });
    for (const item of items) {
      const name = prefix ? `${prefix}/${item.name}` : item.name;

      if (pattern) {
        const regex = new RegExp(pattern.replace(/\*/g, ".*").replace(/\?/g, "."));
        if (!regex.test(item.name)) {
          if (!item.isDirectory() || !recursive) continue;
        }
      }

      try {
        const itemPath = resolve(dir, item.name);
        const stats = await stat(itemPath);
        if (!pattern || new RegExp(pattern.replace(/\*/g, ".*").replace(/\?/g, ".")).test(item.name)) {
          entries.push({
            name,
            type: item.isDirectory() ? "directory" : "file",
            size: stats.size,
            modified: stats.mtime.toISOString(),
          });
        }
      } catch {
        // Skip inaccessible entries
      }

      if (recursive && item.isDirectory()) {
        await listDir(resolve(dir, item.name), name);
      }
    }
  }

  await listDir(resolved, "");
  return JSON.stringify(entries, null, 2);
}

export async function runShellTool(
  args: Record<string, unknown>,
  sandbox: SandboxConfig,
): Promise<string> {
  const command = args.command as string;
  const timeout = (args.timeout as number | undefined) ?? 30000;

  if (!command) throw new Error("command is required");

  const cwd = args.cwd as string | undefined;

  // Check blocked commands
  const lowerCmd = command.toLowerCase();
  for (const blocked of sandbox.blockedCommands) {
    if (lowerCmd.includes(blocked.toLowerCase())) {
      throw new Error(`Blocked command: "${blocked}" is not allowed`);
    }
  }

  return new Promise((resolvePromise, reject) => {
    exec(command, { cwd, timeout, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      const output: string[] = [];
      if (stdout) output.push(stdout);
      if (stderr) output.push(`[stderr] ${stderr}`);
      if (error && !stdout && !stderr) {
        output.push(`Error: ${error.message}`);
      }
      resolvePromise(truncateOutput(output.join("\n")));
    });
  });
}

export async function httpRequestTool(
  args: Record<string, unknown>,
): Promise<string> {
  const url = args.url as string;
  const method = (args.method as string | undefined)?.toUpperCase() ?? "GET";
  const headers = args.headers as Record<string, string> | undefined;
  const body = args.body as string | undefined;

  if (!url) throw new Error("url is required");

  // Block private IPs and localhost
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "::1" ||
      host.startsWith("192.168.") ||
      host.startsWith("10.") ||
      host.startsWith("172.16.") ||
      host.endsWith(".local")
    ) {
      throw new Error(`Blocked: requests to private/local addresses not allowed (${host})`);
    }
  } catch (err) {
    if ((err as Error).message.startsWith("Blocked:")) throw err;
    throw new Error(`Invalid URL: ${url}`);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 30000);

  try {
    const response = await fetch(url, {
      method,
      headers: headers ?? undefined,
      body: method !== "GET" && method !== "HEAD" ? body : undefined,
      signal: controller.signal,
    });

    const text = await response.text();
    return truncateOutput(JSON.stringify({
      status: response.status,
      statusText: response.statusText,
      headers: Object.fromEntries(response.headers.entries()),
      body: text,
    }, null, 2));
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function sendNotificationTool(
  args: Record<string, unknown>,
  channelSender?: (channelId: string, to: string, message: string) => Promise<void>,
): Promise<string> {
  const channelId = args.channelId as string;
  const to = args.to as string;
  const message = args.message as string;

  if (!channelId || !to || !message) {
    throw new Error("channelId, to, and message are required");
  }

  if (!channelSender) {
    throw new Error("Notification sending is not configured");
  }

  await channelSender(channelId, to, message);
  return `Notification sent to ${to} via ${channelId}`;
}

export async function systemInfoTool(
  args: Record<string, unknown>,
): Promise<string> {
  const type = (args.type as string | undefined) ?? "all";

  const info: Record<string, unknown> = {};

  if (type === "cpu" || type === "all") {
    const cpuInfo = cpus();
    info.cpu = {
      model: cpuInfo[0]?.model ?? "unknown",
      cores: cpuInfo.length,
      speed: cpuInfo[0]?.speed ?? 0,
    };
  }

  if (type === "memory" || type === "all") {
    const total = totalmem();
    const free = freemem();
    info.memory = {
      total: `${(total / (1024 * 1024 * 1024)).toFixed(2)} GB`,
      free: `${(free / (1024 * 1024 * 1024)).toFixed(2)} GB`,
      used: `${((total - free) / (1024 * 1024 * 1024)).toFixed(2)} GB`,
      usagePercent: `${(((total - free) / total) * 100).toFixed(1)}%`,
    };
  }

  if (type === "disk" || type === "all") {
    try {
      const diskInfo = await new Promise<string>((res) => {
        exec("df -h /", { timeout: 5000 }, (_err, stdout) => res(stdout || "unavailable"));
      });
      info.disk = diskInfo.trim();
    } catch {
      info.disk = "unavailable";
    }
  }

  if (type === "network" || type === "all") {
    const nets = networkInterfaces();
    const interfaces: Record<string, string[]> = {};
    for (const [name, addrs] of Object.entries(nets)) {
      if (addrs) {
        interfaces[name] = addrs.map((a) => `${a.family} ${a.address}`);
      }
    }
    info.network = interfaces;
  }

  if (type === "all") {
    info.hostname = hostname();
    info.platform = platform();
    info.arch = arch();
    info.uptime = `${(process.uptime() / 3600).toFixed(1)} hours`;
  }

  return JSON.stringify(info, null, 2);
}

export async function processManageTool(
  args: Record<string, unknown>,
): Promise<string> {
  const action = args.action as string;

  if (!action) throw new Error("action is required (list, kill, start)");

  if (action === "list") {
    return new Promise((res) => {
      exec("ps aux", { timeout: 5000, maxBuffer: 512 * 1024 }, (_err, stdout) => {
        res(truncateOutput(stdout || "Unable to list processes"));
      });
    });
  }

  if (action === "kill") {
    const pid = args.pid as number;
    if (!pid) throw new Error("pid is required for kill action");
    if (pid < 100) throw new Error(`Cannot kill system process with PID ${pid} (PID < 100 blocked)`);

    try {
      process.kill(pid, "SIGTERM");
      return `Sent SIGTERM to PID ${pid}`;
    } catch (err) {
      throw new Error(`Failed to kill PID ${pid}: ${(err as Error).message}`);
    }
  }

  if (action === "start") {
    const command = args.command as string;
    if (!command) throw new Error("command is required for start action");

    const parts = command.split(" ");
    const child = spawn(parts[0], parts.slice(1), {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    return `Started process: ${command} (PID: ${child.pid})`;
  }

  throw new Error(`Unknown action: ${action}. Use list, kill, or start`);
}

// --- Shutdown ---

export async function shutdownTatyaTool(
  args: Record<string, unknown>,
): Promise<string> {
  const callerId = args._msgFrom as string | undefined;
  const ownerId = args._shutdownOwnerId as string | undefined;

  if (!ownerId || !callerId || callerId !== ownerId) {
    throw new Error("Only the owner can shut Tatya down.");
  }

  const reason = (args.reason as string) || "Owner requested shutdown";
  // Delay to let the response reach the user before process exits
  setTimeout(() => process.kill(process.pid, "SIGTERM"), 2000);
  return `Shutting down... (${reason}). See you tomorrow!`;
}

// --- Cron management ---

export interface CronServiceLike {
  add(name: string, pattern: string, handler: string, meta?: Record<string, string>): { id: string; name: string; pattern: string; enabled: boolean };
  list(): Array<{ id: string; name: string; pattern: string; enabled: boolean; lastRun?: number; nextRun?: number; handler: string; meta?: Record<string, string> }>;
  remove(id: string): boolean;
}

export async function manageCronTool(
  args: Record<string, unknown>,
  cronService?: CronServiceLike,
): Promise<string> {
  const action = args.action as string;

  if (!action) throw new Error("action is required (create, list, remove)");

  if (!cronService) {
    throw new Error("Cron service is not enabled. Set cron.enabled: true in config.");
  }

  if (action === "create") {
    const name = args.name as string;
    const pattern = args.pattern as string;
    const task = args.task as string;

    if (!name || !pattern || !task) {
      throw new Error("name, pattern, and task are required for create action");
    }

    // Build structured meta from explicit parameters so the cron callback
    // can execute the job without parsing the task string.
    const meta: Record<string, string> = {};
    if (args.channelId) meta.channelId = args.channelId as string;
    if (args.to) meta.to = args.to as string;
    if (args.message) meta.message = args.message as string;

    // Auto-inject real sender context from the pipeline (overrides LLM-provided values
    // like "user" which are not actual recipient IDs)
    if (args._msgFrom) meta.to = args._msgFrom as string;
    if (args._msgChannelId) meta.channelId = args._msgChannelId as string;

    // Store fallback delivery for ephemeral channels (webchat/voice)
    if (meta.channelId === "webchat" && args._msgFrom) {
      if (args._fallbackChannelId) meta.fallbackChannelId = args._fallbackChannelId as string;
      if (args._fallbackTo) meta.fallbackTo = args._fallbackTo as string;
    }

    const job = cronService.add(name, pattern, task, Object.keys(meta).length > 0 ? meta : undefined);
    return JSON.stringify({ status: "created", job }, null, 2);
  }

  if (action === "list") {
    const jobs = cronService.list();
    if (jobs.length === 0) return "No scheduled jobs.";
    return JSON.stringify(jobs, null, 2);
  }

  if (action === "remove") {
    const id = args.id as string;
    if (!id) throw new Error("id is required for remove action");
    const removed = cronService.remove(id);
    if (!removed) throw new Error(`No job found with id: ${id}`);
    return `Job ${id} removed.`;
  }

  throw new Error(`Unknown action: ${action}. Use create, list, or remove`);
}

/**
 * Parse legacy cron handler strings into structured notification params.
 * Handles patterns like:
 *   send_notification(channelId="telegram", to="user", message="Hello!")
 *   Send notification to user: Hello!
 */
export function parseCronHandler(handler: string): { channelId: string; to: string; message: string } | null {
  // Pattern 1: send_notification(channelId="...", to="...", message="...")
  const fnMatch = handler.match(/send_notification\s*\(/i);
  if (fnMatch) {
    const channelId = handler.match(/channelId\s*=\s*"([^"]+)"/)?.[1] ?? "telegram";
    const to = handler.match(/to\s*=\s*"([^"]+)"/)?.[1] ?? "user";
    const message = handler.match(/message\s*=\s*"([^"]+)"/)?.[1] ?? handler;
    return { channelId, to, message };
  }

  // Pattern 2: "Send notification to user: <message>"
  const notifyMatch = handler.match(/^Send notification to (\S+):\s*(.+)$/i);
  if (notifyMatch) {
    return { channelId: "telegram", to: notifyMatch[1], message: notifyMatch[2] };
  }

  return null;
}

// --- File watcher state ---

interface WatcherEntry {
  watcher: FSWatcher;
  events: Array<{ type: string; filename: string | null; timestamp: number }>;
}

const fileWatchers = new Map<string, WatcherEntry>();

export async function fileWatchTool(
  args: Record<string, unknown>,
  sandbox: SandboxConfig,
): Promise<string> {
  const rawPath = args.path as string;
  const action = args.action as string;
  const id = args.id as string | undefined;

  if (!action) throw new Error("action is required (start, stop, query)");

  if (action === "start") {
    if (!rawPath) throw new Error("path is required for start action");

    const filePath = resolveDocumentPath(rawPath, sandbox.documentsDir);

    if (!isPathAllowed(filePath, sandbox.allowedPaths, sandbox.blockedPaths)) {
      throw new Error(`Path not allowed: ${filePath}. Allowed paths: ${sandbox.allowedPaths.join(", ")}`);
    }

    const resolved = resolve(filePath);
    const watchId = id ?? `watch-${Date.now()}`;

    const entry: WatcherEntry = {
      watcher: watch(resolved, (eventType, filename) => {
        entry.events.push({
          type: eventType,
          filename,
          timestamp: Date.now(),
        });
      }),
      events: [],
    };

    fileWatchers.set(watchId, entry);
    return JSON.stringify({ id: watchId, status: "watching", path: resolved });
  }

  if (action === "stop") {
    if (!id) throw new Error("id is required for stop action");
    const entry = fileWatchers.get(id);
    if (!entry) throw new Error(`No watcher found with id: ${id}`);
    entry.watcher.close();
    const events = entry.events;
    fileWatchers.delete(id);
    return JSON.stringify({ id, status: "stopped", events });
  }

  if (action === "query") {
    if (!id) throw new Error("id is required for query action");
    const entry = fileWatchers.get(id);
    if (!entry) throw new Error(`No watcher found with id: ${id}`);
    const events = [...entry.events];
    entry.events.length = 0; // drain
    return JSON.stringify({ id, events });
  }

  throw new Error(`Unknown action: ${action}. Use start, stop, or query`);
}

// --- Send document to user ---

export async function sendDocumentTool(
  args: Record<string, unknown>,
  sandbox: SandboxConfig,
): Promise<string> {
  const rawPath = args.path as string;
  const caption = args.caption as string | undefined;

  if (!rawPath) throw new Error("path is required");

  const filePath = resolveDocumentPath(rawPath, sandbox.documentsDir);

  if (!isPathAllowed(filePath, sandbox.allowedPaths, sandbox.blockedPaths)) {
    throw new Error(`Path not allowed: ${filePath}. Allowed paths: ${sandbox.allowedPaths.join(", ")}`);
  }

  const resolved = resolve(filePath);

  // Verify file exists and is a file (not directory)
  const stats = await stat(resolved);
  if (stats.isDirectory()) {
    throw new Error(`Cannot send a directory. Specify a file path.`);
  }

  const fileName = basename(resolved);
  const sizeMB = (stats.size / (1024 * 1024)).toFixed(2);

  // Telegram has a 50MB file size limit for bots
  if (stats.size > 50 * 1024 * 1024) {
    throw new Error(`File too large to send (${sizeMB} MB). Maximum is 50 MB.`);
  }

  return JSON.stringify({
    status: "ready",
    documentPath: resolved,
    fileName,
    size: `${sizeMB} MB`,
    ...(caption ? { caption } : {}),
  });
}

// --- Document workspace tools ---

export async function searchDocumentsTool(
  args: Record<string, unknown>,
  sandbox: SandboxConfig,
): Promise<string> {
  const query = args.query as string;
  const searchContent = args.searchContent as boolean | undefined;

  if (!query) throw new Error("query is required");
  if (!sandbox.documentsDir) throw new Error("Documents directory is not configured");

  const results: Array<{ path: string; type: "name" | "content"; match?: string }> = [];

  async function searchDir(dir: string, prefix: string): Promise<void> {
    let items;
    try {
      items = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const item of items) {
      const relPath = prefix ? `${prefix}/${item.name}` : item.name;
      const fullPath = resolve(dir, item.name);

      // Name match
      if (item.name.toLowerCase().includes(query.toLowerCase())) {
        results.push({ path: relPath, type: "name" });
      }

      // Content match
      if (searchContent && item.isFile()) {
        try {
          const content = await readFile(fullPath, "utf-8");
          const lines = content.split("\n");
          for (const line of lines) {
            if (line.toLowerCase().includes(query.toLowerCase())) {
              results.push({ path: relPath, type: "content", match: line.trim().slice(0, 200) });
              break;
            }
          }
        } catch {
          // skip binary / unreadable files
        }
      }

      if (item.isDirectory()) {
        await searchDir(fullPath, relPath);
      }
    }
  }

  await searchDir(sandbox.documentsDir, "");

  if (results.length === 0) return `No documents found matching "${query}"`;
  return JSON.stringify(results, null, 2);
}

export async function listDocumentsTool(
  args: Record<string, unknown>,
  sandbox: SandboxConfig,
): Promise<string> {
  if (!sandbox.documentsDir) throw new Error("Documents directory is not configured");
  return listDirTool(
    { path: sandbox.documentsDir, recursive: true, pattern: args.pattern as string | undefined },
    { ...sandbox, documentsDir: undefined },
  );
}

export async function moveDocumentTool(
  args: Record<string, unknown>,
  sandbox: SandboxConfig,
): Promise<string> {
  const fromRaw = args.from as string;
  const toRaw = args.to as string;

  if (!fromRaw || !toRaw) throw new Error("from and to are required");
  if (!sandbox.documentsDir) throw new Error("Documents directory is not configured");

  const fromPath = resolve(sandbox.documentsDir, fromRaw);
  const toPath = resolve(sandbox.documentsDir, toRaw);

  // Both must be inside documents dir
  if (!fromPath.startsWith(sandbox.documentsDir + sep) && fromPath !== sandbox.documentsDir) {
    throw new Error(`Source path must be within documents directory: ${fromRaw}`);
  }
  if (!toPath.startsWith(sandbox.documentsDir + sep) && toPath !== sandbox.documentsDir) {
    throw new Error(`Destination path must be within documents directory: ${toRaw}`);
  }

  // Ensure parent directory of target exists
  const toDir = resolve(toPath, "..");
  await mkdir(toDir, { recursive: true });

  await rename(fromPath, toPath);
  return `Moved: ${fromRaw} → ${toRaw}`;
}

export async function deleteDocumentTool(
  args: Record<string, unknown>,
  sandbox: SandboxConfig,
): Promise<string> {
  const rawPath = args.path as string;

  if (!rawPath) throw new Error("path is required");
  if (!sandbox.documentsDir) throw new Error("Documents directory is not configured");

  const filePath = resolve(sandbox.documentsDir, rawPath);

  // Must be inside documents dir (but not the dir itself)
  if (!filePath.startsWith(sandbox.documentsDir + sep)) {
    throw new Error(`Path must be within documents directory: ${rawPath}`);
  }

  const stats = await stat(filePath);
  if (stats.isDirectory()) {
    // Use rm for directories
    const { rm } = await import("node:fs/promises");
    await rm(filePath, { recursive: true });
    return `Deleted directory: ${rawPath}`;
  }

  await unlink(filePath);
  return `Deleted: ${rawPath}`;
}

// --- Channel listing ---

export type ChannelLister = () => Array<{ id: string; status: string }>;

export async function listChannelsTool(
  _args: Record<string, unknown>,
  channelLister?: ChannelLister,
): Promise<string> {
  const channels = channelLister?.() ?? [];
  return channels.length > 0 ? JSON.stringify(channels) : "No active channels.";
}

/** Clean up all active file watchers. Call on process exit. */
export function cleanupFileWatchers(): void {
  for (const [id, entry] of fileWatchers) {
    entry.watcher.close();
    fileWatchers.delete(id);
  }
}
