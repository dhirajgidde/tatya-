import type { ToolDefinition, LLMProvider } from "@tatya/core";

export interface CodingToolEntry {
  definition: ToolDefinition;
  handler: (args: Record<string, unknown>) => Promise<string>;
  dangerous: boolean;
}

export interface ProjectInfo {
  path: string;
  language: string;
  framework?: string;
  packageManager?: string;
  hasGit: boolean;
  gitBranch?: string;
  gitDirty?: boolean;
  tree: string;
}

export interface FileDiff {
  path: string;
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
}

export interface DiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: DiffLine[];
}

export interface DiffLine {
  type: "add" | "remove" | "context";
  content: string;
}

/** Confirmation callback — tool name + human-readable description, returns true if approved. */
export type ConfirmFn = (toolName: string, description: string) => Promise<boolean>;

export interface CodingAgentOptions {
  provider: LLMProvider;
  model: string;
  projectDir: string;
  maxIterations?: number;
  confirmFn?: ConfirmFn;
  onPartial?: (text: string) => void;
  onToolCall?: (name: string, args: Record<string, unknown>) => void;
  onToolResult?: (name: string, result: string, isError: boolean) => void;
}
