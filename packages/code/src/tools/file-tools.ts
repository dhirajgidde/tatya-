import { readFile, writeFile, mkdir, unlink, stat } from "node:fs/promises";
import { join, dirname, resolve, relative } from "node:path";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import type { CodingToolEntry, ConfirmFn } from "../types.js";
import { computeDiff, formatDiffPlain, formatNewFilePlain } from "../diff.js";

const execAsync = promisify(exec);

function resolvePath(projectDir: string, filePath: string): string {
  if (filePath.startsWith("/")) return filePath;
  return resolve(projectDir, filePath);
}

export function createFileTools(projectDir: string, confirmFn: ConfirmFn): CodingToolEntry[] {
  return [
    // read_file
    {
      definition: {
        name: "read_file",
        description: "Read the contents of a file. Returns file content with line numbers.",
        inputSchema: {
          type: "object",
          properties: {
            path: { type: "string", description: "File path (relative to project root or absolute)" },
            offset: { type: "number", description: "Start reading from this line number (1-based)" },
            limit: { type: "number", description: "Maximum number of lines to read" },
          },
          required: ["path"],
        },
      },
      handler: async (args) => {
        const filePath = resolvePath(projectDir, args.path as string);
        try {
          const content = await readFile(filePath, "utf-8");
          const lines = content.split("\n");
          const offset = Math.max(1, (args.offset as number) || 1);
          const limit = (args.limit as number) || lines.length;
          const slice = lines.slice(offset - 1, offset - 1 + limit);
          const numbered = slice.map((line, i) => `${String(offset + i).padStart(4)} | ${line}`).join("\n");
          const relPath = relative(projectDir, filePath);
          return `File: ${relPath} (${lines.length} lines)\n${numbered}`;
        } catch (err) {
          return `Error reading file: ${(err as Error).message}`;
        }
      },
      dangerous: false,
    },

    // write_file_with_diff
    {
      definition: {
        name: "write_file_with_diff",
        description: "Modify an existing file. Provide the COMPLETE new file content. A diff will be shown for review before applying.",
        inputSchema: {
          type: "object",
          properties: {
            path: { type: "string", description: "File path (relative to project root or absolute)" },
            content: { type: "string", description: "Complete new file content" },
          },
          required: ["path", "content"],
        },
      },
      handler: async (args) => {
        const filePath = resolvePath(projectDir, args.path as string);
        const newContent = args.content as string;
        const relPath = relative(projectDir, filePath);

        try {
          const oldContent = await readFile(filePath, "utf-8");
          const diff = computeDiff(oldContent, newContent, relPath);

          if (diff.hunks.length === 0) {
            return "No changes detected — file content is identical.";
          }

          const diffText = formatDiffPlain(diff);
          const approved = await confirmFn("write_file_with_diff", diffText);

          if (!approved) {
            return `Changes to ${relPath} were rejected by the user. Ask what they'd like different.`;
          }

          await writeFile(filePath, newContent, "utf-8");
          return `Successfully wrote ${relPath} (+${diff.additions}/-${diff.deletions} lines)`;
        } catch (err) {
          return `Error: ${(err as Error).message}`;
        }
      },
      dangerous: true,
    },

    // create_file
    {
      definition: {
        name: "create_file",
        description: "Create a new file. Will fail if the file already exists. A preview is shown before creating.",
        inputSchema: {
          type: "object",
          properties: {
            path: { type: "string", description: "File path (relative to project root or absolute)" },
            content: { type: "string", description: "File content" },
          },
          required: ["path", "content"],
        },
      },
      handler: async (args) => {
        const filePath = resolvePath(projectDir, args.path as string);
        const content = args.content as string;
        const relPath = relative(projectDir, filePath);

        try {
          await stat(filePath);
          return `Error: File ${relPath} already exists. Use write_file_with_diff to modify it.`;
        } catch {
          // File doesn't exist — good
        }

        const preview = formatNewFilePlain(content, relPath);
        const approved = await confirmFn("create_file", preview);
        if (!approved) {
          return `File creation of ${relPath} was rejected by the user.`;
        }

        await mkdir(dirname(filePath), { recursive: true });
        await writeFile(filePath, content, "utf-8");
        return `Created ${relPath} (${content.split("\n").length} lines)`;
      },
      dangerous: true,
    },

    // delete_file
    {
      definition: {
        name: "delete_file",
        description: "Delete a file from the project.",
        inputSchema: {
          type: "object",
          properties: {
            path: { type: "string", description: "File path (relative to project root or absolute)" },
          },
          required: ["path"],
        },
      },
      handler: async (args) => {
        const filePath = resolvePath(projectDir, args.path as string);
        const relPath = relative(projectDir, filePath);

        const approved = await confirmFn("delete_file", `Delete ${relPath}?`);
        if (!approved) {
          return `Deletion of ${relPath} was rejected by the user.`;
        }

        try {
          await unlink(filePath);
          return `Deleted ${relPath}`;
        } catch (err) {
          return `Error deleting file: ${(err as Error).message}`;
        }
      },
      dangerous: true,
    },

    // search_in_files
    {
      definition: {
        name: "search_in_files",
        description: "Search for a pattern in project files using grep. Returns matching lines with file paths and line numbers.",
        inputSchema: {
          type: "object",
          properties: {
            pattern: { type: "string", description: "Search pattern (regex supported)" },
            path: { type: "string", description: "Subdirectory to search in (relative to project root). Defaults to project root." },
            glob: { type: "string", description: "File glob filter (e.g. '*.ts', '*.py')" },
          },
          required: ["pattern"],
        },
      },
      handler: async (args) => {
        const pattern = args.pattern as string;
        const searchPath = args.path ? resolvePath(projectDir, args.path as string) : projectDir;
        const glob = args.glob as string | undefined;

        const grepArgs = ["-rn", "--color=never", "-I"];
        if (glob) grepArgs.push(`--include=${glob}`);
        grepArgs.push("--", pattern, searchPath);

        // Exclude common non-code dirs
        const excludes = ["node_modules", ".git", "dist", "build", "coverage", "__pycache__", ".next"];
        for (const ex of excludes) grepArgs.splice(1, 0, `--exclude-dir=${ex}`);

        try {
          const { stdout } = await execAsync(`grep ${grepArgs.map(a => `'${a.replace(/'/g, "'\\''")}'`).join(" ")}`, {
            cwd: projectDir,
            maxBuffer: 1024 * 1024,
          });
          const lines = stdout.trim().split("\n");
          // Make paths relative
          const result = lines.map(l => {
            if (l.startsWith(projectDir)) return l.slice(projectDir.length + 1);
            return l;
          }).slice(0, 100);

          if (result.length >= 100) {
            return result.join("\n") + `\n\n(truncated to 100 matches — refine your pattern)`;
          }
          return result.join("\n") || "No matches found.";
        } catch {
          return "No matches found.";
        }
      },
      dangerous: false,
    },
  ];
}
