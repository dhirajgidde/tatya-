import { createHash } from "node:crypto";
import type { ToolCall } from "@tatya/core";

export interface LoopDetection {
  detected: boolean;
  pattern?: "genericRepeat" | "knownPollNoProgress" | "pingPong";
  message?: string;
}

function quickHash(data: unknown): string {
  return createHash("md5").update(JSON.stringify(data ?? "")).digest("hex").slice(0, 12);
}

/**
 * Detects futile tool-call patterns within the dispatch tool loop.
 * Does NOT break the loop — returns a nudge message for injection into the conversation.
 */
export class LoopDetector {
  private history: Array<{ name: string; argsHash: string; resultHash: string }> = [];

  /**
   * Record a batch of tool calls and their results for one iteration.
   * Returns detection result after analyzing the full history.
   */
  record(
    toolCalls: Array<{ name: string; arguments: Record<string, unknown> }>,
    results: Array<{ content: string }>,
    _iteration: number,
  ): LoopDetection {
    for (let i = 0; i < toolCalls.length; i++) {
      this.history.push({
        name: toolCalls[i].name,
        argsHash: quickHash(toolCalls[i].arguments),
        resultHash: quickHash(results[i]?.content ?? ""),
      });
    }

    // Pattern 1: genericRepeat — same tool + same args called 3+ times
    const counts = new Map<string, number>();
    for (const entry of this.history) {
      const key = `${entry.name}:${entry.argsHash}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const [key, count] of counts) {
      if (count >= 3) {
        const toolName = key.split(":")[0];
        return {
          detected: true,
          pattern: "genericRepeat",
          message: `You have called "${toolName}" with the same arguments ${count} times. The result is unlikely to change. Please try a different approach or tool.`,
        };
      }
    }

    // Pattern 2: knownPollNoProgress — same tool returning identical result 2+ times
    const resultCounts = new Map<string, number>();
    for (const entry of this.history) {
      const key = `${entry.name}:${entry.resultHash}`;
      resultCounts.set(key, (resultCounts.get(key) ?? 0) + 1);
    }
    for (const [key, count] of resultCounts) {
      if (count >= 2) {
        const toolName = key.split(":")[0];
        return {
          detected: true,
          pattern: "knownPollNoProgress",
          message: `"${toolName}" has returned the same result ${count} times. Consider a different strategy instead of repeating the same call.`,
        };
      }
    }

    // Pattern 3: pingPong — two tools alternating 3+ times (6+ entries)
    if (this.history.length >= 6) {
      const recent = this.history.slice(-6);
      const a = recent[0].name;
      const b = recent[1].name;
      if (a !== b) {
        const isPingPong = recent.every((entry, i) => entry.name === (i % 2 === 0 ? a : b));
        if (isPingPong) {
          return {
            detected: true,
            pattern: "pingPong",
            message: `You are alternating between "${a}" and "${b}" without making progress. Please reconsider your approach.`,
          };
        }
      }
    }

    return { detected: false };
  }

  reset(): void {
    this.history = [];
  }
}
