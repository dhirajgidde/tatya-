import { readFile, readdir, stat } from "node:fs/promises";
import { join, basename } from "node:path";
import { exec } from "node:child_process";
import { promisify } from "node:util";
import type { ProjectInfo } from "./types.js";

const execAsync = promisify(exec);

const SKIP_DIRS = new Set([
  "node_modules", "dist", "build", ".git", ".next", "__pycache__",
  ".venv", "venv", "target", "vendor", ".cache", "coverage",
  ".turbo", ".nuxt", ".output",
]);

export async function scanProject(projectDir: string): Promise<ProjectInfo> {
  const info: ProjectInfo = {
    path: projectDir,
    language: "unknown",
    hasGit: false,
    tree: "",
  };

  // Check files in parallel
  const checks = await Promise.allSettled([
    fileExists(join(projectDir, "package.json")),
    fileExists(join(projectDir, "tsconfig.json")),
    fileExists(join(projectDir, "go.mod")),
    fileExists(join(projectDir, "Cargo.toml")),
    fileExists(join(projectDir, "pyproject.toml")),
    fileExists(join(projectDir, "setup.py")),
    fileExists(join(projectDir, "requirements.txt")),
    fileExists(join(projectDir, ".git/HEAD")),
  ]);

  const has = (i: number) => checks[i].status === "fulfilled" && checks[i].value;

  // Detect language/framework
  if (has(1)) {
    info.language = "TypeScript";
  } else if (has(0)) {
    info.language = "JavaScript";
  }

  if (has(2)) info.language = "Go";
  if (has(3)) info.language = "Rust";
  if (has(4) || has(5) || has(6)) info.language = "Python";

  // Detect package manager
  if (has(0)) {
    const [pnpmLock, yarnLock, bunLock] = await Promise.allSettled([
      fileExists(join(projectDir, "pnpm-lock.yaml")),
      fileExists(join(projectDir, "yarn.lock")),
      fileExists(join(projectDir, "bun.lockb")),
    ]);
    if (pnpmLock.status === "fulfilled" && pnpmLock.value) info.packageManager = "pnpm";
    else if (yarnLock.status === "fulfilled" && yarnLock.value) info.packageManager = "yarn";
    else if (bunLock.status === "fulfilled" && bunLock.value) info.packageManager = "bun";
    else info.packageManager = "npm";

    // Detect framework from package.json
    try {
      const pkg = JSON.parse(await readFile(join(projectDir, "package.json"), "utf-8"));
      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (allDeps["next"]) info.framework = "Next.js";
      else if (allDeps["nuxt"]) info.framework = "Nuxt";
      else if (allDeps["@angular/core"]) info.framework = "Angular";
      else if (allDeps["svelte"]) info.framework = "SvelteKit";
      else if (allDeps["react"]) info.framework = "React";
      else if (allDeps["vue"]) info.framework = "Vue";
      else if (allDeps["express"]) info.framework = "Express";
      else if (allDeps["fastify"]) info.framework = "Fastify";
    } catch { /* ignore */ }
  }

  // Detect git state
  if (has(7)) {
    info.hasGit = true;
    try {
      const { stdout: branch } = await execAsync("git rev-parse --abbrev-ref HEAD", { cwd: projectDir });
      info.gitBranch = branch.trim();
      const { stdout: status } = await execAsync("git status --porcelain", { cwd: projectDir });
      info.gitDirty = status.trim().length > 0;
    } catch { /* not a git repo or git not installed */ }
  }

  // Build directory tree
  info.tree = await buildTree(projectDir, 3);

  return info;
}

async function buildTree(dir: string, maxDepth: number, prefix = "", depth = 0): Promise<string> {
  if (depth >= maxDepth) return "";

  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return "";
  }

  // Sort: directories first, then files
  const items: Array<{ name: string; isDir: boolean }> = [];
  for (const name of entries) {
    if (SKIP_DIRS.has(name) || name.startsWith(".")) continue;
    try {
      const s = await stat(join(dir, name));
      items.push({ name, isDir: s.isDirectory() });
    } catch { continue; }
  }
  items.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));

  const lines: string[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const isLast = i === items.length - 1;
    const connector = isLast ? "└── " : "├── ";
    const childPrefix = isLast ? "    " : "│   ";

    lines.push(`${prefix}${connector}${item.name}${item.isDir ? "/" : ""}`);
    if (item.isDir) {
      const sub = await buildTree(join(dir, item.name), maxDepth, prefix + childPrefix, depth + 1);
      if (sub) lines.push(sub);
    }
  }

  return lines.join("\n");
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Format ProjectInfo as a compact string for the system prompt.
 */
export function formatProjectInfo(info: ProjectInfo): string {
  const parts: string[] = [];
  parts.push(`Project: ${basename(info.path)}`);
  parts.push(`Language: ${info.language}`);
  if (info.framework) parts.push(`Framework: ${info.framework}`);
  if (info.packageManager) parts.push(`Package Manager: ${info.packageManager}`);
  if (info.hasGit) {
    parts.push(`Git Branch: ${info.gitBranch ?? "unknown"}`);
    if (info.gitDirty) parts.push(`Working Tree: dirty (uncommitted changes)`);
  } else {
    parts.push(`Git: not initialized`);
  }
  parts.push("");
  parts.push("Directory Structure:");
  parts.push(info.tree || "(empty)");
  return parts.join("\n");
}
