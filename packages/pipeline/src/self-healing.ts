/**
 * Self-Healing Pipeline — detects tool errors, proposes fixes, asks user for permission.
 *
 * Flow:
 * 1. Tool call fails → analyzeError() categorizes it
 * 2. If fixable → proposeFix() generates a fix description
 * 3. Create HealingEvent in store
 * 4. Enrich error message with fix proposal + approve/deny instruction
 * 5. LLM presents fix to user, user approves/denies
 * 6. approve_fix / deny_fix tool called → apply or skip
 */

import { createLogger, type ToolCall } from "@tatya/core";

const log = createLogger("self-healing");

// --- Error Classification ---

export type ErrorCategory =
  | "not_found"          // File/resource not found
  | "permission_denied"  // Access denied
  | "invalid_args"       // Wrong arguments
  | "timeout"            // Operation timed out
  | "network"            // Network error
  | "rate_limit"         // Rate limited
  | "transient"          // Transient/temporary error (already retried)
  | "unknown";           // Unknown error

export interface ErrorAnalysis {
  category: ErrorCategory;
  isFixable: boolean;
  suggestedStrategy: "retry" | "modify_args" | "skip" | "alternative_tool";
  details: string;
}

/**
 * Analyze a tool error to determine its category and fixability.
 */
export function analyzeError(
  toolName: string,
  errorMessage: string,
  toolArgs: Record<string, unknown>,
): ErrorAnalysis {
  const msg = errorMessage.toLowerCase();

  // Transient errors — already retried by retryWithBackoff, not fixable here
  if (msg.includes("timed out") || msg.includes("timeout")) {
    return {
      category: "timeout",
      isFixable: true,
      suggestedStrategy: "retry",
      details: `Tool "${toolName}" timed out. Could retry with a longer timeout or simpler input.`,
    };
  }

  if (msg.includes("429") || msg.includes("rate limit")) {
    return {
      category: "rate_limit",
      isFixable: false,
      suggestedStrategy: "retry",
      details: `Rate limited. This is transient and should resolve automatically.`,
    };
  }

  if (msg.includes("econnreset") || msg.includes("econnrefused") || msg.includes("fetch failed") || msg.includes("network")) {
    return {
      category: "network",
      isFixable: false,
      suggestedStrategy: "retry",
      details: `Network error. This is transient.`,
    };
  }

  // Not found errors — potentially fixable by correcting the path/resource
  if (msg.includes("not found") || msg.includes("enoent") || msg.includes("no such file")) {
    return {
      category: "not_found",
      isFixable: true,
      suggestedStrategy: "modify_args",
      details: `Resource not found for "${toolName}". The path or identifier "${JSON.stringify(toolArgs).slice(0, 200)}" may be incorrect. Try a different path or check if the resource exists.`,
    };
  }

  // Permission errors — potentially fixable by using a different path
  if (msg.includes("permission") || msg.includes("eacces") || msg.includes("eperm") || msg.includes("path not allowed")) {
    return {
      category: "permission_denied",
      isFixable: true,
      suggestedStrategy: "modify_args",
      details: `Permission denied for "${toolName}". The path may be outside the sandbox or require elevated access. Try a different path within the allowed directories.`,
    };
  }

  // Invalid arguments
  if (msg.includes("required") || msg.includes("invalid") || msg.includes("expected") || msg.includes("must be")) {
    return {
      category: "invalid_args",
      isFixable: true,
      suggestedStrategy: "modify_args",
      details: `Invalid arguments for "${toolName}": ${errorMessage}. Try correcting the arguments.`,
    };
  }

  // Blocked command
  if (msg.includes("blocked")) {
    return {
      category: "permission_denied",
      isFixable: true,
      suggestedStrategy: "alternative_tool",
      details: `Command blocked for "${toolName}". Try an alternative approach that doesn't use blocked commands.`,
    };
  }

  // Unknown error
  return {
    category: "unknown",
    isFixable: true,
    suggestedStrategy: "retry",
    details: `Unknown error in "${toolName}": ${errorMessage}`,
  };
}

/**
 * Propose a fix based on error analysis.
 * Returns a human-readable fix description.
 */
export function proposeFix(
  analysis: ErrorAnalysis,
  toolName: string,
  toolArgs: Record<string, unknown>,
): string {
  switch (analysis.suggestedStrategy) {
    case "retry":
      return `Retry the "${toolName}" tool call. The error appears to be temporary.`;

    case "modify_args": {
      if (analysis.category === "not_found") {
        const pathArg = toolArgs.path ?? toolArgs.filePath ?? toolArgs.url ?? toolArgs.command;
        return `The resource "${pathArg}" was not found. I can try to find the correct path or use an alternative.`;
      }
      if (analysis.category === "permission_denied") {
        return `Access was denied. I can try a different path within the allowed directories, or skip this operation.`;
      }
      if (analysis.category === "invalid_args") {
        return `The arguments were invalid. I can try with corrected parameters.`;
      }
      return `I can try modifying the arguments for "${toolName}" to avoid the error.`;
    }

    case "skip":
      return `Skip the "${toolName}" tool call and continue without it.`;

    case "alternative_tool":
      return `Use an alternative approach instead of "${toolName}".`;

    default:
      return `Attempt to recover from the error in "${toolName}".`;
  }
}

/**
 * Build an enriched error message that includes the fix proposal
 * and instructions for the LLM to present to the user.
 */
export function buildHealingErrorMessage(
  originalError: string,
  healingEventId: string,
  fixDescription: string,
): string {
  return `${originalError}\n\n` +
    `[Self-healing] A potential fix has been identified: ${fixDescription}\n` +
    `To apply this fix, use the approve_fix tool with id="${healingEventId}".\n` +
    `To skip this fix and continue normally, use the deny_fix tool with id="${healingEventId}".\n` +
    `Present this fix proposal to the user and let them decide.`;
}

/**
 * Apply a fix by retrying a tool call with optional modified arguments.
 */
export async function applyFix(
  toolCall: ToolCall,
  registry: { getTool(name: string): { handler: (args: Record<string, unknown>) => Promise<string> } | undefined },
  modifiedArgs?: Record<string, unknown>,
): Promise<{ success: boolean; result: string }> {
  const tool = registry.getTool(toolCall.name);
  if (!tool) {
    return { success: false, result: `Tool "${toolCall.name}" not found` };
  }

  try {
    const args = modifiedArgs ?? toolCall.arguments;
    const result = await tool.handler(args);
    log.info({ tool: toolCall.name }, "Self-healing fix applied successfully");
    return { success: true, result };
  } catch (err) {
    log.warn({ err, tool: toolCall.name }, "Self-healing fix failed");
    return { success: false, result: `Fix failed: ${(err as Error).message}` };
  }
}
