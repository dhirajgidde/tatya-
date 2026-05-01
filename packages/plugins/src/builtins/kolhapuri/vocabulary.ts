/**
 * VocabularyManager — rotates active Kolhapuri vocabulary into the system prompt.
 *
 * Manages a pool of ~208 entries (phrases + cultural terms), keeping ~25 active
 * at a time. Every 2 hours, 8-10 entries rotate out (→ learned) and 8-10 new
 * ones rotate in, category-balanced. Full cycle ≈ 2 days, then resets.
 */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { KolhapuriPhrase, CulturalTerm, PhraseCategory } from "./types.js";
import { KOLHAPURI_PHRASES, CULTURAL_TERMS } from "./lexicon.js";

// --- Vocabulary entry: unified wrapper around phrases + cultural terms ---

export interface VocabEntry {
  id: number;
  type: "phrase" | "cultural";
  text: string;        // phrase or term
  meaning: string;     // English meaning
  category: string;    // PhraseCategory or CulturalTerm.domain
}

// --- Persisted state ---

interface VocabState {
  activeIds: number[];
  learnedIds: number[];
  lastRotation: string;   // ISO timestamp
  rotationCount: number;
}

// --- Rotation result ---

export interface RotationResult {
  added: VocabEntry[];
  retired: VocabEntry[];
}

const ROTATION_INTERVAL_MS = 2 * 60 * 60 * 1000; // 2 hours
const ACTIVE_TARGET = 25;
const ROTATE_COUNT = 9; // 8-10, we pick 9

export class VocabularyManager {
  private readonly entries: VocabEntry[];
  private readonly entryMap: Map<number, VocabEntry>;
  private state: VocabState;
  private readonly statePath: string;

  constructor(statePath: string) {
    this.statePath = statePath;
    this.entries = VocabularyManager.buildLexicon();
    this.entryMap = new Map(this.entries.map((e) => [e.id, e]));
    this.state = this.loadState();
    // Validate loaded IDs against current lexicon
    this.state.activeIds = this.state.activeIds.filter((id) => this.entryMap.has(id));
    this.state.learnedIds = this.state.learnedIds.filter((id) => this.entryMap.has(id));
  }

  /** Build the full vocabulary list from phrases + cultural terms. */
  private static buildLexicon(): VocabEntry[] {
    const entries: VocabEntry[] = [];
    let id = 0;

    for (const p of KOLHAPURI_PHRASES) {
      entries.push({
        id: id++,
        type: "phrase",
        text: p.phrase,
        meaning: p.meaning,
        category: p.category,
      });
    }

    for (const c of CULTURAL_TERMS) {
      entries.push({
        id: id++,
        type: "cultural",
        text: c.term,
        meaning: c.meaning,
        category: c.domain,
      });
    }

    return entries;
  }

  /** Get the current active vocabulary set. */
  getActiveVocabulary(): VocabEntry[] {
    return this.state.activeIds
      .map((id) => this.entryMap.get(id))
      .filter((e): e is VocabEntry => e !== undefined);
  }

  /** Whether a rotation is due (>2 hours since last). */
  needsRotation(): boolean {
    if (this.state.activeIds.length === 0) return true;
    const elapsed = Date.now() - new Date(this.state.lastRotation).getTime();
    return elapsed >= ROTATION_INTERVAL_MS;
  }

  /** Rotate vocabulary: retire oldest active, pick new from pending. */
  rotate(): RotationResult {
    const activeSet = new Set(this.state.activeIds);
    const learnedSet = new Set(this.state.learnedIds);

    // Pending = everything not active and not learned
    let pending = this.entries.filter(
      (e) => !activeSet.has(e.id) && !learnedSet.has(e.id),
    );

    // If pending pool is exhausted, reset learned → pending
    if (pending.length < ROTATE_COUNT) {
      this.state.learnedIds = [];
      pending = this.entries.filter((e) => !activeSet.has(e.id));
    }

    // Retire oldest active entries (first N in the list = oldest)
    const retireCount = Math.min(ROTATE_COUNT, this.state.activeIds.length);
    const retiredIds = this.state.activeIds.splice(0, retireCount);
    const retired = retiredIds
      .map((id) => this.entryMap.get(id))
      .filter((e): e is VocabEntry => e !== undefined);
    this.state.learnedIds.push(...retiredIds);

    // Pick new entries, category-balanced
    const added = this.pickBalanced(pending, ROTATE_COUNT);
    this.state.activeIds.push(...added.map((e) => e.id));

    // If we're under the active target (first run), fill up
    if (this.state.activeIds.length < ACTIVE_TARGET) {
      const stillPending = this.entries.filter(
        (e) =>
          !new Set(this.state.activeIds).has(e.id) &&
          !new Set(this.state.learnedIds).has(e.id),
      );
      const extra = this.pickBalanced(
        stillPending,
        ACTIVE_TARGET - this.state.activeIds.length,
      );
      added.push(...extra);
      this.state.activeIds.push(...extra.map((e) => e.id));
    }

    this.state.lastRotation = new Date().toISOString();
    this.state.rotationCount++;
    this.saveState();

    return { added, retired };
  }

  /** Pick N entries from pool, balanced across categories. */
  private pickBalanced(pool: VocabEntry[], count: number): VocabEntry[] {
    if (pool.length === 0) return [];

    // Category quotas for balanced selection
    const quotas: Array<{ categories: string[]; count: number }> = [
      { categories: ["idiom", "proverb"], count: 2 },
      { categories: ["daily", "exclamation"], count: 2 },
      { categories: ["greeting", "insult_playful"], count: 1 },
      { categories: ["food", "place", "festival"], count: 2 },
      { categories: ["kinship", "agriculture", "daily_life", "clothing", "sport", "art"], count: 1 },
    ];

    const picked: VocabEntry[] = [];
    const usedIds = new Set<number>();

    // Fill quota categories
    for (const quota of quotas) {
      if (picked.length >= count) break;
      const candidates = pool.filter(
        (e) => quota.categories.includes(e.category) && !usedIds.has(e.id),
      );
      const shuffled = VocabularyManager.shuffle(candidates);
      const take = Math.min(quota.count, shuffled.length, count - picked.length);
      for (let i = 0; i < take; i++) {
        picked.push(shuffled[i]);
        usedIds.add(shuffled[i].id);
      }
    }

    // Fill remaining with random picks
    if (picked.length < count) {
      const remaining = pool.filter((e) => !usedIds.has(e.id));
      const shuffled = VocabularyManager.shuffle(remaining);
      const take = Math.min(count - picked.length, shuffled.length);
      for (let i = 0; i < take; i++) {
        picked.push(shuffled[i]);
      }
    }

    return picked;
  }

  /** Fisher-Yates shuffle (returns new array). */
  private static shuffle<T>(arr: T[]): T[] {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  /** Format active vocabulary as an XML block for system prompt injection. */
  formatForPrompt(): string {
    const active = this.getActiveVocabulary();
    if (active.length === 0) return "";

    // Group by display category
    const idioms = active.filter((e) => e.category === "idiom" || e.category === "proverb");
    const phrases = active.filter((e) =>
      ["daily", "exclamation", "greeting", "insult_playful", "food"].includes(e.category),
    );
    const culture = active.filter((e) =>
      ["food", "place", "festival", "art", "sport"].includes(e.category) && e.type === "cultural",
    );
    const kinship = active.filter((e) =>
      ["kinship", "agriculture", "daily_life", "clothing"].includes(e.category) && e.type === "cultural",
    );

    const lines: string[] = [
      "<active_vocabulary>",
      "You are currently practicing these Kolhapuri words. Use 2-3 naturally in each response.",
      "",
    ];

    if (idioms.length > 0) {
      lines.push(
        "Idioms: " +
          idioms.map((e) => `${e.text} (${e.meaning})`).join(" | "),
      );
    }
    if (phrases.length > 0) {
      lines.push(
        "Phrases: " +
          phrases.map((e) => `${e.text} (${e.meaning})`).join(" | "),
      );
    }
    if (culture.length > 0) {
      lines.push(
        "Culture: " +
          culture.map((e) => `${e.text} (${e.meaning})`).join(" | "),
      );
    }
    if (kinship.length > 0) {
      lines.push(
        "Life: " +
          kinship.map((e) => `${e.text} (${e.meaning})`).join(" | "),
      );
    }

    lines.push("");
    lines.push(
      "Weave these in naturally \u2014 don't force all of them. Use idioms when giving advice, phrases for casual chat, cultural terms when relevant.",
    );
    lines.push("</active_vocabulary>");

    return lines.join("\n");
  }

  // --- Persistence ---

  private loadState(): VocabState {
    try {
      const raw = readFileSync(this.statePath, "utf-8");
      return JSON.parse(raw) as VocabState;
    } catch {
      return {
        activeIds: [],
        learnedIds: [],
        lastRotation: new Date(0).toISOString(),
        rotationCount: 0,
      };
    }
  }

  private saveState(): void {
    try {
      mkdirSync(dirname(this.statePath), { recursive: true });
      writeFileSync(this.statePath, JSON.stringify(this.state, null, 2), "utf-8");
    } catch {
      // Non-fatal — vocabulary will just re-initialize next time
    }
  }
}
