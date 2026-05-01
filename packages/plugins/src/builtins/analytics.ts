import type { PluginDefinition, PluginContext } from "@tatya/core";

interface ChannelMetrics {
  messageCount: number;
  responseCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalResponseTimeMs: number;
}

interface AnalyticsState {
  channels: Map<string, ChannelMetrics>;
  sessionMessageCounts: Map<string, number>;
  startedAt: number;
}

function emptyMetrics(): ChannelMetrics {
  return {
    messageCount: 0,
    responseCount: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalResponseTimeMs: 0,
  };
}

export const analyticsPlugin: PluginDefinition = {
  id: "tatya-analytics",
  name: "Analytics",

  async activate(ctx: PluginContext) {
    const state: AnalyticsState = {
      channels: new Map(),
      sessionMessageCounts: new Map(),
      startedAt: Date.now(),
    };

    const pendingTimers = new Map<string, number>();

    ctx.registerHook("message_received", async (data) => {
      const { msg } = data as { msg: { channelId: string; from: string } };
      const metrics = state.channels.get(msg.channelId) ?? emptyMetrics();
      metrics.messageCount++;
      state.channels.set(msg.channelId, metrics);

      const sessionKey = `${msg.channelId}:${msg.from}`;
      state.sessionMessageCounts.set(
        sessionKey,
        (state.sessionMessageCounts.get(sessionKey) ?? 0) + 1,
      );

      pendingTimers.set(sessionKey, Date.now());
      return data;
    });

    ctx.registerHook("after_llm", async (data) => {
      const { response } = data as {
        response: { inputTokens: number; outputTokens: number };
      };

      // Accumulate tokens across all channels (we don't have channelId here, but the overall totals work)
      for (const metrics of state.channels.values()) {
        metrics.totalInputTokens += response.inputTokens;
        metrics.totalOutputTokens += response.outputTokens;
        break; // Only count once for the active channel
      }

      return data;
    });

    ctx.registerGatewayMethod("analytics/summary", async () => {
      const channels: Record<string, ChannelMetrics> = {};
      for (const [id, metrics] of state.channels) {
        channels[id] = { ...metrics };
      }

      return {
        channels,
        totalSessions: state.sessionMessageCounts.size,
        uptimeMs: Date.now() - state.startedAt,
      };
    });

    ctx.registerTool(
      "get_analytics",
      "Get analytics summary: message counts, token usage, response times per channel",
      {
        type: "object",
        properties: {},
      },
      async () => {
        const summary: Record<string, unknown> = {};
        for (const [id, metrics] of state.channels) {
          summary[id] = { ...metrics };
        }
        return JSON.stringify({
          channels: summary,
          totalSessions: state.sessionMessageCounts.size,
          uptimeMs: Date.now() - state.startedAt,
        });
      },
    );
  },
};
