import type { LLMProvider, AgentConfig, TatyaConfig, LLMMessage } from "@tatya/core";
import { createLogger } from "@tatya/core";
import { getProvider } from "@tatya/llm";
import type { ToolRegistry } from "./dispatch.js";

const log = createLogger("delegation");

const MAX_DELEGATION_DEPTH = 3;

export interface DelegationServices {
  config: TatyaConfig;
  llmProvider: LLMProvider;
  toolRegistry?: ToolRegistry;
}

export interface DelegationResult {
  agentName: string;
  response: string;
  inputTokens: number;
  outputTokens: number;
}

/**
 * Delegate a task to a sub-agent. The sub-agent gets its own system prompt,
 * model, and tool access. Results are returned as text.
 */
export async function delegateToAgent(
  agentName: string,
  task: string,
  services: DelegationServices,
  depth = 0,
): Promise<DelegationResult> {
  if (depth >= MAX_DELEGATION_DEPTH) {
    return {
      agentName,
      response: `Error: Maximum delegation depth (${MAX_DELEGATION_DEPTH}) exceeded.`,
      inputTokens: 0,
      outputTokens: 0,
    };
  }

  const agents = services.config.agents;
  if (!agents || !agents[agentName]) {
    return {
      agentName,
      response: `Error: Agent "${agentName}" not found.`,
      inputTokens: 0,
      outputTokens: 0,
    };
  }

  const agentConfig = agents[agentName];
  const model = agentConfig.model || services.config.llm.defaultModel;
  const effectiveProvider = agentConfig.provider
    ? (getProvider(agentConfig.provider) ?? services.llmProvider)
    : services.llmProvider;

  log.info({ agentName, depth, task: task.slice(0, 100) }, "Delegating to sub-agent");

  const messages: LLMMessage[] = [
    { role: "user", content: task },
  ];

  const response = await effectiveProvider.chat({
    model,
    messages,
    systemPrompt: agentConfig.identity.systemPrompt,
    maxTokens: 2000,
  });

  return {
    agentName,
    response: response.content,
    inputTokens: response.inputTokens,
    outputTokens: response.outputTokens,
  };
}

/**
 * Build a delegation tool definition that can be registered as a built-in tool.
 */
export function buildDelegationTool(services: DelegationServices) {
  const agents = services.config.agents;
  if (!agents || Object.keys(agents).length === 0) return null;

  const agentNames = Object.keys(agents);

  return {
    name: "delegate_to_agent",
    description: `Delegate a task to a specialized sub-agent. Available agents: ${agentNames.join(", ")}`,
    inputSchema: {
      type: "object" as const,
      properties: {
        agent: {
          type: "string",
          description: `Name of the agent to delegate to. One of: ${agentNames.join(", ")}`,
        },
        task: {
          type: "string",
          description: "The task or question to delegate to the sub-agent",
        },
      },
      required: ["agent", "task"],
    },
    handler: async (args: Record<string, unknown>): Promise<string> => {
      const result = await delegateToAgent(
        args.agent as string,
        args.task as string,
        services,
      );
      return result.response;
    },
  };
}
