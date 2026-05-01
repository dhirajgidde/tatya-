import { nanoid } from "nanoid";
import type { SessionKey, ChannelId } from "./types.js";

export function generateId(size = 12): string {
  return nanoid(size);
}

export function deriveSessionKey(channelId: ChannelId, from: string, agentId?: string): SessionKey {
  if (agentId && agentId !== "default") {
    return `${channelId}:${from}:${agentId}`;
  }
  return `${channelId}:${from}`;
}

/**
 * Extract the user ID portion from a session key.
 * Session key format: "{channelId}:{from}" or "{channelId}:{from}:{agentId}"
 * Returns the `from` portion (user's platform ID).
 */
export function userIdFromSessionKey(sessionKey: SessionKey): string {
  const parts = sessionKey.split(":");
  return parts.length >= 2 ? parts[1] : sessionKey;
}

export function chunkText(text: string, maxLen: number): string[] {
  if (text.length <= maxLen) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > 0) {
    if (remaining.length <= maxLen) {
      chunks.push(remaining);
      break;
    }
    let splitAt = remaining.lastIndexOf("\n", maxLen);
    if (splitAt <= 0) splitAt = remaining.lastIndexOf(" ", maxLen);
    if (splitAt <= 0) splitAt = maxLen;
    chunks.push(remaining.slice(0, splitAt));
    remaining = remaining.slice(splitAt).trimStart();
  }
  return chunks;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
