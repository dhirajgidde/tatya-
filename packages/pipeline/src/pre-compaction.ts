import type { LLMMessage, LLMProvider } from "@tatya/core";
import type { MemoryStore } from "@tatya/memory";
import { createLogger } from "@tatya/core";

const log = createLogger("pre-compaction");

const MIN_MESSAGES_FOR_EXTRACTION = 5;

/**
 * Extract key facts from messages about to be compacted and persist them to memory.
 * This prevents information loss when summarizeIfNeeded() compresses older messages.
 *
 * @returns Number of facts persisted (0 or 1 — stored as a single memory entry).
 */
export async function preCompactionFlush(
  olderMessages: LLMMessage[],
  memoryStore: MemoryStore,
  llmProvider: LLMProvider,
  model: string,
  sessionKey: string,
  channelId: string,
): Promise<number> {
  // Only extract from user/assistant messages
  const relevant = olderMessages.filter(
    (m) => m.role === "user" || m.role === "assistant",
  );

  if (relevant.length < MIN_MESSAGES_FOR_EXTRACTION) {
    log.debug({ count: relevant.length }, "Too few messages for pre-compaction extraction, skipping");
    return 0;
  }

  const conversationText = relevant
    .filter((m) => m.content)
    .map((m) => `${m.role}: ${m.content}`)
    .join("\n");

  try {
    const response = await llmProvider.chat({
      model,
      messages: [
        {
          role: "user",
          content: `Extract the key facts, decisions, preferences, and important details from this conversation that should be remembered long-term. Output ONLY a bullet list of facts, nothing else. If there are no significant facts, respond with "NONE".\n\n${conversationText}`,
        },
      ],
      systemPrompt: "You extract key facts from conversations for long-term memory storage. Be concise. Output only bullet points.",
      maxTokens: 300,
    });

    const facts = response.content.trim();
    if (!facts || facts === "NONE") {
      log.debug({ sessionKey }, "No significant facts found in pre-compaction extraction");
      return 0;
    }

    await memoryStore.add(
      facts,
      channelId,
      sessionKey,
      undefined,
      { tags: ["auto-extracted", "pre-compaction"], importance: 0.6 },
    );

    log.info({ sessionKey, factsLen: facts.length }, "Pre-compaction facts persisted to memory");
    return 1;
  } catch (err) {
    log.warn({ err, sessionKey }, "Pre-compaction extraction failed");
    return 0;
  }
}
