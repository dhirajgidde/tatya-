import { appendFileSync, readFileSync, readdirSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { SessionKey, TranscriptMessage } from "@tatya/core";

export interface TranscriptSearchResult {
  sessionKey: string;
  message: TranscriptMessage;
  matchSnippet: string;
}

export class TranscriptStore {
  constructor(private dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  private pathFor(key: SessionKey): string {
    const safe = key.replace(/[^a-zA-Z0-9_:-]/g, "_");
    return join(this.dir, `${safe}.jsonl`);
  }

  append(key: SessionKey, msg: TranscriptMessage): void {
    const line = JSON.stringify(msg) + "\n";
    appendFileSync(this.pathFor(key), line);
  }

  read(key: SessionKey, limit?: number): TranscriptMessage[] {
    const fp = this.pathFor(key);
    if (!existsSync(fp)) return [];
    const lines = readFileSync(fp, "utf-8").trim().split("\n").filter(Boolean);
    const msgs = lines.map((l) => JSON.parse(l) as TranscriptMessage);
    if (limit && msgs.length > limit) return msgs.slice(-limit);
    return msgs;
  }

  getRecentHistory(key: SessionKey, maxMessages = 50): TranscriptMessage[] {
    return this.read(key, maxMessages);
  }

  /**
   * Search across all transcripts for a user. Filters by userId (matches session keys containing the userId).
   * Returns matching messages with context snippets.
   */
  searchTranscripts(query: string, userId?: string, limit = 10): TranscriptSearchResult[] {
    const results: TranscriptSearchResult[] = [];
    const queryLower = query.toLowerCase();
    const queryTerms = queryLower.split(/\s+/).filter(t => t.length > 2);
    if (queryTerms.length === 0) return [];

    let files: string[];
    try {
      files = readdirSync(this.dir).filter(f => f.endsWith(".jsonl"));
    } catch {
      return [];
    }

    for (const file of files) {
      const sessionKey = file.replace(/\.jsonl$/, "").replace(/_/g, ":");
      if (userId && !sessionKey.includes(userId)) continue;

      const fp = join(this.dir, file);
      let content: string;
      try {
        content = readFileSync(fp, "utf-8");
      } catch {
        continue;
      }

      const lines = content.trim().split("\n").filter(Boolean);
      for (const line of lines) {
        try {
          const msg = JSON.parse(line) as TranscriptMessage;
          const textLower = msg.content.toLowerCase();
          const matchCount = queryTerms.filter(t => textLower.includes(t)).length;
          if (matchCount >= Math.ceil(queryTerms.length * 0.5)) {
            const idx = textLower.indexOf(queryTerms[0]);
            const start = Math.max(0, idx - 50);
            const end = Math.min(msg.content.length, idx + query.length + 100);
            const snippet = (start > 0 ? "..." : "") + msg.content.slice(start, end) + (end < msg.content.length ? "..." : "");
            results.push({ sessionKey, message: msg, matchSnippet: snippet });
            if (results.length >= limit) return results;
          }
        } catch {
          continue;
        }
      }
    }

    return results.sort((a, b) => (b.message.timestamp ?? 0) - (a.message.timestamp ?? 0)).slice(0, limit);
  }
}
