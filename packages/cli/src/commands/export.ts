import { loadConfig } from "@tatya/core";
import { TranscriptStore } from "@tatya/sessions";
import { writeFileSync } from "node:fs";
import { heading, muted, warn, success } from "../theme.js";

export async function exportCommand(
  sessionId: string,
  opts: { config?: string; format?: string; output?: string },
): Promise<void> {
  const config = loadConfig(opts.config);
  const transcriptStore = new TranscriptStore(config.session.transcriptDir);

  const messages = transcriptStore.read(sessionId);

  if (messages.length === 0) {
    console.log(warn(`No transcript found for session: ${sessionId}`));
    return;
  }

  const format = opts.format ?? "markdown";
  let content: string;

  if (format === "json") {
    content = JSON.stringify(messages, null, 2);
  } else {
    // Markdown format
    content = `# Transcript: ${sessionId}\n\n`;
    for (const msg of messages) {
      const time = new Date(msg.timestamp).toLocaleString();
      const role = msg.role === "user" ? "**User**" : "**Assistant**";
      content += `### ${role} (${time})\n\n${msg.content}\n\n---\n\n`;
    }
  }

  if (opts.output) {
    writeFileSync(opts.output, content);
    console.log(success(`Exported to: ${opts.output}`));
  } else {
    console.log(content);
  }

  console.log(muted(`  ${messages.length} messages exported (${format})`));
}
