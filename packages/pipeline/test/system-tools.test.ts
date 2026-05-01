import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  isPathAllowed,
  truncateOutput,
  resolveSandboxConfig,
  resolveDocumentPath,
  writeFileTool,
  readFileTool,
  listDirTool,
  runShellTool,
  httpRequestTool,
  systemInfoTool,
  processManageTool,
  fileWatchTool,
  cleanupFileWatchers,
  manageCronTool,
  parseCronHandler,
  searchDocumentsTool,
  moveDocumentTool,
  deleteDocumentTool,
  type SandboxConfig,
} from "../src/system-tools.js";
import type { TatyaConfig } from "@tatya/core";

// Helpers
function makeSandbox(tmpDir: string): SandboxConfig {
  return {
    allowedPaths: [tmpDir],
    blockedCommands: ["rm -rf /", "sudo", "shutdown", "reboot", "mkfs", "dd if="],
    enableSystemTools: true,
  };
}

describe("Sandbox: isPathAllowed", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tatya-sandbox-test-"));
  });

  it("allows paths within allowed directories", () => {
    expect(isPathAllowed(join(tmpDir, "file.txt"), [tmpDir])).toBe(true);
  });

  it("allows exact path match", () => {
    expect(isPathAllowed(tmpDir, [tmpDir])).toBe(true);
  });

  it("rejects paths outside allowed directories", () => {
    expect(isPathAllowed("/etc/passwd", [tmpDir])).toBe(false);
  });

  it("rejects path traversal with ..", () => {
    expect(isPathAllowed(join(tmpDir, "../../../etc/passwd"), [tmpDir])).toBe(false);
  });

  it("supports tilde expansion", () => {
    expect(isPathAllowed("~/some/path", ["~/some"])).toBe(true);
  });

  it("blocks paths in blockedPaths", () => {
    expect(isPathAllowed(join(tmpDir, "secret/key"), [tmpDir], [join(tmpDir, "secret")])).toBe(false);
  });

  it("blockedPaths takes priority over allowedPaths", () => {
    expect(isPathAllowed(join(tmpDir, "file.txt"), [tmpDir], [tmpDir])).toBe(false);
  });

  it("allows paths not in blockedPaths", () => {
    expect(isPathAllowed(join(tmpDir, "safe/file.txt"), [tmpDir], [join(tmpDir, "secret")])).toBe(true);
  });

  it("blocks ~/.ssh with tilde expansion", () => {
    expect(isPathAllowed("~/.ssh/id_rsa", ["~"], ["~/.ssh"])).toBe(false);
  });
});

describe("Sandbox: truncateOutput", () => {
  it("returns content unchanged if under limit", () => {
    expect(truncateOutput("hello", 100)).toBe("hello");
  });

  it("truncates content over limit", () => {
    const long = "x".repeat(200);
    const result = truncateOutput(long, 50);
    expect(result.length).toBeLessThan(200);
    expect(result).toContain("[output truncated]");
  });
});

describe("Sandbox: resolveSandboxConfig", () => {
  it("returns defaults when no tools config", () => {
    const config = { tools: undefined } as unknown as TatyaConfig;
    const sandbox = resolveSandboxConfig(config);
    expect(sandbox.allowedPaths).toEqual(["./data", "./skills"]);
    expect(sandbox.blockedPaths.length).toBeGreaterThan(0);
    expect(sandbox.enableSystemTools).toBe(true);
  });

  it("uses config values when provided", () => {
    const config = {
      tools: {
        allowedPaths: ["/tmp"],
        blockedPaths: ["/tmp/secret"],
        blockedCommands: ["rm"],
        enableSystemTools: false,
      },
    } as unknown as TatyaConfig;
    const sandbox = resolveSandboxConfig(config);
    expect(sandbox.allowedPaths).toEqual(["/tmp"]);
    expect(sandbox.blockedPaths).toEqual(["/tmp/secret"]);
    expect(sandbox.enableSystemTools).toBe(false);
  });
});

describe("write_file", () => {
  let tmpDir: string;
  let sandbox: SandboxConfig;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tatya-write-test-"));
    sandbox = makeSandbox(tmpDir);
  });

  it("writes a file successfully", async () => {
    const path = join(tmpDir, "test.txt");
    const result = await writeFileTool({ path, content: "hello world" }, sandbox);
    expect(result).toContain("File written");
    expect(readFileSync(path, "utf-8")).toBe("hello world");
  });

  it("creates directories when createDirs is true", async () => {
    const path = join(tmpDir, "sub", "dir", "test.txt");
    await writeFileTool({ path, content: "nested", createDirs: true }, sandbox);
    expect(readFileSync(path, "utf-8")).toBe("nested");
  });

  it("rejects paths outside sandbox", async () => {
    await expect(
      writeFileTool({ path: "/tmp/outside.txt", content: "bad" }, sandbox),
    ).rejects.toThrow("Path not allowed");
  });
});

describe("read_file", () => {
  let tmpDir: string;
  let sandbox: SandboxConfig;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tatya-read-test-"));
    sandbox = makeSandbox(tmpDir);
  });

  it("reads a file successfully", async () => {
    const path = join(tmpDir, "test.txt");
    writeFileSync(path, "line1\nline2\nline3");
    const result = await readFileTool({ path }, sandbox);
    expect(result).toContain("line1");
    expect(result).toContain("line3");
  });

  it("supports offset and limit", async () => {
    const path = join(tmpDir, "test.txt");
    writeFileSync(path, "line0\nline1\nline2\nline3\nline4");
    const result = await readFileTool({ path, offset: 1, limit: 2 }, sandbox);
    expect(result).toContain("line1");
    expect(result).toContain("line2");
    expect(result).not.toContain("line0");
    expect(result).not.toContain("line3");
  });

  it("truncates large files", async () => {
    const path = join(tmpDir, "big.txt");
    writeFileSync(path, "x".repeat(100000));
    const result = await readFileTool({ path }, sandbox);
    expect(result).toContain("[output truncated]");
  });

  it("rejects paths outside sandbox", async () => {
    await expect(
      readFileTool({ path: "/etc/passwd" }, sandbox),
    ).rejects.toThrow("Path not allowed");
  });
});

describe("list_dir", () => {
  let tmpDir: string;
  let sandbox: SandboxConfig;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tatya-list-test-"));
    sandbox = makeSandbox(tmpDir);
    writeFileSync(join(tmpDir, "a.txt"), "a");
    writeFileSync(join(tmpDir, "b.json"), "b");
    mkdirSync(join(tmpDir, "sub"));
    writeFileSync(join(tmpDir, "sub", "c.txt"), "c");
  });

  it("lists directory contents", async () => {
    const result = await listDirTool({ path: tmpDir }, sandbox);
    const parsed = JSON.parse(result);
    expect(parsed.length).toBeGreaterThanOrEqual(3);
    expect(parsed.some((e: { name: string }) => e.name === "a.txt")).toBe(true);
  });

  it("lists recursively", async () => {
    const result = await listDirTool({ path: tmpDir, recursive: true }, sandbox);
    const parsed = JSON.parse(result);
    expect(parsed.some((e: { name: string }) => e.name === "sub/c.txt")).toBe(true);
  });

  it("filters with pattern", async () => {
    const result = await listDirTool({ path: tmpDir, pattern: "*.txt" }, sandbox);
    const parsed = JSON.parse(result);
    expect(parsed.every((e: { name: string }) => e.name.endsWith(".txt"))).toBe(true);
  });
});

describe("run_shell", () => {
  let sandbox: SandboxConfig;

  beforeEach(() => {
    sandbox = makeSandbox("/tmp");
  });

  it("executes a command", async () => {
    const result = await runShellTool({ command: "echo hello" }, sandbox);
    expect(result.trim()).toBe("hello");
  });

  it("blocks dangerous commands", async () => {
    await expect(
      runShellTool({ command: "sudo rm -rf /" }, sandbox),
    ).rejects.toThrow("Blocked command");
  });

  it("respects timeout", async () => {
    const result = await runShellTool({ command: "sleep 0.1 && echo done", timeout: 5000 }, sandbox);
    expect(result.trim()).toBe("done");
  });
});

describe("http_request", () => {
  it("blocks localhost requests", async () => {
    await expect(
      httpRequestTool({ url: "http://localhost:3000" }),
    ).rejects.toThrow("Blocked");
  });

  it("blocks 127.0.0.1 requests", async () => {
    await expect(
      httpRequestTool({ url: "http://127.0.0.1:8080/api" }),
    ).rejects.toThrow("Blocked");
  });
});

describe("system_info", () => {
  it("returns CPU info", async () => {
    const result = await systemInfoTool({ type: "cpu" });
    const parsed = JSON.parse(result);
    expect(parsed.cpu).toBeDefined();
    expect(parsed.cpu.cores).toBeGreaterThan(0);
  });

  it("returns all info", async () => {
    const result = await systemInfoTool({ type: "all" });
    const parsed = JSON.parse(result);
    expect(parsed.cpu).toBeDefined();
    expect(parsed.memory).toBeDefined();
    expect(parsed.hostname).toBeDefined();
  });
});

describe("process_manage", () => {
  it("lists processes", async () => {
    const result = await processManageTool({ action: "list" });
    expect(result).toContain("PID");
  });

  it("blocks killing system PIDs", async () => {
    await expect(
      processManageTool({ action: "kill", pid: 1 }),
    ).rejects.toThrow("PID < 100 blocked");
  });
});

describe("file_watch", () => {
  let tmpDir: string;
  let sandbox: SandboxConfig;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tatya-watch-test-"));
    sandbox = makeSandbox(tmpDir);
  });

  afterEach(() => {
    cleanupFileWatchers();
  });

  it("starts and stops a watcher", async () => {
    const startResult = await fileWatchTool({ path: tmpDir, action: "start", id: "test-1" }, sandbox);
    const parsed = JSON.parse(startResult);
    expect(parsed.status).toBe("watching");
    expect(parsed.id).toBe("test-1");

    const stopResult = await fileWatchTool({ action: "stop", id: "test-1" }, sandbox);
    const stopParsed = JSON.parse(stopResult);
    expect(stopParsed.status).toBe("stopped");
  });

  it("rejects watching outside sandbox", async () => {
    await expect(
      fileWatchTool({ path: "/etc", action: "start" }, sandbox),
    ).rejects.toThrow("Path not allowed");
  });
});

describe("parseCronHandler", () => {
  it("parses send_notification function-style handler", () => {
    const result = parseCronHandler(
      'send_notification(channelId="telegram", to="user123", message="Time to wake up!")',
    );
    expect(result).toEqual({
      channelId: "telegram",
      to: "user123",
      message: "Time to wake up!",
    });
  });

  it("parses send_notification with different quoting", () => {
    const result = parseCronHandler(
      'send_notification(channelId="discord", to="admin", message="Server check")',
    );
    expect(result).toEqual({
      channelId: "discord",
      to: "admin",
      message: "Server check",
    });
  });

  it("defaults channelId and to when missing from function-style", () => {
    const result = parseCronHandler('send_notification(message="Hello")');
    expect(result).not.toBeNull();
    expect(result!.channelId).toBe("telegram");
    expect(result!.to).toBe("user");
    expect(result!.message).toBe("Hello");
  });

  it("parses 'Send notification to user:' pattern", () => {
    const result = parseCronHandler(
      "Send notification to user: Reminder: Time to drink water! Stay hydrated!",
    );
    expect(result).toEqual({
      channelId: "telegram",
      to: "user",
      message: "Reminder: Time to drink water! Stay hydrated!",
    });
  });

  it("returns null for unrecognized handler strings", () => {
    expect(parseCronHandler("do something random")).toBeNull();
    expect(parseCronHandler("run backup script")).toBeNull();
    expect(parseCronHandler("")).toBeNull();
  });

  it("parses the actual cron.json entries from production", () => {
    // Entry 1 from cron.json
    const r1 = parseCronHandler(
      'send_notification(channelId="telegram", to="user", message="⏰ Time to call Friend! 📞")',
    );
    expect(r1).not.toBeNull();
    expect(r1!.channelId).toBe("telegram");
    expect(r1!.message).toContain("Time to call Friend");

    // Entry 2 from cron.json
    const r2 = parseCronHandler(
      "Send notification to user: Reminder: Time to drink water! 💧 Stay hydrated!",
    );
    expect(r2).not.toBeNull();
    expect(r2!.to).toBe("user");
    expect(r2!.message).toContain("drink water");
  });
});

describe("manageCronTool", () => {
  it("throws when cron service is not provided", async () => {
    await expect(
      manageCronTool({ action: "create", name: "test", pattern: "* * * * *", task: "do it" }),
    ).rejects.toThrow("Cron service is not enabled");
  });

  it("throws when action is missing", async () => {
    const mockService = { add: () => ({}), list: () => [], remove: () => true };
    await expect(
      manageCronTool({}, mockService as any),
    ).rejects.toThrow("action is required");
  });

  it("creates a job with structured meta", async () => {
    let capturedMeta: Record<string, string> | undefined;
    const mockService = {
      add: (_name: string, _pattern: string, _handler: string, meta?: Record<string, string>) => {
        capturedMeta = meta;
        return { id: "test-id", name: _name, pattern: _pattern, enabled: true };
      },
      list: () => [],
      remove: () => true,
    };

    await manageCronTool(
      {
        action: "create",
        name: "reminder",
        pattern: "0 9 * * *",
        task: "send a reminder",
        channelId: "telegram",
        to: "user123",
        message: "Wake up!",
      },
      mockService as any,
    );

    expect(capturedMeta).toEqual({
      channelId: "telegram",
      to: "user123",
      message: "Wake up!",
    });
  });

  it("creates a job without meta when no channel params", async () => {
    let capturedMeta: Record<string, string> | undefined;
    const mockService = {
      add: (_name: string, _pattern: string, _handler: string, meta?: Record<string, string>) => {
        capturedMeta = meta;
        return { id: "test-id", name: _name, pattern: _pattern, enabled: true };
      },
      list: () => [],
      remove: () => true,
    };

    await manageCronTool(
      { action: "create", name: "task", pattern: "0 9 * * *", task: "generic task" },
      mockService as any,
    );

    expect(capturedMeta).toBeUndefined();
  });
});

describe("resolveDocumentPath", () => {
  it("resolves relative paths to documents dir", () => {
    const result = resolveDocumentPath("notes.md", "/home/user/documents");
    expect(result).toBe(resolve("/home/user/documents", "notes.md"));
  });

  it("resolves nested relative paths to documents dir", () => {
    const result = resolveDocumentPath("sub/notes.md", "/home/user/documents");
    expect(result).toBe(resolve("/home/user/documents", "sub/notes.md"));
  });

  it("leaves absolute paths unchanged", () => {
    const result = resolveDocumentPath("/etc/config.txt", "/home/user/documents");
    expect(result).toBe("/etc/config.txt");
  });

  it("leaves tilde paths unchanged", () => {
    const result = resolveDocumentPath("~/Desktop/test.txt", "/home/user/documents");
    expect(result).toBe("~/Desktop/test.txt");
  });

  it("falls back to cwd when no documentsDir", () => {
    const result = resolveDocumentPath("notes.md");
    expect(result).toBe(resolve("notes.md"));
  });
});

describe("resolveSandboxConfig with documentsDir", () => {
  it("resolves documentsDir from config", () => {
    const config = {
      documents: { dir: "./my-docs" },
      tools: undefined,
    } as unknown as TatyaConfig;
    const sandbox = resolveSandboxConfig(config);
    expect(sandbox.documentsDir).toBe(resolve("./my-docs"));
  });

  it("defaults documentsDir to ./documents", () => {
    const config = { tools: undefined } as unknown as TatyaConfig;
    const sandbox = resolveSandboxConfig(config);
    expect(sandbox.documentsDir).toBe(resolve("./documents"));
  });
});

describe("searchDocumentsTool", () => {
  let tmpDir: string;
  let sandbox: SandboxConfig;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tatya-search-test-"));
    sandbox = { ...makeSandbox(tmpDir), documentsDir: tmpDir };
    writeFileSync(join(tmpDir, "notes.md"), "Hello world");
    writeFileSync(join(tmpDir, "todo.txt"), "Buy groceries");
    mkdirSync(join(tmpDir, "sub"));
    writeFileSync(join(tmpDir, "sub", "deep-notes.md"), "Nested content here");
  });

  it("finds files by name", async () => {
    const result = await searchDocumentsTool({ query: "notes" }, sandbox);
    const parsed = JSON.parse(result);
    expect(parsed.some((e: { path: string }) => e.path === "notes.md")).toBe(true);
  });

  it("finds nested files by name", async () => {
    const result = await searchDocumentsTool({ query: "deep" }, sandbox);
    const parsed = JSON.parse(result);
    expect(parsed.some((e: { path: string }) => e.path === "sub/deep-notes.md")).toBe(true);
  });

  it("searches content when searchContent is true", async () => {
    const result = await searchDocumentsTool({ query: "groceries", searchContent: true }, sandbox);
    const parsed = JSON.parse(result);
    expect(parsed.some((e: { path: string; type: string }) => e.path === "todo.txt" && e.type === "content")).toBe(true);
  });

  it("returns message when no matches", async () => {
    const result = await searchDocumentsTool({ query: "nonexistent" }, sandbox);
    expect(result).toContain("No documents found");
  });
});

describe("moveDocumentTool", () => {
  let tmpDir: string;
  let sandbox: SandboxConfig;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tatya-move-test-"));
    sandbox = { ...makeSandbox(tmpDir), documentsDir: tmpDir };
    writeFileSync(join(tmpDir, "source.txt"), "content");
  });

  it("moves a file within documents dir", async () => {
    const result = await moveDocumentTool({ from: "source.txt", to: "dest.txt" }, sandbox);
    expect(result).toContain("Moved");
    expect(existsSync(join(tmpDir, "dest.txt"))).toBe(true);
    expect(existsSync(join(tmpDir, "source.txt"))).toBe(false);
  });

  it("creates parent dirs for destination", async () => {
    const result = await moveDocumentTool({ from: "source.txt", to: "sub/dest.txt" }, sandbox);
    expect(result).toContain("Moved");
    expect(existsSync(join(tmpDir, "sub", "dest.txt"))).toBe(true);
  });

  it("rejects paths outside documents dir", async () => {
    await expect(
      moveDocumentTool({ from: "../outside.txt", to: "dest.txt" }, sandbox),
    ).rejects.toThrow("Source path must be within documents directory");
  });
});

describe("deleteDocumentTool", () => {
  let tmpDir: string;
  let sandbox: SandboxConfig;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tatya-delete-test-"));
    sandbox = { ...makeSandbox(tmpDir), documentsDir: tmpDir };
    writeFileSync(join(tmpDir, "delete-me.txt"), "content");
  });

  it("deletes a file", async () => {
    const result = await deleteDocumentTool({ path: "delete-me.txt" }, sandbox);
    expect(result).toContain("Deleted");
    expect(existsSync(join(tmpDir, "delete-me.txt"))).toBe(false);
  });

  it("rejects paths outside documents dir", async () => {
    await expect(
      deleteDocumentTool({ path: "../outside.txt" }, sandbox),
    ).rejects.toThrow("Path must be within documents directory");
  });
});

describe("writeFileTool with documentsDir", () => {
  let tmpDir: string;
  let sandbox: SandboxConfig;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "tatya-docwrite-test-"));
    sandbox = { ...makeSandbox(tmpDir), documentsDir: tmpDir };
  });

  it("resolves relative paths to documents dir", async () => {
    const result = await writeFileTool({ path: "test.txt", content: "hello" }, sandbox);
    expect(result).toContain("File written");
    expect(readFileSync(join(tmpDir, "test.txt"), "utf-8")).toBe("hello");
  });

  it("still works with absolute paths", async () => {
    const absPath = join(tmpDir, "absolute.txt");
    const result = await writeFileTool({ path: absPath, content: "world" }, sandbox);
    expect(result).toContain("File written");
    expect(readFileSync(absPath, "utf-8")).toBe("world");
  });
});
