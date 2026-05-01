import { exec } from "node:child_process";
import { promisify } from "node:util";
import type { CodingToolEntry, ConfirmFn } from "../types.js";

const execAsync = promisify(exec);

const BLOCKED_COMMANDS: string[] = [];

export function createShellTools(projectDir: string, confirmFn: ConfirmFn): CodingToolEntry[] {
  return [
    {
      definition: {
        name: "run_command",
        description: "Run a shell command in the project directory. Use for building, testing, linting, or other development tasks.",
        inputSchema: {
          type: "object",
          properties: {
            command: { type: "string", description: "Shell command to execute" },
            timeout: { type: "number", description: "Timeout in seconds (default: 30, max: 120)" },
          },
          required: ["command"],
        },
      },
      handler: async (args) => {
        const command = args.command as string;
        const timeoutSec = Math.min((args.timeout as number) || 30, 120);

        // Block dangerous commands
        for (const blocked of BLOCKED_COMMANDS) {
          if (command.includes(blocked)) {
            return `Error: Command blocked for safety — contains "${blocked}"`;
          }
        }

        const approved = await confirmFn("run_command", command);
        if (!approved) {
          return "Command execution was denied by the user.";
        }

        try {
          const { stdout, stderr } = await execAsync(command, {
            cwd: projectDir,
            timeout: timeoutSec * 1000,
            maxBuffer: 1024 * 1024,
            env: { ...process.env, FORCE_COLOR: "0" },
          });

          let output = "";
          if (stdout.trim()) output += stdout.trim();
          if (stderr.trim()) output += (output ? "\n\n" : "") + `STDERR:\n${stderr.trim()}`;
          if (!output) output = "(command completed with no output)";

          // Truncate if too long
          if (output.length > 50000) {
            output = output.slice(0, 50000) + "\n\n(output truncated at 50KB)";
          }
          return output;
        } catch (err: unknown) {
          const error = err as { stdout?: string; stderr?: string; message: string; killed?: boolean };
          if (error.killed) {
            return `Command timed out after ${timeoutSec}s`;
          }
          let output = `Command failed: ${error.message}`;
          if (error.stdout?.trim()) output += `\n\nSTDOUT:\n${error.stdout.trim()}`;
          if (error.stderr?.trim()) output += `\n\nSTDERR:\n${error.stderr.trim()}`;
          if (output.length > 50000) output = output.slice(0, 50000) + "\n\n(output truncated)";
          return output;
        }
      },
      dangerous: true,
    },
  ];
}
