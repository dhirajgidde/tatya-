/**
 * Session Search Plugin
 *
 * Provides cross-session transcript search — searches across all of a user's
 * past conversations to find relevant context. Inspired by Hermes agent's
 * FTS5 session search with LLM summarization.
 */

import type { PluginContext } from "@tatya/core";
import type { TranscriptStore } from "@tatya/sessions";

export interface SessionSearchOptions {
  transcriptStore: TranscriptStore;
}

export function createSessionSearchPlugin(opts: SessionSearchOptions) {
  return (ctx: PluginContext) => {
    const { transcriptStore } = opts;

    ctx.registerTool(
      "search_sessions",
      "Search across all past conversation transcripts for a user. Finds messages matching the query from any previous session. Useful for recalling past discussions, finding when something was said, or building context from history.",
      {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Search query — keywords or phrases to find in past conversations",
          },
          limit: {
            type: "number",
            description: "Maximum results to return (default 10)",
          },
        },
        required: ["query"],
      },
      async (args: Record<string, unknown>) => {
        const query = args.query as string;
        const limit = (args.limit as number) ?? 10;
        const userId = (args._msgFrom as string) ?? undefined;

        const results = transcriptStore.searchTranscripts(query, userId, limit);

        if (results.length === 0) {
          return JSON.stringify({ found: 0, message: "No matching messages found in past sessions." });
        }

        const formatted = results.map((r) => ({
          session: r.sessionKey,
          role: r.message.role,
          timestamp: r.message.timestamp ? new Date(r.message.timestamp).toISOString() : "unknown",
          snippet: r.matchSnippet,
        }));

        return JSON.stringify({ found: results.length, results: formatted });
      },
    );

    ctx.logger.info("Session search plugin loaded — search_sessions tool registered");
  };
}
