import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { randomInt } from "node:crypto";
import { createLogger, type SecurityConfig } from "@tatya/core";

const log = createLogger("security");

interface PendingCode {
  code: string;
  createdAt: number;
  expiresAt: number;
}

export interface PairingCodeEvent {
  channelId: string;
  from: string;
  code: string;
  expiresAt: number;
}

export class SecurityGate {
  private paired = new Map<string, Set<string>>(); // channelId → Set<from>
  private pendingCodes = new Map<string, PendingCode>(); // "channelId:from" → PendingCode
  private storePath: string;

  constructor(
    private config: SecurityConfig,
    storePath?: string,
    private onPairingCode?: (event: PairingCodeEvent) => void,
  ) {
    this.storePath = storePath ?? resolve(process.cwd(), "data", "paired.json");
    this.loadPaired();
  }

  check(channelId: string, from: string, text: string): { allowed: boolean; reply?: string } {
    // 1. Check allowlist
    if (this.isAllowlisted(channelId, from)) {
      return { allowed: true };
    }

    // 2. Check if already paired
    if (this.isPaired(channelId, from)) {
      return { allowed: true };
    }

    // 3. Check if text is a pairing code response
    const key = `${channelId}:${from}`;
    const pending = this.pendingCodes.get(key);
    if (pending) {
      if (Date.now() > pending.expiresAt) {
        this.pendingCodes.delete(key);
        // Code expired, generate new one if pairing enabled
      } else if (text.trim() === pending.code) {
        // Code matches, pair the sender
        this.pair(channelId, from);
        this.pendingCodes.delete(key);
        return { allowed: true, reply: "Paired successfully. You can now chat." };
      } else {
        return { allowed: false, reply: "Invalid code. Please try again." };
      }
    }

    // 4. Auto-trust mode
    if (this.config.autoTrust) {
      this.pair(channelId, from);
      return { allowed: true };
    }

    // 5. If pairing enabled, generate code
    if (this.config.pairing?.enabled) {
      const code = this.generateCode();
      const codeLength = this.config.pairing.codeLength ?? 6;
      const codeExpiry = (this.config.pairing.codeExpiry ?? 300) * 1000;

      const expiresAt = Date.now() + codeExpiry;
      this.pendingCodes.set(key, {
        code,
        createdAt: Date.now(),
        expiresAt,
      });

      log.info({ channelId, from, code }, "Pairing code generated");
      this.onPairingCode?.({ channelId, from, code, expiresAt });
      return {
        allowed: false,
        reply: "You are not authorized. A pairing code has been generated. Please check the server logs and enter the code.",
      };
    }

    // 6. Pairing disabled, reject
    return { allowed: false, reply: "Access denied." };
  }

  private isAllowlisted(channelId: string, from: string): boolean {
    const list = this.config.allowlist?.[channelId];
    if (!list) return false;
    return list.includes("*") || list.includes(from);
  }

  private isPaired(channelId: string, from: string): boolean {
    return this.paired.get(channelId)?.has(from) ?? false;
  }

  pair(channelId: string, from: string): void {
    if (!this.paired.has(channelId)) {
      this.paired.set(channelId, new Set());
    }
    this.paired.get(channelId)!.add(from);
    this.savePaired();
    log.info({ channelId, from }, "Sender paired");
  }

  unpair(channelId: string, from: string): boolean {
    const set = this.paired.get(channelId);
    if (!set || !set.delete(from)) return false;
    if (set.size === 0) this.paired.delete(channelId);
    this.savePaired();
    log.info({ channelId, from }, "Sender unpaired");
    return true;
  }

  listPaired(): Array<{ channelId: string; from: string }> {
    const out: Array<{ channelId: string; from: string }> = [];
    for (const [channelId, set] of this.paired) {
      for (const from of set) out.push({ channelId, from });
    }
    return out;
  }

  private generateCode(): string {
    const length = this.config.pairing?.codeLength ?? 6;
    const max = 10 ** length;
    const code = randomInt(0, max);
    return code.toString().padStart(length, "0");
  }

  private loadPaired(): void {
    try {
      if (existsSync(this.storePath)) {
        const data = JSON.parse(readFileSync(this.storePath, "utf-8"));
        for (const [channelId, senders] of Object.entries(data)) {
          this.paired.set(channelId, new Set(senders as string[]));
        }
      }
    } catch {
      // Start with empty paired store
    }
  }

  private savePaired(): void {
    try {
      const dir = dirname(this.storePath);
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

      const data: Record<string, string[]> = {};
      for (const [channelId, senders] of this.paired) {
        data[channelId] = [...senders];
      }
      writeFileSync(this.storePath, JSON.stringify(data, null, 2));
    } catch (err) {
      log.warn({ err }, "Failed to save paired store");
    }
  }
}
