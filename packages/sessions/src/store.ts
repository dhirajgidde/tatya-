import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { SessionEntry, SessionKey } from "@tatya/core";

export class SessionStore {
  private sessions: Map<SessionKey, SessionEntry> = new Map();
  private dirty = false;

  constructor(private filePath: string) {
    mkdirSync(dirname(filePath), { recursive: true });
    this.load();
  }

  private load(): void {
    if (!existsSync(this.filePath)) return;
    const data = JSON.parse(readFileSync(this.filePath, "utf-8"));
    for (const entry of data) {
      this.sessions.set(entry.key, entry);
    }
  }

  save(): void {
    if (!this.dirty) return;
    writeFileSync(this.filePath, JSON.stringify([...this.sessions.values()], null, 2));
    this.dirty = false;
  }

  get(key: SessionKey): SessionEntry | undefined {
    return this.sessions.get(key);
  }

  getOrCreate(key: SessionKey, channelId: string, from: string, fromName?: string): SessionEntry {
    let entry = this.sessions.get(key);
    if (!entry) {
      entry = {
        key,
        channelId,
        from,
        fromName,
        createdAt: Date.now(),
        lastActiveAt: Date.now(),
        tokenCount: 0,
      };
      this.sessions.set(key, entry);
      this.dirty = true;
    }
    return entry;
  }

  update(key: SessionKey, partial: Partial<SessionEntry>): void {
    const entry = this.sessions.get(key);
    if (!entry) return;
    Object.assign(entry, partial);
    this.dirty = true;
  }

  list(): SessionEntry[] {
    return [...this.sessions.values()];
  }

  delete(key: SessionKey): boolean {
    const deleted = this.sessions.delete(key);
    if (deleted) this.dirty = true;
    return deleted;
  }
}
