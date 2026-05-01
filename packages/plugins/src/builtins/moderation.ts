import type { PluginDefinition, PluginContext } from "@tatya/core";

export interface ModerationConfig {
  profanityWords?: string[];
  piiPatterns?: boolean;
  maxMessageLength?: number;
}

const DEFAULT_PROFANITY_WORDS: string[] = [];

// Common PII patterns
const PII_PATTERNS = {
  email: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/g,
  phone: /\b\d{3}[-.]?\d{3}[-.]?\d{4}\b/g,
  ssn: /\b\d{3}-\d{2}-\d{4}\b/g,
  creditCard: /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/g,
};

export function checkProfanity(text: string, wordList: string[]): string[] {
  const lower = text.toLowerCase();
  return wordList.filter((word) => lower.includes(word.toLowerCase()));
}

export function detectPII(text: string): Array<{ type: string; match: string }> {
  const findings: Array<{ type: string; match: string }> = [];

  for (const [type, pattern] of Object.entries(PII_PATTERNS)) {
    const matches = text.match(pattern);
    if (matches) {
      for (const match of matches) {
        findings.push({ type, match });
      }
    }
  }

  return findings;
}

export function redactPII(text: string): string {
  let redacted = text;
  for (const [, pattern] of Object.entries(PII_PATTERNS)) {
    redacted = redacted.replace(pattern, "[REDACTED]");
  }
  return redacted;
}

export const moderationPlugin: PluginDefinition = {
  id: "tatya-moderation",
  name: "Moderation",

  async activate(ctx: PluginContext) {
    const config: ModerationConfig = ((ctx.config as unknown as Record<string, unknown>).moderation as ModerationConfig) ?? {};
    const profanityList = config.profanityWords ?? DEFAULT_PROFANITY_WORDS;
    const checkPii = config.piiPatterns ?? true;
    const maxLen = config.maxMessageLength ?? 10000;

    ctx.registerHook("message_received", async (data) => {
      const { msg } = data as { msg: { text?: string; channelId: string; from: string } };

      if (!msg?.text) return data;

      // Length check
      if (msg.text.length > maxLen) {
        ctx.logger.warn({ from: msg.from, length: msg.text.length }, "Message exceeds max length");
      }

      // Profanity check
      if (profanityList.length > 0) {
        const found = checkProfanity(msg.text, profanityList);
        if (found.length > 0) {
          ctx.logger.warn({ from: msg.from, count: found.length }, "Profanity detected");
        }
      }

      // PII detection
      if (checkPii) {
        const piiFindings = detectPII(msg.text);
        if (piiFindings.length > 0) {
          ctx.logger.warn(
            { from: msg.from, types: piiFindings.map((f) => f.type) },
            "PII detected in message",
          );
        }
      }

      return data;
    });

    // Also check outgoing messages
    ctx.registerHook("before_send", async (data) => {
      const { text } = data as { text: string };

      if (checkPii) {
        const piiFindings = detectPII(text);
        if (piiFindings.length > 0) {
          ctx.logger.warn({ types: piiFindings.map((f) => f.type) }, "PII detected in response");
          // Redact PII in outgoing messages
          return { ...data as object, text: redactPII(text) };
        }
      }

      return data;
    });
  },
};
