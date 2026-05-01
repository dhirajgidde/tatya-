import type { PluginDefinition, PluginContext } from "@tatya/core";
import {
  resolveSandboxConfig,
  ensureDocumentsDir,
  writeFileTool,
  appendFileTool,
  readFileTool,
  listDirTool,
  runShellTool,
  httpRequestTool,
  sendNotificationTool,
  listChannelsTool,
  systemInfoTool,
  processManageTool,
  shutdownTatyaTool,
  manageCronTool,
  fileWatchTool,
  searchDocumentsTool,
  listDocumentsTool,
  moveDocumentTool,
  deleteDocumentTool,
  sendDocumentTool,
} from "@tatya/pipeline";
import type { CronServiceLike, ChannelLister } from "@tatya/pipeline";

export interface SystemToolsOptions {
  channelSender?: (channelId: string, to: string, message: string) => Promise<void>;
  channelLister?: ChannelLister;
  cronService?: CronServiceLike;
}

export function createSystemToolsPlugin(options?: SystemToolsOptions): PluginDefinition {
  return {
    id: "tatya-system-tools",
    name: "System Tools",

    async activate(ctx: PluginContext) {
      const sandbox = resolveSandboxConfig(ctx.config);

      if (!sandbox.enableSystemTools) {
        ctx.logger.info("System tools disabled via config");
        return;
      }

      await ensureDocumentsDir(sandbox);

      // write_file
      ctx.registerTool(
        "write_file",
        "Write content to a file. Relative paths resolve to the documents workspace (./documents/). Use absolute paths for files outside. Sandboxed to allowed paths.",
        {
          type: "object",
          properties: {
            path: { type: "string", description: "File path to write to" },
            content: { type: "string", description: "Content to write" },
            createDirs: { type: "string", description: "Create parent directories if missing (true/false)" },
          },
          required: ["path", "content"],
        },
        async (args) => writeFileTool(args, sandbox),
      );

      // append_file
      ctx.registerTool(
        "append_file",
        "Append content to a file (creates if missing). Relative paths resolve to the documents workspace (./documents/). Use absolute paths for files outside. Sandboxed to allowed paths.",
        {
          type: "object",
          properties: {
            path: { type: "string", description: "File path to append to" },
            content: { type: "string", description: "Content to append" },
            createDirs: { type: "string", description: "Create parent directories if missing (true/false)" },
          },
          required: ["path", "content"],
        },
        async (args) => appendFileTool(args, sandbox),
      );

      // read_file
      ctx.registerTool(
        "read_file",
        "Read content from a file. Relative paths resolve to the documents workspace (./documents/). Use absolute paths for files outside. Sandboxed to allowed paths.",
        {
          type: "object",
          properties: {
            path: { type: "string", description: "File path to read" },
            offset: { type: "string", description: "Line number offset to start from" },
            limit: { type: "string", description: "Maximum number of lines to return" },
          },
          required: ["path"],
        },
        async (args) => readFileTool(args, sandbox),
      );

      // list_dir
      ctx.registerTool(
        "list_dir",
        "List files and directories. Relative paths resolve to the documents workspace (./documents/). Returns JSON with name, size, date, type.",
        {
          type: "object",
          properties: {
            path: { type: "string", description: "Directory path to list" },
            recursive: { type: "string", description: "List recursively (true/false)" },
            pattern: { type: "string", description: "Glob-like pattern to filter results" },
          },
          required: ["path"],
        },
        async (args) => listDirTool(args, sandbox),
      );

      // run_shell
      ctx.registerTool(
        "run_shell",
        "Run a shell command. Dangerous commands are blocked.",
        {
          type: "object",
          properties: {
            command: { type: "string", description: "Shell command to execute" },
            cwd: { type: "string", description: "Working directory for the command" },
            timeout: { type: "string", description: "Timeout in milliseconds (default: 30000)" },
          },
          required: ["command"],
        },
        async (args) => runShellTool(args, sandbox),
      );

      // http_request
      ctx.registerTool(
        "http_request",
        "Make an HTTP request. Private/local addresses are blocked.",
        {
          type: "object",
          properties: {
            url: { type: "string", description: "URL to request" },
            method: { type: "string", description: "HTTP method (GET, POST, PUT, DELETE)", enum: ["GET", "POST", "PUT", "DELETE", "PATCH"] },
            headers: { type: "string", description: "JSON string of request headers" },
            body: { type: "string", description: "Request body" },
          },
          required: ["url"],
        },
        async (args) => httpRequestTool(args),
      );

      // send_notification
      ctx.registerTool(
        "send_notification",
        "Send a notification message to a user via a channel.",
        {
          type: "object",
          properties: {
            channelId: { type: "string", description: "Channel to send via (e.g. telegram, discord)" },
            to: { type: "string", description: "Recipient identifier" },
            message: { type: "string", description: "Message text to send" },
          },
          required: ["channelId", "to", "message"],
        },
        async (args) => sendNotificationTool(args, options?.channelSender),
      );

      // list_channels
      ctx.registerTool(
        "list_channels",
        "List all active messaging channels with their IDs and connection status.",
        {
          type: "object",
          properties: {},
        },
        async (args) => listChannelsTool(args, options?.channelLister),
      );

      // system_info
      ctx.registerTool(
        "system_info",
        "Get system information: CPU, memory, disk, network usage.",
        {
          type: "object",
          properties: {
            type: { type: "string", description: "Info type: cpu, memory, disk, network, or all", enum: ["cpu", "memory", "disk", "network", "all"] },
          },
        },
        async (args) => systemInfoTool(args),
      );

      // process_manage
      ctx.registerTool(
        "process_manage",
        "List, kill, or start system processes.",
        {
          type: "object",
          properties: {
            action: { type: "string", description: "Action: list, kill, or start", enum: ["list", "kill", "start"] },
            pid: { type: "string", description: "Process ID (for kill action)" },
            command: { type: "string", description: "Command to run (for start action)" },
          },
          required: ["action"],
        },
        async (args) => processManageTool(args),
      );

      // shutdown_tatya
      const ownerId = (ctx.config as any).security?.allowlist?.telegram?.[0] ?? "";
      ctx.registerTool(
        "shutdown_tatya",
        "Gracefully shut down Tatya. Owner-only — only the primary Telegram user can trigger this.",
        {
          type: "object",
          properties: {
            reason: { type: "string", description: "Optional reason for shutdown" },
          },
        },
        async (args) => shutdownTatyaTool({ ...args, _shutdownOwnerId: ownerId }),
      );

      // manage_cron
      ctx.registerTool(
        "manage_cron",
        "Create, list, or remove scheduled cron jobs. For 'create': name, pattern, and task are ALL REQUIRED. For notification jobs, also provide message. channelId and to are auto-injected from the current session.",
        {
          type: "object",
          properties: {
            action: { type: "string", description: "Action: create, list, or remove", enum: ["create", "list", "remove"] },
            name: { type: "string", description: "REQUIRED for create. Human-readable job name, e.g. 'morning-check'" },
            pattern: { type: "string", description: "REQUIRED for create. Cron pattern, e.g. '0 9 * * *' for daily at 9am" },
            task: { type: "string", description: "REQUIRED for create. What the job does, e.g. 'Send good morning notification'" },
            message: { type: "string", description: "Notification message text (for create, when job should send a message)" },
            channelId: { type: "string", description: "Channel to send via, e.g. 'telegram' (auto-injected if omitted)" },
            to: { type: "string", description: "Recipient ID (auto-injected from current user if omitted)" },
            id: { type: "string", description: "Job ID (REQUIRED for remove)" },
          },
          required: ["action"],
        },
        async (args) => manageCronTool(args, options?.cronService),
      );

      // file_watch
      ctx.registerTool(
        "file_watch",
        "Watch a file or directory for changes.",
        {
          type: "object",
          properties: {
            path: { type: "string", description: "Path to watch" },
            action: { type: "string", description: "Action: start, stop, or query", enum: ["start", "stop", "query"] },
            id: { type: "string", description: "Watcher ID (required for stop/query)" },
          },
          required: ["action"],
        },
        async (args) => fileWatchTool(args, sandbox),
      );

      // send_document
      ctx.registerTool(
        "send_document",
        `Deliver a file to the user as an attachment over the current channel (Telegram, Discord, Slack, etc.).

USE THIS WHENEVER the user asked for a file, document, essay, report, PDF, transcript, archive, or any artifact — even after you just wrote it with write_file. Saving a file is NOT the same as sending it. If you only call write_file, the user gets nothing.

Pattern: write_file → send_document → respond with a one-line confirmation.
Supports any file type: text, markdown, PDF, images, spreadsheets, archives. Max 50 MB.`,
        {
          type: "object",
          properties: {
            path: { type: "string", description: "Path to the file to send. Use the SAME path you passed to write_file. Relative paths resolve to the documents workspace." },
            caption: { type: "string", description: "Optional short caption shown alongside the file." },
          },
          required: ["path"],
        },
        async (args) => sendDocumentTool(args, sandbox),
      );

      // search_documents
      ctx.registerTool(
        "search_documents",
        "Search for documents in the workspace by filename or content.",
        {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query (matches filename or content)" },
            searchContent: { type: "string", description: "Also search inside file contents (true/false)" },
          },
          required: ["query"],
        },
        async (args) => searchDocumentsTool(args, sandbox),
      );

      // list_documents
      ctx.registerTool(
        "list_documents",
        "List all documents in the workspace. Returns JSON with name, size, date, type.",
        {
          type: "object",
          properties: {
            pattern: { type: "string", description: "Glob-like pattern to filter results (e.g. *.md)" },
          },
        },
        async (args) => listDocumentsTool(args, sandbox),
      );

      // move_document
      ctx.registerTool(
        "move_document",
        "Move or rename a document within the workspace.",
        {
          type: "object",
          properties: {
            from: { type: "string", description: "Source path (relative to documents workspace)" },
            to: { type: "string", description: "Destination path (relative to documents workspace)" },
          },
          required: ["from", "to"],
        },
        async (args) => moveDocumentTool(args, sandbox),
      );

      // delete_document
      ctx.registerTool(
        "delete_document",
        "Delete a document from the workspace.",
        {
          type: "object",
          properties: {
            path: { type: "string", description: "Path to delete (relative to documents workspace)" },
          },
          required: ["path"],
        },
        async (args) => deleteDocumentTool(args, sandbox),
      );

      ctx.logger.info("18 system tools registered");
    },
  };
}
