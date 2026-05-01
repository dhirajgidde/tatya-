import type { ToolCall, TatyaConfig } from "@tatya/core";
import { createLogger } from "@tatya/core";

const log = createLogger("tool-confirm");

const DEFAULT_TIMEOUT_MS = 60_000;

export type ToolApprovalMode = "auto" | "confirm";

export interface ToolConfirmConfig {
  confirmTools?: string[];
  timeoutMs?: number;
}

/**
 * Check whether a tool call requires user confirmation before execution.
 */
export function shouldConfirm(
  toolName: string,
  config: ToolConfirmConfig,
): boolean {
  if (!config.confirmTools || config.confirmTools.length === 0) return false;
  return config.confirmTools.includes(toolName);
}

/**
 * Request confirmation from the user via a channel callback.
 * Returns true if the user approves, false if denied or timed out.
 */
export async function requestConfirmation(
  toolCall: ToolCall,
  sendConfirmation: (message: string) => Promise<void>,
  waitForResponse: () => Promise<string>,
  config: ToolConfirmConfig = {},
): Promise<boolean> {
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const message = [
    `Tool confirmation required:`,
    `  Tool: ${toolCall.name}`,
    `  Arguments: ${JSON.stringify(toolCall.arguments, null, 2)}`,
    ``,
    `Reply "yes" to approve or "no" to deny.`,
  ].join("\n");

  await sendConfirmation(message);

  log.info({ tool: toolCall.name }, "Awaiting user confirmation");

  try {
    const response = await Promise.race([
      waitForResponse(),
      new Promise<string>((_, reject) =>
        setTimeout(() => reject(new Error("Confirmation timeout")), timeoutMs),
      ),
    ]);

    const normalized = response.trim().toLowerCase();
    const approved = normalized === "yes" || normalized === "y" || normalized === "approve";

    log.info({ tool: toolCall.name, approved }, "Confirmation response received");
    return approved;
  } catch {
    log.warn({ tool: toolCall.name }, "Confirmation timed out");
    return false;
  }
}

/**
 * Get the approval mode for a tool based on configuration.
 */
export function getToolApprovalMode(
  toolName: string,
  config: ToolConfirmConfig,
): ToolApprovalMode {
  return shouldConfirm(toolName, config) ? "confirm" : "auto";
}
