import { exec } from "node:child_process";
import { promisify } from "node:util";
import type { CodingToolEntry, ConfirmFn } from "../types.js";

const execAsync = promisify(exec);

async function git(projectDir: string, args: string): Promise<string> {
  const { stdout, stderr } = await execAsync(`git ${args}`, {
    cwd: projectDir,
    maxBuffer: 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return (stdout + (stderr ? `\n${stderr}` : "")).trim();
}

export function createGitTools(projectDir: string, confirmFn: ConfirmFn): CodingToolEntry[] {
  return [
    // git_status
    {
      definition: {
        name: "git_status",
        description: "Show git status: current branch, staged/unstaged changes, untracked files.",
        inputSchema: { type: "object", properties: {}, required: [] },
      },
      handler: async () => {
        try {
          const [branch, status] = await Promise.all([
            git(projectDir, "rev-parse --abbrev-ref HEAD"),
            git(projectDir, "status --short"),
          ]);
          return `Branch: ${branch}\n\n${status || "(clean working tree)"}`;
        } catch (err) {
          return `Error: ${(err as Error).message}`;
        }
      },
      dangerous: false,
    },

    // git_diff
    {
      definition: {
        name: "git_diff",
        description: "Show git diff. By default shows unstaged changes. Use staged=true for staged changes.",
        inputSchema: {
          type: "object",
          properties: {
            staged: { type: "boolean", description: "Show staged changes instead of unstaged" },
            path: { type: "string", description: "Limit diff to a specific file path" },
          },
          required: [],
        },
      },
      handler: async (args) => {
        try {
          const staged = args.staged ? "--cached" : "";
          const path = args.path ? `-- ${args.path}` : "";
          const diff = await git(projectDir, `diff ${staged} ${path}`.trim());
          return diff || "(no changes)";
        } catch (err) {
          return `Error: ${(err as Error).message}`;
        }
      },
      dangerous: false,
    },

    // git_log
    {
      definition: {
        name: "git_log",
        description: "Show recent git commits.",
        inputSchema: {
          type: "object",
          properties: {
            count: { type: "number", description: "Number of commits to show (default: 10, max: 50)" },
          },
          required: [],
        },
      },
      handler: async (args) => {
        try {
          const count = Math.min((args.count as number) || 10, 50);
          return await git(projectDir, `log --oneline -${count}`);
        } catch (err) {
          return `Error: ${(err as Error).message}`;
        }
      },
      dangerous: false,
    },

    // git_commit
    {
      definition: {
        name: "git_commit",
        description: "Stage files and create a git commit. Requires explicit user request.",
        inputSchema: {
          type: "object",
          properties: {
            message: { type: "string", description: "Commit message" },
            files: { type: "string", description: "Space-separated file paths to stage. Use '.' for all changes." },
          },
          required: ["message"],
        },
      },
      handler: async (args) => {
        const message = args.message as string;
        const files = (args.files as string) || ".";

        const approved = await confirmFn("git_commit", `git add ${files} && git commit -m "${message}"`);
        if (!approved) {
          return "Commit was rejected by the user.";
        }

        try {
          await git(projectDir, `add ${files}`);
          const result = await git(projectDir, `commit -m "${message.replace(/"/g, '\\"')}"`);
          return result;
        } catch (err) {
          return `Error: ${(err as Error).message}`;
        }
      },
      dangerous: true,
    },

    // git_branch
    {
      definition: {
        name: "git_branch",
        description: "Create or switch git branches.",
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string", description: "Branch name" },
            create: { type: "boolean", description: "Create a new branch (default: false)" },
          },
          required: ["name"],
        },
      },
      handler: async (args) => {
        const name = args.name as string;
        const create = args.create as boolean;

        const action = create ? `git checkout -b ${name}` : `git checkout ${name}`;
        const approved = await confirmFn("git_branch", action);
        if (!approved) {
          return "Branch operation was rejected by the user.";
        }

        try {
          const flag = create ? "-b" : "";
          return await git(projectDir, `checkout ${flag} ${name}`.trim());
        } catch (err) {
          return `Error: ${(err as Error).message}`;
        }
      },
      dangerous: true,
    },
  ];
}
