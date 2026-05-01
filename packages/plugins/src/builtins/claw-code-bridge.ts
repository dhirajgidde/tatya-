import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { PluginDefinition, PluginContext } from "@tatya/core";

const execFileAsync = promisify(execFile);

export interface ClawCodeOptions {
  binaryPath: string;
  defaultModel?: string;
  workingDir?: string;
  timeoutMs?: number;
  permissionMode?: "read-only" | "workspace-write" | "danger-full-access";
  /** Base directory for per-user project sandboxing. Each user gets {userProjectsDir}/{userId}/. */
  userProjectsDir?: string;
}

interface ClawCodeResult {
  message: string;
  model: string;
  iterations: number;
  tool_uses: unknown[];
  tool_results: unknown[];
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_creation_input_tokens: number;
    cache_read_input_tokens: number;
  };
}

async function runClaw(
  binaryPath: string,
  instruction: string,
  opts: {
    projectPath?: string;
    model?: string;
    permissionMode: string;
    timeoutMs: number;
  },
): Promise<ClawCodeResult> {
  const args = [
    "--output-format", "json",
    "--permission-mode", opts.permissionMode,
  ];
  if (opts.model) {
    args.push("--model", opts.model);
  }
  args.push("prompt", instruction);

  const cwd = opts.projectPath ? resolve(opts.projectPath) : process.cwd();

  const { stdout, stderr } = await execFileAsync(binaryPath, args, {
    cwd,
    timeout: opts.timeoutMs,
    maxBuffer: 10 * 1024 * 1024,
    env: { ...process.env },
  });

  if (stderr && stderr.trim()) {
    // Log stderr but don't fail — claw may print warnings there
  }

  // stdout may contain non-JSON lines before the JSON object; find the JSON
  const jsonStart = stdout.indexOf("{");
  if (jsonStart === -1) {
    throw new Error(`claw-code returned no JSON output. stdout: ${stdout.slice(0, 500)}`);
  }
  return JSON.parse(stdout.slice(jsonStart)) as ClawCodeResult;
}

/**
 * Resolve the working directory for a coding operation.
 * If userProjectsDir is set, users get sandboxed to {userProjectsDir}/{userId}/.
 * Falls back to explicit project_path, then defaultWorkingDir, then cwd.
 */
function resolveProjectDir(
  requestedPath: string | undefined,
  userId: string | undefined,
  userProjectsDir: string | undefined,
  defaultWorkingDir: string | undefined,
): string {
  // If user explicitly provides a project_path and there's no sandbox, use it
  if (requestedPath && !userProjectsDir) return resolve(requestedPath);

  // Per-user sandboxing: create and use {userProjectsDir}/{userId}/
  if (userProjectsDir && userId) {
    const userDir = resolve(userProjectsDir, userId);
    mkdirSync(userDir, { recursive: true });
    // If user provided a relative path, resolve within their sandbox
    if (requestedPath) {
      const resolved = resolve(userDir, requestedPath);
      // Prevent path traversal outside sandbox
      if (!resolved.startsWith(userDir)) return userDir;
      return resolved;
    }
    return userDir;
  }

  return requestedPath ? resolve(requestedPath) : (defaultWorkingDir ?? process.cwd());
}

export function createClawCodePlugin(options: ClawCodeOptions): PluginDefinition {
  const binaryPath = resolve(options.binaryPath);
  const defaultModel = options.defaultModel ?? "claude-opus-4-6";
  const defaultWorkingDir = options.workingDir;
  const defaultTimeoutMs = options.timeoutMs ?? 300_000;
  const defaultPermission = options.permissionMode ?? "danger-full-access";
  const userProjectsDir = options.userProjectsDir;

  return {
    id: "tatya-claw-code",
    name: "Claw Code Bridge",

    async activate(ctx: PluginContext) {
      // claw_code — primary coding agent tool
      ctx.registerTool(
        "claw_code",
        `Run the Claw Code AI coding agent on a project. Claw Code can read files, write files, execute shell commands, search code, and perform complex multi-step coding tasks autonomously.

Use this tool when the user asks you to:
- Read, write, or edit code in a project
- Analyze a codebase or project structure
- Run build commands, tests, or scripts
- Perform multi-file refactoring
- Debug code issues
- Create new files or projects

The instruction should be a detailed, natural language description of what to do. Claw Code has its own tool loop and will execute multiple steps as needed.`,
        {
          type: "object",
          properties: {
            instruction: {
              type: "string",
              description: "Detailed natural language instruction for the coding agent. Be specific about what files to modify, what changes to make, and what the expected outcome is.",
            },
            project_path: {
              type: "string",
              description: "Absolute path to the project directory to work in. Defaults to the configured working directory.",
            },
            model: {
              type: "string",
              description: "LLM model to use. Examples: 'gemini-2.5-flash', 'gpt-4.1-mini', 'llama-3.3-70b-versatile'. Defaults to configured model.",
            },
          },
          required: ["instruction"],
        },
        async (args) => {
          const instruction = args.instruction as string;
          if (!instruction?.trim()) {
            return JSON.stringify({ error: "instruction is required" });
          }

          const userId = args._msgFrom as string | undefined;
          const projectPath = resolveProjectDir(
            args.project_path as string | undefined,
            userId,
            userProjectsDir,
            defaultWorkingDir,
          );
          const model = (args.model as string) || defaultModel;

          try {
            const result = await runClaw(binaryPath, instruction, {
              projectPath,
              model,
              permissionMode: defaultPermission,
              timeoutMs: defaultTimeoutMs,
            });

            const toolSummary = result.tool_uses.length > 0
              ? `\n\n[Claw Code: ${result.iterations} iteration(s), ${result.tool_uses.length} tool use(s), ${result.usage.input_tokens + result.usage.output_tokens} tokens]`
              : "";

            return result.message + toolSummary;
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes("TIMEOUT") || msg.includes("timed out")) {
              return JSON.stringify({ error: `Claw Code timed out after ${defaultTimeoutMs / 1000}s. Try a simpler instruction or increase timeout.` });
            }
            return JSON.stringify({ error: `Claw Code failed: ${msg}` });
          }
        },
      );

      // claw_code_read — read-only variant
      ctx.registerTool(
        "claw_code_read",
        `Run Claw Code in read-only mode. Can read files, search code, list directories, and analyze projects — but cannot write files or execute destructive commands. Use this for quick code lookups and project analysis.`,
        {
          type: "object",
          properties: {
            instruction: {
              type: "string",
              description: "What to read or analyze in the project.",
            },
            project_path: {
              type: "string",
              description: "Absolute path to the project directory.",
            },
          },
          required: ["instruction"],
        },
        async (args) => {
          const instruction = args.instruction as string;
          if (!instruction?.trim()) {
            return JSON.stringify({ error: "instruction is required" });
          }

          const userId = args._msgFrom as string | undefined;
          const projectPath = resolveProjectDir(
            args.project_path as string | undefined,
            userId,
            userProjectsDir,
            defaultWorkingDir,
          );

          try {
            const result = await runClaw(binaryPath, instruction, {
              projectPath,
              model: defaultModel,
              permissionMode: "read-only",
              timeoutMs: Math.min(defaultTimeoutMs, 120_000),
            });

            return result.message;
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            return JSON.stringify({ error: `Claw Code read failed: ${msg}` });
          }
        },
      );

      // claw_code_status — health check
      ctx.registerTool(
        "claw_code_status",
        "Check if the Claw Code coding agent binary is available and working.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          if (!existsSync(binaryPath)) {
            return JSON.stringify({
              available: false,
              error: `Binary not found at ${binaryPath}`,
              hint: "Run scripts/build-claw-code.sh to build it.",
            });
          }

          try {
            const { stdout } = await execFileAsync(binaryPath, ["--version"], {
              timeout: 10_000,
            });
            return JSON.stringify({
              available: true,
              binaryPath,
              defaultModel,
              permissionMode: defaultPermission,
              workingDir: defaultWorkingDir ?? "(cwd)",
              version: stdout.trim(),
            });
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            return JSON.stringify({
              available: false,
              binaryPath,
              error: msg,
            });
          }
        },
      );

      ctx.logger.info({ binaryPath, defaultModel }, "Claw Code bridge plugin activated");
    },
  };
}
