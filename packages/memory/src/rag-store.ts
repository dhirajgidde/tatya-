/**
 * RAG Store — Retrieval-Augmented Generation document store.
 *
 * Manages ingestion, chunking, embedding, and hybrid search over
 * documents from files, URLs, text, and directories. Supports
 * vector + FTS5 hybrid search with cosine similarity scoring.
 */

import type Database from "better-sqlite3";
import { generateId } from "@tatya/core";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname, basename } from "node:path";
import { execSync } from "node:child_process";

// --- Types ---

export interface RAGDocument {
  id: string;
  source: string;
  sourceType: "file" | "url" | "text" | "directory";
  title?: string;
  ingestedAt: number;
  chunkCount: number;
  metadata: Record<string, unknown>;
  status: "active" | "archived";
}

export interface RAGChunk {
  id: string;
  documentId: string;
  text: string;
  chunkIndex: number;
  metadata: Record<string, unknown>;
}

export interface RAGSearchResult {
  chunk: RAGChunk;
  document: RAGDocument;
  score: number;
}

// --- Row types for SQLite ---

interface RAGDocumentRow {
  id: string;
  source: string;
  source_type: string;
  title: string | null;
  ingested_at: number;
  chunk_count: number;
  metadata: string | null;
  status: string;
}

interface RAGChunkRow {
  id: string;
  document_id: string;
  text: string;
  embedding: Buffer | null;
  model: string | null;
  chunk_index: number;
  metadata: string | null;
}

// --- Embedding provider interface ---

export interface RAGEmbeddingProvider {
  embed(text: string): Promise<Float32Array>;
}

function safeJsonParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json);
  } catch {
    return fallback;
  }
}

// --- Helper functions ---

/**
 * Split text into chunks of approximately chunkSize characters with overlap.
 * Splits on paragraph boundaries (double newlines), then on sentence boundaries if needed.
 */
export function chunkTextForRAG(text: string, chunkSize = 1600, overlap = 320): string[] {
  if (!text || text.trim().length === 0) return [];
  if (text.length <= chunkSize) return [text];

  const paragraphs = text.split(/\n\n+/);
  const chunks: string[] = [];
  let current = "";

  for (const para of paragraphs) {
    if (current.length + para.length + 2 > chunkSize && current.length > 0) {
      chunks.push(current.trim());
      // Keep overlap from the end of the current chunk
      const overlapText = current.slice(-overlap);
      current = overlapText + "\n\n" + para;
    } else {
      current = current.length > 0 ? current + "\n\n" + para : para;
    }

    // If a single paragraph exceeds chunkSize, split by sentences
    if (current.length > chunkSize) {
      const sentences = current.match(/[^.!?]+[.!?]+\s*/g) ?? [current];
      let sentenceBuffer = "";

      for (const sentence of sentences) {
        if (sentenceBuffer.length + sentence.length > chunkSize && sentenceBuffer.length > 0) {
          chunks.push(sentenceBuffer.trim());
          const sentenceOverlap = sentenceBuffer.slice(-overlap);
          sentenceBuffer = sentenceOverlap + sentence;
        } else {
          sentenceBuffer += sentence;
        }
      }
      current = sentenceBuffer;
    }
  }

  if (current.trim().length > 0) {
    chunks.push(current.trim());
  }

  return chunks;
}

/**
 * Strip HTML tags from a string, collapsing whitespace.
 */
export function stripHtmlTags(html: string): string {
  return html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Parse PDF text by shelling out to pdftotext.
 * Returns extracted text, or throws if pdftotext is not available.
 */
export async function parsePdfText(filePath: string): Promise<string> {
  try {
    const result = execSync(`pdftotext "${filePath}" -`, {
      encoding: "utf-8",
      maxBuffer: 50 * 1024 * 1024,
    });
    return result;
  } catch {
    throw new Error(
      `PDF parsing failed for '${filePath}'. Ensure 'pdftotext' (poppler-utils) is installed.`,
    );
  }
}

/**
 * Cosine similarity between two Float32Array vectors.
 */
export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  let dot = 0, magA = 0, magB = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * Simple glob-like pattern matching (supports * wildcard).
 */
function matchesPattern(filename: string, pattern: string): boolean {
  const regex = new RegExp(
    "^" + pattern.replace(/\./g, "\\.").replace(/\*/g, ".*") + "$",
  );
  return regex.test(filename);
}

export class RAGStore {
  private db: Database.Database;
  private embeddingProvider?: RAGEmbeddingProvider;

  constructor(db: Database.Database, embeddingProvider?: RAGEmbeddingProvider) {
    this.db = db;
    this.embeddingProvider = embeddingProvider;
  }

  /**
   * Ingest a plain text string, chunking and optionally embedding it.
   */
  async ingestText(text: string, title?: string, metadata?: Record<string, unknown>): Promise<RAGDocument> {
    const id = generateId();
    const now = Math.floor(Date.now() / 1000);
    const meta = metadata ?? {};
    const chunks = chunkTextForRAG(text);

    this.db.prepare(`
      INSERT INTO rag_documents (id, source, source_type, title, ingested_at, chunk_count, metadata, status)
      VALUES (?, ?, 'text', ?, ?, ?, ?, 'active')
    `).run(
      id,
      title ?? "text-input",
      title ?? null,
      now,
      chunks.length,
      JSON.stringify(meta),
    );

    await this.insertChunks(id, chunks);

    return {
      id,
      source: title ?? "text-input",
      sourceType: "text",
      title,
      ingestedAt: now,
      chunkCount: chunks.length,
      metadata: meta,
      status: "active",
    };
  }

  /**
   * Ingest a file from disk. Detects type by extension (.md, .txt, .json, .csv, .pdf).
   */
  async ingestFile(filePath: string, title?: string): Promise<RAGDocument> {
    const ext = extname(filePath).toLowerCase();
    let content: string;

    if (ext === ".pdf") {
      content = await parsePdfText(filePath);
    } else {
      content = readFileSync(filePath, "utf-8");
    }

    const id = generateId();
    const now = Math.floor(Date.now() / 1000);
    const docTitle = title ?? basename(filePath);
    const chunks = chunkTextForRAG(content);
    const metadata: Record<string, unknown> = { filePath, fileType: ext };

    this.db.prepare(`
      INSERT INTO rag_documents (id, source, source_type, title, ingested_at, chunk_count, metadata, status)
      VALUES (?, ?, 'file', ?, ?, ?, ?, 'active')
    `).run(
      id,
      filePath,
      docTitle,
      now,
      chunks.length,
      JSON.stringify(metadata),
    );

    await this.insertChunks(id, chunks);

    return {
      id,
      source: filePath,
      sourceType: "file",
      title: docTitle,
      ingestedAt: now,
      chunkCount: chunks.length,
      metadata,
      status: "active",
    };
  }

  /**
   * Ingest content from a URL. Fetches and strips HTML if needed.
   */
  async ingestUrl(url: string, title?: string): Promise<RAGDocument> {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
    }
    let content = await response.text();

    // Strip HTML tags if content looks like HTML
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("html") || content.trimStart().startsWith("<")) {
      content = stripHtmlTags(content);
    }

    const id = generateId();
    const now = Math.floor(Date.now() / 1000);
    const docTitle = title ?? url;
    const chunks = chunkTextForRAG(content);
    const metadata: Record<string, unknown> = { sourceUrl: url };

    this.db.prepare(`
      INSERT INTO rag_documents (id, source, source_type, title, ingested_at, chunk_count, metadata, status)
      VALUES (?, ?, 'url', ?, ?, ?, ?, 'active')
    `).run(
      id,
      url,
      docTitle,
      now,
      chunks.length,
      JSON.stringify(metadata),
    );

    await this.insertChunks(id, chunks);

    return {
      id,
      source: url,
      sourceType: "url",
      title: docTitle,
      ingestedAt: now,
      chunkCount: chunks.length,
      metadata,
      status: "active",
    };
  }

  /**
   * Ingest all matching files from a directory.
   */
  async ingestDirectory(dirPath: string, pattern?: string): Promise<RAGDocument[]> {
    const entries = readdirSync(dirPath);
    const documents: RAGDocument[] = [];

    for (const entry of entries) {
      const fullPath = join(dirPath, entry);
      const stat = statSync(fullPath);

      if (!stat.isFile()) continue;
      if (pattern && !matchesPattern(entry, pattern)) continue;

      const doc = await this.ingestFile(fullPath);
      documents.push(doc);
    }

    return documents;
  }

  /**
   * Search RAG chunks using hybrid vector + FTS5 search.
   */
  async search(query: string, limit = 5): Promise<RAGSearchResult[]> {
    const vectorResults = await this.searchVector(query, limit * 4);
    const ftsResults = this.searchFTS(query, limit * 4);

    if (vectorResults.length === 0 && ftsResults.length === 0) return [];

    // If only one source has results, use it directly
    if (vectorResults.length === 0) {
      return ftsResults.slice(0, limit);
    }
    if (ftsResults.length === 0) {
      return vectorResults.slice(0, limit);
    }

    // Hybrid merge: 70% vector, 30% FTS5
    const merged = new Map<string, RAGSearchResult>();

    const maxVecScore = Math.max(...vectorResults.map(r => r.score));
    for (const r of vectorResults) {
      const normScore = maxVecScore > 0 ? r.score / maxVecScore : 0;
      merged.set(r.chunk.id, { ...r, score: normScore * 0.7 });
    }

    const maxFtsScore = Math.max(...ftsResults.map(r => r.score));
    for (const r of ftsResults) {
      const normScore = maxFtsScore > 0 ? r.score / maxFtsScore : 0;
      const existing = merged.get(r.chunk.id);
      if (existing) {
        existing.score += normScore * 0.3;
      } else {
        merged.set(r.chunk.id, { ...r, score: normScore * 0.3 });
      }
    }

    return [...merged.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  /**
   * List all documents (active and archived).
   */
  listDocuments(): RAGDocument[] {
    const rows = this.db.prepare(
      "SELECT * FROM rag_documents ORDER BY ingested_at DESC",
    ).all() as RAGDocumentRow[];
    return rows.map(r => this.rowToDocument(r));
  }

  /**
   * Get a document by ID.
   */
  getDocument(id: string): RAGDocument | undefined {
    const row = this.db.prepare("SELECT * FROM rag_documents WHERE id = ?").get(id) as RAGDocumentRow | undefined;
    return row ? this.rowToDocument(row) : undefined;
  }

  /**
   * Remove a document and all its chunks (cascaded by FK).
   */
  removeDocument(id: string): boolean {
    const result = this.db.prepare("DELETE FROM rag_documents WHERE id = ?").run(id);
    return result.changes > 0;
  }

  /**
   * Get all chunks for a document, ordered by chunk_index.
   */
  getChunks(documentId: string): RAGChunk[] {
    const rows = this.db.prepare(
      "SELECT * FROM rag_chunks WHERE document_id = ? ORDER BY chunk_index ASC",
    ).all(documentId) as RAGChunkRow[];
    return rows.map(r => this.rowToChunk(r));
  }

  // --- Private helpers ---

  private async insertChunks(documentId: string, chunks: string[]): Promise<void> {
    const stmt = this.db.prepare(`
      INSERT INTO rag_chunks (id, document_id, text, embedding, model, chunk_index, metadata)
      VALUES (?, ?, ?, ?, ?, ?, '{}')
    `);

    for (let i = 0; i < chunks.length; i++) {
      const chunkId = generateId();
      let embeddingBuf: Buffer | null = null;
      let model: string | null = null;

      if (this.embeddingProvider) {
        try {
          const vec = await this.embeddingProvider.embed(chunks[i]);
          embeddingBuf = Buffer.from(vec.buffer);
          model = "rag-embedding";
        } catch {
          // Embedding failed, store without vector
        }
      }

      stmt.run(chunkId, documentId, chunks[i], embeddingBuf, model, i);
    }
  }

  private async searchVector(query: string, limit: number): Promise<RAGSearchResult[]> {
    if (!this.embeddingProvider) return [];

    let queryVec: Float32Array;
    try {
      queryVec = await this.embeddingProvider.embed(query);
    } catch {
      return [];
    }

    const rows = this.db.prepare(`
      SELECT c.*, d.id AS doc_id, d.source, d.source_type, d.title, d.ingested_at, d.chunk_count, d.metadata AS doc_metadata, d.status
      FROM rag_chunks c
      JOIN rag_documents d ON d.id = c.document_id
      WHERE c.embedding IS NOT NULL AND d.status = 'active'
    `).all() as Array<RAGChunkRow & { doc_id: string; source: string; source_type: string; title: string | null; ingested_at: number; chunk_count: number; doc_metadata: string | null; status: string }>;

    const scored: RAGSearchResult[] = [];
    for (const row of rows) {
      if (!row.embedding) continue;
      // Use slice to get a properly aligned copy of the buffer
      const alignedBuf = row.embedding.buffer.slice(row.embedding.byteOffset, row.embedding.byteOffset + row.embedding.byteLength);
      const vec = new Float32Array(alignedBuf);
      const sim = cosineSimilarity(queryVec, vec);

      scored.push({
        chunk: this.rowToChunk(row),
        document: {
          id: row.doc_id,
          source: row.source,
          sourceType: row.source_type as RAGDocument["sourceType"],
          title: row.title ?? undefined,
          ingestedAt: row.ingested_at,
          chunkCount: row.chunk_count,
          metadata: safeJsonParse(row.doc_metadata, {}),
          status: row.status as RAGDocument["status"],
        },
        score: sim,
      });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit);
  }

  private searchFTS(query: string, limit: number): RAGSearchResult[] {
    const words = query
      .replace(/[^\w\s]/g, " ")
      .split(/\s+/)
      .filter(w => w.length > 1);
    if (words.length === 0) return [];

    const ftsQuery = words.map(w => `"${w}"`).join(" OR ");

    try {
      const rows = this.db.prepare(`
        SELECT c.*, d.id AS doc_id, d.source, d.source_type, d.title, d.ingested_at, d.chunk_count, d.metadata AS doc_metadata, d.status, f.rank
        FROM rag_chunks_fts f
        JOIN rag_chunks c ON c.rowid = f.rowid
        JOIN rag_documents d ON d.id = c.document_id
        WHERE rag_chunks_fts MATCH ? AND d.status = 'active'
        ORDER BY f.rank
        LIMIT ?
      `).all(ftsQuery, limit) as Array<RAGChunkRow & { doc_id: string; source: string; source_type: string; title: string | null; ingested_at: number; chunk_count: number; doc_metadata: string | null; status: string; rank: number }>;

      if (rows.length === 0) return [];

      const maxRank = Math.abs(rows[rows.length - 1].rank);

      return rows.map(row => ({
        chunk: this.rowToChunk(row),
        document: {
          id: row.doc_id,
          source: row.source,
          sourceType: row.source_type as RAGDocument["sourceType"],
          title: row.title ?? undefined,
          ingestedAt: row.ingested_at,
          chunkCount: row.chunk_count,
          metadata: safeJsonParse(row.doc_metadata, {}),
          status: row.status as RAGDocument["status"],
        },
        score: 1 - Math.abs(row.rank) / (maxRank + 1),
      }));
    } catch {
      return [];
    }
  }

  private rowToDocument(row: RAGDocumentRow): RAGDocument {
    return {
      id: row.id,
      source: row.source,
      sourceType: row.source_type as RAGDocument["sourceType"],
      title: row.title ?? undefined,
      ingestedAt: row.ingested_at,
      chunkCount: row.chunk_count,
      metadata: safeJsonParse(row.metadata, {}),
      status: row.status as RAGDocument["status"],
    };
  }

  private rowToChunk(row: RAGChunkRow): RAGChunk {
    return {
      id: row.id,
      documentId: row.document_id,
      text: row.text,
      chunkIndex: row.chunk_index,
      metadata: safeJsonParse(row.metadata, {}),
    };
  }
}
