import type { FileDiff, DiffHunk, DiffLine } from "./types.js";

/**
 * Compute unified diff between two strings using LCS-based algorithm.
 */
export function computeDiff(oldContent: string, newContent: string, filePath: string): FileDiff {
  const oldLines = oldContent.split("\n");
  const newLines = newContent.split("\n");

  // Build LCS table
  const m = oldLines.length;
  const n = newLines.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (oldLines[i - 1] === newLines[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  // Backtrack to get diff lines
  const rawLines: DiffLine[] = [];
  let i = m, j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
      rawLines.push({ type: "context", content: oldLines[i - 1] });
      i--; j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      rawLines.push({ type: "add", content: newLines[j - 1] });
      j--;
    } else {
      rawLines.push({ type: "remove", content: oldLines[i - 1] });
      i--;
    }
  }
  rawLines.reverse();

  // Group into hunks (context window of 3 lines)
  const hunks = groupIntoHunks(rawLines, oldLines.length, newLines.length);

  let additions = 0, deletions = 0;
  for (const line of rawLines) {
    if (line.type === "add") additions++;
    if (line.type === "remove") deletions++;
  }

  return { path: filePath, hunks, additions, deletions };
}

function groupIntoHunks(lines: DiffLine[], _oldLen: number, _newLen: number): DiffHunk[] {
  // Find change regions
  const changeIndices: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].type !== "context") changeIndices.push(i);
  }

  if (changeIndices.length === 0) return [];

  // Merge nearby changes into hunks (within 6 context lines)
  const CONTEXT = 3;
  const groups: Array<[number, number]> = [];
  let start = changeIndices[0];
  let end = changeIndices[0];

  for (let i = 1; i < changeIndices.length; i++) {
    if (changeIndices[i] - end <= CONTEXT * 2) {
      end = changeIndices[i];
    } else {
      groups.push([start, end]);
      start = changeIndices[i];
      end = changeIndices[i];
    }
  }
  groups.push([start, end]);

  // Build hunks with context
  const hunks: DiffHunk[] = [];
  for (const [gStart, gEnd] of groups) {
    const hunkStart = Math.max(0, gStart - CONTEXT);
    const hunkEnd = Math.min(lines.length - 1, gEnd + CONTEXT);
    const hunkLines = lines.slice(hunkStart, hunkEnd + 1);

    // Calculate line numbers
    let oldLine = 1, newLine = 1;
    for (let i = 0; i < hunkStart; i++) {
      if (lines[i].type !== "add") oldLine++;
      if (lines[i].type !== "remove") newLine++;
    }

    let oldCount = 0, newCount = 0;
    for (const line of hunkLines) {
      if (line.type !== "add") oldCount++;
      if (line.type !== "remove") newCount++;
    }

    hunks.push({
      oldStart: oldLine,
      oldCount,
      newStart: newLine,
      newCount,
      lines: hunkLines,
    });
  }

  return hunks;
}

/**
 * Format a FileDiff as a colored terminal string.
 */
export function formatDiff(diff: FileDiff): string {
  if (diff.hunks.length === 0) return "  (no changes)";

  const lines: string[] = [];
  lines.push(`\x1b[1m--- a/${diff.path}\x1b[0m`);
  lines.push(`\x1b[1m+++ b/${diff.path}\x1b[0m`);

  for (const hunk of diff.hunks) {
    lines.push(`\x1b[36m@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@\x1b[0m`);
    for (const line of hunk.lines) {
      if (line.type === "add") {
        lines.push(`\x1b[32m+${line.content}\x1b[0m`);
      } else if (line.type === "remove") {
        lines.push(`\x1b[31m-${line.content}\x1b[0m`);
      } else {
        lines.push(` ${line.content}`);
      }
    }
  }

  lines.push(`\x1b[32m+${diff.additions}\x1b[0m / \x1b[31m-${diff.deletions}\x1b[0m`);
  return lines.join("\n");
}

/**
 * Format new file content for preview.
 */
export function formatNewFile(content: string, filePath: string): string {
  const lines = content.split("\n");
  const preview: string[] = [];
  preview.push(`\x1b[1m+++ ${filePath} (new file)\x1b[0m`);
  for (const line of lines) {
    preview.push(`\x1b[32m+${line}\x1b[0m`);
  }
  preview.push(`\x1b[32m+${lines.length} lines\x1b[0m`);
  return preview.join("\n");
}

/**
 * Format a FileDiff as plain text (no ANSI colors). Used by non-terminal confirmations.
 */
export function formatDiffPlain(diff: FileDiff): string {
  if (diff.hunks.length === 0) return "(no changes)";

  const lines: string[] = [];
  lines.push(`--- a/${diff.path}`);
  lines.push(`+++ b/${diff.path}`);

  for (const hunk of diff.hunks) {
    lines.push(`@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`);
    for (const line of hunk.lines) {
      if (line.type === "add") {
        lines.push(`+${line.content}`);
      } else if (line.type === "remove") {
        lines.push(`-${line.content}`);
      } else {
        lines.push(` ${line.content}`);
      }
    }
  }

  lines.push(`+${diff.additions} / -${diff.deletions} lines`);
  return lines.join("\n");
}

/**
 * Format new file preview as plain text (no ANSI colors).
 */
export function formatNewFilePlain(content: string, filePath: string): string {
  const lines = content.split("\n");
  const preview: string[] = [];
  preview.push(`+++ ${filePath} (new file)`);
  for (const line of lines) {
    preview.push(`+${line}`);
  }
  preview.push(`+${lines.length} lines`);
  return preview.join("\n");
}
