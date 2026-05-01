import type { LLMMessage, LLMProvider } from "@tatya/core";

export interface SummarizeConfig {
  tokenThreshold?: number;
  preserveRecent?: number;
}

const DEFAULT_TOKEN_THRESHOLD = 4000;
const DEFAULT_PRESERVE_RECENT = 10;

// Rough token estimation: ~4 chars per token
function estimateTokens(messages: LLMMessage[]): number {
  return messages.reduce((sum, m) => sum + Math.ceil((m.content ?? "").length / 4), 0);
}

export async function summarizeIfNeeded(
  messages: LLMMessage[],
  llmProvider: LLMProvider,
  model: string,
  config: SummarizeConfig = {},
  onBeforeCompaction?: (olderMessages: LLMMessage[]) => Promise<void>,
): Promise<LLMMessage[]> {
  const threshold = config.tokenThreshold ?? DEFAULT_TOKEN_THRESHOLD;
  const preserveRecent = config.preserveRecent ?? DEFAULT_PRESERVE_RECENT;

  const totalTokens = estimateTokens(messages);
  if (totalTokens <= threshold || messages.length <= preserveRecent) {
    return messages;
  }

  // Split: older messages to summarize, recent messages to keep
  const cutoff = messages.length - preserveRecent;
  const olderMessages = messages.slice(0, cutoff);
  const recentMessages = messages.slice(cutoff);

  // Flush facts to memory before compaction
  if (onBeforeCompaction) {
    await onBeforeCompaction(olderMessages);
  }

  // Generate summary of older messages
  const conversationText = olderMessages
    .filter((m) => m.content)
    .map((m) => `${m.role}: ${m.content}`)
    .join("\n");

  const summaryResponse = await llmProvider.chat({
    model,
    messages: [
      {
        role: "user",
        content: `Summarize the following conversation concisely, preserving key facts, decisions, and context:\n\n${conversationText}`,
      },
    ],
    systemPrompt: "You are a conversation summarizer. Provide a concise summary that preserves important context, facts, and decisions.",
    maxTokens: 500,
  });

  const summaryMessage: LLMMessage = {
    role: "system",
    content: `[Summary of earlier conversation]\n${summaryResponse.content}`,
  };

  return [summaryMessage, ...recentMessages];
}
