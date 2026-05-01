import type { TatyaConfig, AgentConfig, InboundMessage } from "@tatya/core";

export interface ResolvedAgent {
  agentId: string;
  agent: AgentConfig;
}

// Runtime per-peer agent overrides (set by phrase-based switching)
const peerAgentOverrides = new Map<string, string>();

const ACTIVATE_PATTERNS = [
  /^(?:talk to|switch to|connect to|call)\s+(\w+)$/i,
  /^(\w+)\s*(?:शी बोल|ला बोलव|ला कनेक्ट कर|शी connect कर)$/i,
  /^ए\s+(\w+)$/i,
];

const DEACTIVATE_PATTERNS = [
  /^(?:bye|stop|disconnect|leave)\s+(\w+)$/i,
  /^(\w+)\s*(?:बस|चल निघ|bye|बंद कर)$/i,
  /^(?:bye|बाय)\s+(\w+)$/i,
];

export interface SwitchResult {
  switched: boolean;
  agentId?: string;
  greeting?: string;
}

export function detectAgentSwitch(
  msg: InboundMessage,
  config: TatyaConfig,
): SwitchResult {
  const text = msg.text.trim();
  const agents = config.agents;
  if (!agents) return { switched: false };

  const peerKey = `${msg.channelId}:${msg.from}`;

  for (const pattern of ACTIVATE_PATTERNS) {
    const match = text.match(pattern);
    if (match) {
      const name = match[1].toLowerCase();
      const agentId = findAgentByName(name, agents);
      if (agentId) {
        peerAgentOverrides.set(peerKey, agentId);
        const agentName = agents[agentId].identity.name;
        return {
          switched: true,
          agentId,
          greeting: `${agentName} connected. बोल काय बोलायचंय.`,
        };
      }
    }
  }

  for (const pattern of DEACTIVATE_PATTERNS) {
    const match = text.match(pattern);
    if (match) {
      const name = match[1].toLowerCase();
      const agentId = findAgentByName(name, agents);
      if (agentId && peerAgentOverrides.get(peerKey) === agentId) {
        peerAgentOverrides.delete(peerKey);
        const agentName = agents[agentId].identity.name;
        return {
          switched: true,
          agentId: undefined,
          greeting: `${agentName} disconnected. Back to default.`,
        };
      }
    }
  }

  return { switched: false };
}

function findAgentByName(
  name: string,
  agents: Record<string, AgentConfig>,
): string | undefined {
  if (agents[name]) return name;
  for (const [id, agent] of Object.entries(agents)) {
    if (agent.identity.name.toLowerCase() === name) return id;
  }
  return undefined;
}

export function resolveAgent(
  msg: InboundMessage,
  config: TatyaConfig,
): ResolvedAgent | null {
  const agents = config.agents;
  if (!agents || Object.keys(agents).length === 0) return null;

  const requestedAgent = msg.metadata?.requestedAgent as string | undefined;
  if (requestedAgent && agents[requestedAgent]) {
    return { agentId: requestedAgent, agent: agents[requestedAgent] };
  }

  const peerKey = `${msg.channelId}:${msg.from}`;
  const overrideAgent = peerAgentOverrides.get(peerKey);
  if (overrideAgent && agents[overrideAgent]) {
    return { agentId: overrideAgent, agent: agents[overrideAgent] };
  }

  const routing = config.routing;
  const channelId = msg.channelId;
  const from = msg.from;

  if (routing?.[channelId]?.peers?.[from]) {
    const agentId = routing[channelId].peers![from];
    const agent = agents[agentId];
    if (agent) return { agentId, agent };
  }

  if (routing?.[channelId]?.default) {
    const agentId = routing[channelId].default;
    const agent = agents[agentId];
    if (agent) return { agentId, agent };
  }

  if (agents.default) {
    return { agentId: "default", agent: agents.default };
  }

  const firstId = Object.keys(agents)[0];
  return { agentId: firstId, agent: agents[firstId] };
}
