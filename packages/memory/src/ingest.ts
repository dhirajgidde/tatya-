import { readFileSync } from "node:fs";
import { extname } from "node:path";
import type { MemoryStore } from "./store.js";

export interface IngestOptions {
  source?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Ingest a plain text string into the memory store.
 */
export async function ingestText(
  text: string,
  memoryStore: MemoryStore,
  options: IngestOptions = {},
): Promise<string> {
  return memoryStore.add(text, options.source ?? "text", undefined, options.metadata);
}

/**
 * Ingest a file from disk into the memory store.
 * Supports: .txt, .md, .json, .pdf (requires pdf-parse)
 */
export async function ingestFile(
  filePath: string,
  memoryStore: MemoryStore,
  options: IngestOptions = {},
): Promise<string> {
  const ext = extname(filePath).toLowerCase();
  let content: string;

  if (ext === ".pdf") {
    content = await parsePdf(filePath);
  } else {
    // Plain text, markdown, JSON, etc.
    content = readFileSync(filePath, "utf-8");
  }

  const source = options.source ?? filePath;
  return memoryStore.add(content, source, undefined, {
    ...options.metadata,
    fileType: ext,
    fileName: filePath,
  });
}

/**
 * Ingest content from a URL. Requires a browser service or fetch.
 */
export async function ingestUrl(
  url: string,
  memoryStore: MemoryStore,
  fetchFn?: (url: string) => Promise<string>,
  options: IngestOptions = {},
): Promise<string> {
  let content: string;

  if (fetchFn) {
    content = await fetchFn(url);
  } else {
    // Basic fetch fallback
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
    }
    content = await response.text();
  }

  // Strip HTML tags for basic cleaning
  content = content.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

  const source = options.source ?? url;
  return memoryStore.add(content, source, undefined, {
    ...options.metadata,
    sourceUrl: url,
  });
}

async function parsePdf(filePath: string): Promise<string> {
  try {
    // Dynamic import for optional pdf-parse dependency
    // @ts-expect-error pdf-parse is an optional dependency
    const mod = await import("pdf-parse");
    const pdfParse = mod.default ?? mod;
    const buffer = readFileSync(filePath);
    const data = await pdfParse(buffer);
    return (data as { text: string }).text;
  } catch {
    throw new Error(
      "PDF parsing requires the 'pdf-parse' package. Install it with: pnpm add pdf-parse",
    );
  }
}
