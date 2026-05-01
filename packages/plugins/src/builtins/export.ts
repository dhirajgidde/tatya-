import type { PluginDefinition, PluginContext } from "@tatya/core";

export const exportPlugin: PluginDefinition = {
  id: "tatya-export",
  name: "Export",

  async activate(ctx: PluginContext) {
    ctx.registerTool(
      "export_transcript",
      "Export a conversation transcript as markdown or JSON. Provide the session key and format.",
      {
        type: "object",
        properties: {
          sessionKey: {
            type: "string",
            description: "The session key to export (e.g., 'telegram:user123')",
          },
          format: {
            type: "string",
            description: "Output format",
            enum: ["markdown", "json"],
          },
        },
        required: ["sessionKey"],
      },
      async (args) => {
        const sessionKey = args.sessionKey as string;
        const format = (args.format as string) ?? "markdown";

        // Read transcript from disk directly
        const { readFileSync, existsSync } = await import("node:fs");
        const { join } = await import("node:path");
        const safe = sessionKey.replace(/[^a-zA-Z0-9_:-]/g, "_");
        const fp = join(ctx.config.session.transcriptDir, `${safe}.jsonl`);
        if (!existsSync(fp)) {
          return `No transcript found for session: ${sessionKey}`;
        }
        const lines = readFileSync(fp, "utf-8").trim().split("\n").filter(Boolean);
        const messages = lines.map((l: string) => JSON.parse(l) as { role: string; content: string; timestamp: number });

        if (!messages.length) {
          return `Empty transcript for session: ${sessionKey}`;
        }

        if (format === "json") {
          return JSON.stringify(messages, null, 2);
        }

        // Markdown format
        let output = `# Transcript: ${sessionKey}\n\n`;
        for (const msg of messages) {
          const time = new Date(msg.timestamp).toLocaleString();
          const role = msg.role === "user" ? "**User**" : "**Assistant**";
          output += `### ${role} (${time})\n\n${msg.content}\n\n---\n\n`;
        }
        return output;
      },
    );
  },
};
