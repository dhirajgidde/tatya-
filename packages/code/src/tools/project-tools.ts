import { readdir, stat } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import type { CodingToolEntry } from "../types.js";
import { scanProject, formatProjectInfo } from "../project-scanner.js";

const SKIP_DIRS = new Set([
  "node_modules", "dist", "build", ".git", ".next", "__pycache__",
  ".venv", "venv", "target", "vendor", ".cache", "coverage",
]);

export function createProjectTools(projectDir: string): CodingToolEntry[] {
  return [
    // list_directory
    {
      definition: {
        name: "list_directory",
        description: "List files and directories in a given path.",
        inputSchema: {
          type: "object",
          properties: {
            path: { type: "string", description: "Directory path (relative to project root). Defaults to project root." },
            recursive: { type: "boolean", description: "List recursively (max depth 3). Default: false." },
          },
          required: [],
        },
      },
      handler: async (args) => {
        const dirPath = args.path ? resolve(projectDir, args.path as string) : projectDir;
        const recursive = args.recursive as boolean;

        try {
          if (recursive) {
            const lines = await listRecursive(dirPath, projectDir, 3);
            return lines.join("\n") || "(empty directory)";
          }

          const entries = await readdir(dirPath);
          const results: string[] = [];
          for (const name of entries.sort()) {
            if (name.startsWith(".") && name !== ".gitignore" && name !== ".env.example") continue;
            try {
              const s = await stat(join(dirPath, name));
              const relDir = relative(projectDir, dirPath);
              const prefix = relDir ? `${relDir}/` : "";
              results.push(`${s.isDirectory() ? "d" : "f"} ${prefix}${name}`);
            } catch { continue; }
          }
          return results.join("\n") || "(empty directory)";
        } catch (err) {
          return `Error: ${(err as Error).message}`;
        }
      },
      dangerous: false,
    },

    // scan_project
    {
      definition: {
        name: "scan_project",
        description: "Scan the project to detect language, framework, package manager, git state, and directory structure.",
        inputSchema: { type: "object", properties: {}, required: [] },
      },
      handler: async () => {
        try {
          const info = await scanProject(projectDir);
          return formatProjectInfo(info);
        } catch (err) {
          return `Error scanning project: ${(err as Error).message}`;
        }
      },
      dangerous: false,
    },
  ];
}

async function listRecursive(dir: string, projectDir: string, maxDepth: number, depth = 0): Promise<string[]> {
  if (depth >= maxDepth) return [];

  const results: string[] = [];
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return [];
  }

  for (const name of entries.sort()) {
    if (SKIP_DIRS.has(name) || (name.startsWith(".") && name !== ".gitignore")) continue;
    const fullPath = join(dir, name);
    const relPath = relative(projectDir, fullPath);

    try {
      const s = await stat(fullPath);
      if (s.isDirectory()) {
        results.push(`d ${relPath}/`);
        const children = await listRecursive(fullPath, projectDir, maxDepth, depth + 1);
        results.push(...children);
      } else {
        results.push(`f ${relPath}`);
      }
    } catch { continue; }
  }

  return results;
}
