import Database from "better-sqlite3";
import { generateId } from "@tatya/core";
import { initSchema } from "./schema.js";
import { type EmbeddingProvider, EmbeddingCache } from "./embeddings.js";
import { chunkContent } from "./chunking.js";
import { buildFTS5Query, mergeHybrid, applyTemporalDecay, applyMMR, type ScoredResult } from "./hybrid.js";

export interface MemoryEntry {
  id: string;
  content: string;
  source?: string;
  sessionKey?: string;
  createdAt: number;
  metadata?: Record<string, unknown>;
  tags: string[];
  importance: number;
  pinned: boolean;
  archived: boolean;
  recallCount: number;
  lastRecalled?: number;
  distilledFrom?: string[];
}

export interface SearchResult {
  entry: MemoryEntry;
  chunkText: string;
  score: number;
}

export interface SearchOptions {
  limit?: number;
  tags?: string[];
  minImportance?: number;
  includeArchived?: boolean;
  dateRange?: { from?: number; to?: number };
  /** Filter results to this user only (extracted from session key). Required for multi-user isolation. */
  userId?: string;
}

interface ChunkRow {
  id: string;
  entry_id: string;
  text: string;
  embedding: Buffer | null;
}

interface EntryRow {
  id: string;
  content: string;
  source: string;
  session_key: string;
  created_at: number;
  metadata: string;
  tags: string;
  importance: number;
  pinned: number;
  archived: number;
  recall_count: number;
  last_recalled: number | null;
  distilled_from: string | null;
}

const MIN_SCORE = 0.35;
const MAX_RESULTS = 6;
const CANDIDATE_MULTIPLIER = 4;

export class MemoryStore {
  private db: Database.Database;
  private embeddings: EmbeddingCache | null = null;

  constructor(dbPath: string, embeddingProvider?: EmbeddingProvider | null) {
    this.db = new Database(dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    initSchema(this.db);
    if (embeddingProvider) {
      this.embeddings = new EmbeddingCache(embeddingProvider, this.db);
    }
  }

  /** Expose the database handle for sibling managers (e.g. EpisodeManager). */
  getDb(): Database.Database {
    return this.db;
  }

  async add(
    content: string,
    source?: string,
    sessionKey?: string,
    metadata?: Record<string, unknown>,
    options?: { tags?: string[]; importance?: number; pinned?: boolean },
  ): Promise<string> {
    const id = generateId();
    const tags = JSON.stringify(options?.tags ?? []);
    const importance = options?.importance ?? 0.5;
    const pinned = options?.pinned ? 1 : 0;

    this.db
      .prepare(
        "INSERT INTO entries (id, content, source, session_key, metadata, tags, importance, pinned) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(id, content, source ?? null, sessionKey ?? null, metadata ? JSON.stringify(metadata) : null, tags, importance, pinned);

    const chunks = chunkContent(content);

    for (const chunk of chunks) {
      const chunkId = generateId();
      let embeddingBuf: Buffer | null = null;
      let model: string | null = null;

      if (this.embeddings) {
        try {
          const vec = await this.embeddings.embed(chunk.text);
          embeddingBuf = Buffer.from(vec.buffer);
          model = this.embeddings.id;
        } catch {
          // Embedding failed, store without vector
        }
      }

      const offsets = JSON.stringify({ start: chunk.startOffset, end: chunk.endOffset });
      this.db
        .prepare("INSERT INTO chunks (id, entry_id, text, embedding, model, offsets) VALUES (?, ?, ?, ?, ?, ?)")
        .run(chunkId, id, chunk.text, embeddingBuf, model, offsets);
    }

    return id;
  }

  async search(query: string, options?: SearchOptions | number): Promise<SearchResult[]> {
    const opts: SearchOptions = typeof options === "number" ? { limit: options } : (options ?? {});
    const limit = opts.limit ?? MAX_RESULTS;
    const candidates = limit * CANDIDATE_MULTIPLIER;

    const ftsResults = this.searchFTS(query, candidates, opts);

    if (!this.embeddings) {
      let scored: ScoredResult<SearchResult>[] = ftsResults.map((r) => ({ item: r, score: r.score }));
      scored = applyTemporalDecay(scored, (item) => item.entry.createdAt ? item.entry.createdAt * 1000 : undefined, (item) => item.entry.pinned);
      scored = scored.filter((r) => r.score >= MIN_SCORE);
      scored = applyMMR(scored, (item) => item.chunkText);
      const results = scored.slice(0, limit).map((r) => ({ ...r.item, score: r.score }));
      this.updateRecallStats(results);
      return results;
    }

    const vecResults = await this.searchVector(query, candidates, opts);

    const ftsScored: ScoredResult<SearchResult>[] = ftsResults.map((r) => ({
      item: r,
      score: r.score,
    }));
    const vecScored: ScoredResult<SearchResult>[] = vecResults.map((r) => ({
      item: r,
      score: r.score,
    }));

    let merged = mergeHybrid(vecScored, ftsScored, (item) => `${item.entry.id}:${item.chunkText.slice(0, 50)}`);

    // Post-processing: temporal decay (skip for pinned entries)
    merged = applyTemporalDecay(merged, (item) => item.entry.createdAt ? item.entry.createdAt * 1000 : undefined, (item) => item.entry.pinned);

    // Importance weighting
    merged = merged.map((r) => ({ ...r, score: r.score * r.item.entry.importance }));

    // Filter by minimum score after decay + importance weighting
    merged = merged.filter((r) => r.score >= MIN_SCORE);

    // Post-processing: MMR re-ranking (suppress near-duplicates)
    merged = applyMMR(merged, (item) => item.chunkText);

    const results = merged
      .slice(0, limit)
      .map((r) => ({ ...r.item, score: r.score }));

    this.updateRecallStats(results);
    return results;
  }

  private searchFTS(query: string, limit: number, opts?: SearchOptions): SearchResult[] {
    const ftsQuery = buildFTS5Query(query);
    if (!ftsQuery) return [];

    const conditions: string[] = [];
    const params: unknown[] = [ftsQuery];

    if (!opts?.includeArchived) {
      conditions.push("e.archived = 0");
    }
    if (opts?.userId) {
      conditions.push("(e.session_key IS NULL OR e.session_key LIKE ? || '%')");
      params.push(opts.userId);
    }
    if (opts?.minImportance !== undefined) {
      conditions.push("e.importance >= ?");
      params.push(opts.minImportance);
    }
    if (opts?.dateRange?.from !== undefined) {
      conditions.push("e.created_at >= ?");
      params.push(opts.dateRange.from);
    }
    if (opts?.dateRange?.to !== undefined) {
      conditions.push("e.created_at <= ?");
      params.push(opts.dateRange.to);
    }

    const whereClause = conditions.length > 0 ? " AND " + conditions.join(" AND ") : "";
    params.push(limit);

    try {
      const rows = this.db
        .prepare(`
          SELECT c.text, c.entry_id, rank
          FROM chunks_fts f
          JOIN chunks c ON c.rowid = f.rowid
          JOIN entries e ON e.id = c.entry_id
          WHERE chunks_fts MATCH ?${whereClause}
          ORDER BY rank
          LIMIT ?
        `)
        .all(...params) as Array<{ text: string; entry_id: string; rank: number }>;

      const maxRank = rows.length > 0 ? Math.abs(rows[rows.length - 1].rank) : 1;

      let results = rows.map((r) => {
        const entry = this.getEntry(r.entry_id);
        const score = 1 - Math.abs(r.rank) / (maxRank + 1);
        return { entry: entry!, chunkText: r.text, score };
      }).filter((r) => r.entry);

      // Post-filter by tags (JSON array, small enough for in-memory filtering)
      if (opts?.tags?.length) {
        results = results.filter((r) =>
          opts.tags!.some((tag) => r.entry.tags.includes(tag)),
        );
      }

      return results;
    } catch {
      return [];
    }
  }

  private async searchVector(query: string, limit: number, opts?: SearchOptions): Promise<SearchResult[]> {
    if (!this.embeddings) return [];
    const qvec = await this.embeddings.embed(query);

    const conditions: string[] = ["c.embedding IS NOT NULL"];
    const params: unknown[] = [];

    if (!opts?.includeArchived) {
      conditions.push("e.archived = 0");
    }
    if (opts?.userId) {
      conditions.push("(e.session_key IS NULL OR e.session_key LIKE ? || '%')");
      params.push(opts.userId);
    }
    if (opts?.minImportance !== undefined) {
      conditions.push("e.importance >= ?");
      params.push(opts.minImportance);
    }
    if (opts?.dateRange?.from !== undefined) {
      conditions.push("e.created_at >= ?");
      params.push(opts.dateRange.from);
    }
    if (opts?.dateRange?.to !== undefined) {
      conditions.push("e.created_at <= ?");
      params.push(opts.dateRange.to);
    }

    const whereClause = conditions.join(" AND ");

    const rows = this.db
      .prepare(`SELECT c.id, c.entry_id, c.text, c.embedding FROM chunks c JOIN entries e ON e.id = c.entry_id WHERE ${whereClause}`)
      .all(...params) as ChunkRow[];

    const scored = rows.map((r) => {
      const vec = new Float64Array(r.embedding!.buffer, r.embedding!.byteOffset, r.embedding!.byteLength / 8);
      const sim = cosineSimilarity(qvec, vec);
      return { ...r, score: sim };
    });

    scored.sort((a, b) => b.score - a.score);

    let results = scored.slice(0, limit).map((r) => {
      const entry = this.getEntry(r.entry_id);
      return { entry: entry!, chunkText: r.text, score: r.score };
    }).filter((r) => r.entry);

    // Post-filter by tags
    if (opts?.tags?.length) {
      results = results.filter((r) =>
        opts.tags!.some((tag) => r.entry.tags.includes(tag)),
      );
    }

    return results;
  }

  getEntry(id: string): MemoryEntry | undefined {
    const row = this.db
      .prepare("SELECT * FROM entries WHERE id = ?")
      .get(id) as EntryRow | undefined;
    if (!row) return undefined;
    return this.parseEntryRow(row);
  }

  updateEntry(id: string, updates: Partial<{ tags: string[]; importance: number; pinned: boolean; archived: boolean }>): boolean {
    const sets: string[] = [];
    const params: unknown[] = [];

    if (updates.tags !== undefined) {
      sets.push("tags = ?");
      params.push(JSON.stringify(updates.tags));
    }
    if (updates.importance !== undefined) {
      sets.push("importance = ?");
      params.push(updates.importance);
    }
    if (updates.pinned !== undefined) {
      sets.push("pinned = ?");
      params.push(updates.pinned ? 1 : 0);
    }
    if (updates.archived !== undefined) {
      sets.push("archived = ?");
      params.push(updates.archived ? 1 : 0);
    }

    if (sets.length === 0) return false;
    params.push(id);

    const result = this.db
      .prepare(`UPDATE entries SET ${sets.join(", ")} WHERE id = ?`)
      .run(...params);
    return result.changes > 0;
  }

  deleteEntry(id: string): boolean {
    const result = this.db
      .prepare("DELETE FROM entries WHERE id = ?")
      .run(id);
    return result.changes > 0;
  }

  findByContent(query: string, limit = 10): MemoryEntry[] {
    const ftsQuery = buildFTS5Query(query);
    if (!ftsQuery) return [];

    try {
      const rows = this.db
        .prepare(`
          SELECT DISTINCT e.*
          FROM chunks_fts f
          JOIN chunks c ON c.rowid = f.rowid
          JOIN entries e ON e.id = c.entry_id
          WHERE chunks_fts MATCH ?
          ORDER BY rank
          LIMIT ?
        `)
        .all(ftsQuery, limit) as EntryRow[];

      return rows.map((row) => this.parseEntryRow(row));
    } catch {
      return [];
    }
  }

  listTags(): Array<{ tag: string; count: number }> {
    const rows = this.db
      .prepare("SELECT tags FROM entries WHERE archived = 0 AND tags != '[]'")
      .all() as Array<{ tags: string }>;

    const tagCounts = new Map<string, number>();
    for (const row of rows) {
      try {
        const tags: string[] = JSON.parse(row.tags);
        for (const tag of tags) {
          tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
        }
      } catch {
        // Skip malformed JSON
      }
    }

    return Array.from(tagCounts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count);
  }

  getEntriesByAge(olderThanDays: number, limit = 100): MemoryEntry[] {
    const cutoff = Math.floor(Date.now() / 1000) - olderThanDays * 86400;
    const rows = this.db
      .prepare("SELECT * FROM entries WHERE created_at < ? AND pinned = 0 AND archived = 0 ORDER BY created_at ASC LIMIT ?")
      .all(cutoff, limit) as EntryRow[];

    return rows.map((row) => this.parseEntryRow(row));
  }

  private parseEntryRow(row: EntryRow): MemoryEntry {
    return {
      id: row.id,
      content: row.content,
      source: row.source,
      sessionKey: row.session_key,
      createdAt: row.created_at,
      metadata: row.metadata ? JSON.parse(row.metadata) : undefined,
      tags: row.tags ? JSON.parse(row.tags) : [],
      importance: row.importance ?? 0.5,
      pinned: row.pinned === 1,
      archived: row.archived === 1,
      recallCount: row.recall_count ?? 0,
      lastRecalled: row.last_recalled ?? undefined,
      distilledFrom: row.distilled_from ? JSON.parse(row.distilled_from) : undefined,
    };
  }

  private updateRecallStats(results: SearchResult[]): void {
    if (results.length === 0) return;
    const now = Math.floor(Date.now() / 1000);
    const stmt = this.db.prepare("UPDATE entries SET recall_count = recall_count + 1, last_recalled = ? WHERE id = ?");
    const entryIds = new Set<string>();
    for (const r of results) {
      if (!entryIds.has(r.entry.id)) {
        entryIds.add(r.entry.id);
        stmt.run(now, r.entry.id);
      }
    }
  }

  close(): void {
    this.db.close();
  }
}

function cosineSimilarity(a: Float64Array, b: Float64Array): number {
  let dot = 0, magA = 0, magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}
