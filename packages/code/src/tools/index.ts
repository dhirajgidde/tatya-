import type { CodingToolEntry, ConfirmFn } from "../types.js";
import { createFileTools } from "./file-tools.js";
import { createShellTools } from "./shell-tools.js";
import { createGitTools } from "./git-tools.js";
import { createProjectTools } from "./project-tools.js";

/**
 * Assemble all coding tools for the given project directory.
 * Returns tools as CodingToolEntry[] — each with definition, handler, and dangerous flag.
 */
export function createCodingTools(projectDir: string, confirmFn: ConfirmFn): CodingToolEntry[] {
  return [
    ...createFileTools(projectDir, confirmFn),
    ...createShellTools(projectDir, confirmFn),
    ...createGitTools(projectDir, confirmFn),
    ...createProjectTools(projectDir),
  ];
}
