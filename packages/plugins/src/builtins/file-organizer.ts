import type { PluginDefinition, PluginContext } from "@tatya/core";
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync, renameSync, copyFileSync } from "node:fs";
import { dirname, basename, extname, join, resolve } from "node:path";

export interface FileOrganizerOptions {
  ragStore?: {
    ingestFile(path: string, title?: string): Promise<{ id: string; title?: string; source: string; chunkCount: number; ingestedAt: number }>;
    ingestDirectory(dirPath: string, pattern?: string): Promise<Array<{ id: string; source: string; chunkCount: number }>>;
    search(query: string, limit?: number): Promise<Array<{ chunk: { text: string }; document: { id: string; source: string; title?: string }; score: number }>>;
    listDocuments(): Array<{ id: string; title?: string; source: string; chunkCount: number; ingestedAt: number }>;
    removeDocument(id: string): boolean;
  };
  memoryStore?: {
    add(content: string, source?: string, sessionKey?: string, metadata?: Record<string, unknown>, options?: { tags?: string[]; importance?: number; pinned?: boolean }): Promise<string>;
    search(query: string, options?: { limit?: number; tags?: string[] }): Promise<Array<{ entry: { content: string; tags: string[] }; chunkText: string; score: number }>>;
  };
}

interface FileIndex {
  files: FileRecord[];
  lastFullScan?: string;
}

interface FileRecord {
  path: string;
  name: string;
  ext: string;
  size: number;
  modifiedAt: string;
  tags: string[];
  category: string;
  ragDocId?: string;
  indexedAt: string;
}

const DATA_PATH = "./data/file-index.json";

const CATEGORY_MAP: Record<string, string[]> = {
  document: [".pdf", ".doc", ".docx", ".odt", ".rtf", ".txt", ".md", ".tex", ".epub"],
  spreadsheet: [".xls", ".xlsx", ".csv", ".ods", ".tsv"],
  presentation: [".ppt", ".pptx", ".odp", ".key"],
  image: [".jpg", ".jpeg", ".png", ".gif", ".bmp", ".svg", ".webp", ".ico", ".tiff"],
  video: [".mp4", ".mkv", ".avi", ".mov", ".wmv", ".flv", ".webm"],
  audio: [".mp3", ".wav", ".flac", ".aac", ".ogg", ".wma", ".m4a"],
  archive: [".zip", ".tar", ".gz", ".rar", ".7z", ".bz2", ".xz"],
  code: [".js", ".ts", ".py", ".java", ".c", ".cpp", ".go", ".rs", ".rb", ".php", ".sh", ".html", ".css", ".json", ".yaml", ".yml", ".xml", ".toml", ".sql"],
  config: [".env", ".ini", ".cfg", ".conf", ".properties"],
  data: [".db", ".sqlite", ".sqlite3", ".json", ".jsonl", ".ndjson", ".parquet"],
};

const INDEXABLE_EXTS = new Set([
  ".txt", ".md", ".pdf", ".doc", ".docx", ".csv", ".json", ".yaml", ".yml",
  ".html", ".xml", ".rtf", ".tex", ".py", ".js", ".ts", ".go", ".rs",
  ".java", ".c", ".cpp", ".rb", ".sh", ".toml", ".ini", ".cfg",
]);

function loadIndex(): FileIndex {
  if (!existsSync(DATA_PATH)) return { files: [] };
  try {
    return JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return { files: [] };
  }
}

function saveIndex(data: FileIndex): void {
  mkdirSync(dirname(DATA_PATH), { recursive: true });
  writeFileSync(DATA_PATH, JSON.stringify(data, null, 2));
}

function categorizeFile(ext: string): string {
  const lower = ext.toLowerCase();
  for (const [category, exts] of Object.entries(CATEGORY_MAP)) {
    if (exts.includes(lower)) return category;
  }
  return "other";
}

function autoTag(filePath: string, ext: string): string[] {
  const tags: string[] = [];
  const name = basename(filePath, ext).toLowerCase();
  const dir = dirname(filePath).toLowerCase();

  // Tag by directory hints
  if (dir.includes("download")) tags.push("downloaded");
  if (dir.includes("desktop")) tags.push("desktop");
  if (dir.includes("document")) tags.push("documents");
  if (dir.includes("project")) tags.push("project");
  if (dir.includes("backup")) tags.push("backup");
  if (dir.includes("work")) tags.push("work");
  if (dir.includes("personal")) tags.push("personal");
  if (dir.includes("photo") || dir.includes("picture") || dir.includes("image")) tags.push("photos");

  // Tag by name hints
  if (name.includes("invoice") || name.includes("bill")) tags.push("finance");
  if (name.includes("resume") || name.includes("cv")) tags.push("career");
  if (name.includes("report")) tags.push("report");
  if (name.includes("contract") || name.includes("agreement")) tags.push("legal");
  if (name.includes("tax")) tags.push("tax");
  if (name.includes("receipt")) tags.push("finance");
  if (name.includes("screenshot")) tags.push("screenshot");
  if (name.includes("note")) tags.push("notes");
  if (name.includes("todo") || name.includes("task")) tags.push("tasks");
  if (name.includes("readme")) tags.push("documentation");

  return [...new Set(tags)];
}

function walkDir(
  dirPath: string,
  opts: { maxDepth?: number; pattern?: string; maxFiles?: number },
  depth = 0,
): string[] {
  const maxDepth = opts.maxDepth ?? 5;
  const maxFiles = opts.maxFiles ?? 10000;
  const results: string[] = [];

  if (depth > maxDepth) return results;

  let entries;
  try {
    entries = readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return results;
  }

  for (const entry of entries) {
    if (results.length >= maxFiles) break;

    // Skip hidden dirs and common noise
    if (entry.name.startsWith(".")) continue;
    if (["node_modules", "__pycache__", ".git", "dist", "build", "target", "vendor"].includes(entry.name)) continue;

    const fullPath = join(dirPath, entry.name);

    if (entry.isDirectory()) {
      results.push(...walkDir(fullPath, opts, depth + 1));
    } else if (entry.isFile()) {
      if (opts.pattern) {
        const ext = extname(entry.name).toLowerCase();
        if (opts.pattern.startsWith("*.")) {
          if (ext !== opts.pattern.slice(1).toLowerCase()) continue;
        } else if (!entry.name.toLowerCase().includes(opts.pattern.toLowerCase())) {
          continue;
        }
      }
      results.push(fullPath);
    }
  }

  return results;
}

function computeSimpleHash(content: string): string {
  let hash = 0;
  const sample = content.slice(0, 8192);
  for (let i = 0; i < sample.length; i++) {
    const char = sample.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
}

export function createFileOrganizerPlugin(options?: FileOrganizerOptions): PluginDefinition {
  return {
    id: "tatya-file-organizer",
    name: "Local File Search & Organization",

    async activate(ctx: PluginContext) {

      // Tool 1: index_directory - Scan and index a directory
      ctx.registerTool(
        "index_directory",
        "Scan a directory and index all files for search and organization. Optionally ingest text files into RAG for semantic search.",
        {
          type: "object",
          properties: {
            path: { type: "string", description: "Directory path to scan" },
            pattern: { type: "string", description: "Filter pattern (e.g. '*.pdf', '*.md')" },
            max_depth: { type: "number", description: "Maximum directory depth (default: 5)" },
            ingest_to_rag: { type: "string", description: "Also ingest text-based files into RAG for semantic search (true/false, default: false)" },
          },
          required: ["path"],
        },
        async (args) => {
          const dirPath = resolve(String(args.path));
          if (!existsSync(dirPath)) return JSON.stringify({ error: `Directory not found: ${dirPath}` });

          const stat = statSync(dirPath);
          if (!stat.isDirectory()) return JSON.stringify({ error: `Not a directory: ${dirPath}` });

          const maxDepth = args.max_depth ? Number(args.max_depth) : 5;
          const pattern = args.pattern ? String(args.pattern) : undefined;
          const ingestToRag = String(args.ingest_to_rag) === "true" && !!options?.ragStore;

          const files = walkDir(dirPath, { maxDepth, pattern, maxFiles: 10000 });
          const index = loadIndex();
          const existingPaths = new Set(index.files.map((f) => f.path));
          let newCount = 0;
          let ragCount = 0;

          for (const filePath of files) {
            if (existingPaths.has(filePath)) continue;

            let fileStat;
            try {
              fileStat = statSync(filePath);
            } catch {
              continue;
            }

            const ext = extname(filePath).toLowerCase();
            const record: FileRecord = {
              path: filePath,
              name: basename(filePath),
              ext,
              size: fileStat.size,
              modifiedAt: fileStat.mtime.toISOString(),
              tags: autoTag(filePath, ext),
              category: categorizeFile(ext),
              indexedAt: new Date().toISOString(),
            };

            // Ingest into RAG if requested and file type is supported
            if (ingestToRag && INDEXABLE_EXTS.has(ext) && fileStat.size < 10 * 1024 * 1024) {
              try {
                const doc = await options!.ragStore!.ingestFile(filePath);
                record.ragDocId = doc.id;
                ragCount++;
              } catch (err) {
                ctx.logger.warn({ err, path: filePath }, "Failed to ingest file into RAG");
              }
            }

            index.files.push(record);
            newCount++;
          }

          index.lastFullScan = new Date().toISOString();
          saveIndex(index);

          return JSON.stringify({
            scanned: dirPath,
            totalFilesFound: files.length,
            newlyIndexed: newCount,
            alreadyIndexed: files.length - newCount,
            ingestedToRAG: ragCount,
            totalInIndex: index.files.length,
          });
        },
      );

      // Tool 2: search_files - Search indexed files by name, tags, category, content
      ctx.registerTool(
        "search_files",
        "Search locally indexed files by query (matches name, path, tags). Optionally also searches RAG for content-based semantic matches.",
        {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query (matches file name, path, and tags)" },
            category: { type: "string", description: "Filter by category: document, spreadsheet, image, video, audio, archive, code, config, data, other" },
            tags: { type: "string", description: "Comma-separated tags to filter by" },
            ext: { type: "string", description: "Filter by extension (e.g. '.pdf')" },
            semantic: { type: "string", description: "Also search file contents via RAG semantic search (true/false, default: false)" },
            limit: { type: "number", description: "Max results (default: 20)" },
          },
          required: ["query"],
        },
        async (args) => {
          const query = String(args.query).toLowerCase();
          const limit = args.limit ? Number(args.limit) : 20;
          const index = loadIndex();
          const filterTags = args.tags ? String(args.tags).split(",").map((t) => t.trim().toLowerCase()) : undefined;
          const filterCat = args.category ? String(args.category).toLowerCase() : undefined;
          const filterExt = args.ext ? String(args.ext).toLowerCase() : undefined;

          // Score and rank files
          const scored: Array<{ record: FileRecord; score: number; matchType: string }> = [];

          for (const record of index.files) {
            let score = 0;
            const matchTypes: string[] = [];

            // Name match
            if (record.name.toLowerCase().includes(query)) {
              score += record.name.toLowerCase() === query ? 10 : 5;
              matchTypes.push("name");
            }

            // Path match
            if (record.path.toLowerCase().includes(query)) {
              score += 2;
              matchTypes.push("path");
            }

            // Tag match
            if (record.tags.some((t) => t.toLowerCase().includes(query))) {
              score += 3;
              matchTypes.push("tags");
            }

            if (score === 0) continue;

            // Apply filters
            if (filterCat && record.category !== filterCat) continue;
            if (filterExt && record.ext.toLowerCase() !== filterExt) continue;
            if (filterTags && !filterTags.every((ft) => record.tags.some((t) => t.toLowerCase() === ft))) continue;

            // Boost recent files
            const ageMs = Date.now() - new Date(record.modifiedAt).getTime();
            const ageDays = ageMs / (1000 * 60 * 60 * 24);
            if (ageDays < 7) score += 2;
            else if (ageDays < 30) score += 1;

            scored.push({ record, score, matchType: matchTypes.join(", ") });
          }

          scored.sort((a, b) => b.score - a.score);
          const fileResults = scored.slice(0, limit);

          // Semantic search via RAG
          let ragResults: Array<{ text: string; source: string; title?: string; score: number }> = [];
          if (String(args.semantic) === "true" && options?.ragStore) {
            try {
              const results = await options.ragStore.search(String(args.query), limit);
              ragResults = results.map((r) => ({
                text: r.chunk.text.slice(0, 200),
                source: r.document.source,
                title: r.document.title,
                score: r.score,
              }));
            } catch {
              // RAG search failed, continue with file-only results
            }
          }

          return JSON.stringify({
            query: args.query,
            fileResults: fileResults.map((f) => ({
              name: f.record.name,
              path: f.record.path,
              category: f.record.category,
              tags: f.record.tags,
              size: f.record.size,
              modified: f.record.modifiedAt,
              matchType: f.matchType,
              score: f.score,
            })),
            fileCount: fileResults.length,
            ragResults: ragResults.length > 0 ? ragResults : undefined,
            ragCount: ragResults.length,
          });
        },
      );

      // Tool 3: tag_files - Add/remove tags on indexed files
      ctx.registerTool(
        "tag_files",
        "Add or remove tags on indexed files matching a query or path.",
        {
          type: "object",
          properties: {
            path: { type: "string", description: "Exact file path to tag" },
            query: { type: "string", description: "Search query to find files to tag (tags all matches)" },
            add_tags: { type: "string", description: "Comma-separated tags to add" },
            remove_tags: { type: "string", description: "Comma-separated tags to remove" },
          },
          required: ["add_tags"],
        },
        async (args) => {
          const index = loadIndex();
          const addTags = args.add_tags ? String(args.add_tags).split(",").map((t) => t.trim()).filter(Boolean) : [];
          const removeTags = new Set(args.remove_tags ? String(args.remove_tags).split(",").map((t) => t.trim().toLowerCase()) : []);

          let targets: FileRecord[];
          if (args.path) {
            const p = resolve(String(args.path));
            targets = index.files.filter((f) => f.path === p);
          } else if (args.query) {
            const q = String(args.query).toLowerCase();
            targets = index.files.filter((f) => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q));
          } else {
            return JSON.stringify({ error: "Provide either path or query to find files to tag" });
          }

          if (targets.length === 0) return JSON.stringify({ error: "No matching files found in index" });

          for (const file of targets) {
            const tagSet = new Set(file.tags);
            for (const t of addTags) tagSet.add(t);
            for (const t of removeTags) tagSet.delete(t);
            file.tags = Array.from(tagSet);
          }

          saveIndex(index);
          return JSON.stringify({ tagged: targets.length, files: targets.map((f) => ({ name: f.name, tags: f.tags })) });
        },
      );

      // Tool 4: categorize_files - Show file distribution by category
      ctx.registerTool(
        "categorize_files",
        "Show a breakdown of indexed files by category, extension, and tags. Useful for understanding what's on your system.",
        {
          type: "object",
          properties: {
            path: { type: "string", description: "Filter to files under this directory" },
          },
        },
        async (args) => {
          const index = loadIndex();
          let files = index.files;

          if (args.path) {
            const p = resolve(String(args.path));
            files = files.filter((f) => f.path.startsWith(p));
          }

          const byCategory: Record<string, number> = {};
          const byExt: Record<string, number> = {};
          const byTag: Record<string, number> = {};
          let totalSize = 0;

          for (const f of files) {
            byCategory[f.category] = (byCategory[f.category] ?? 0) + 1;
            byExt[f.ext] = (byExt[f.ext] ?? 0) + 1;
            for (const t of f.tags) {
              byTag[t] = (byTag[t] ?? 0) + 1;
            }
            totalSize += f.size;
          }

          // Sort extensions by count
          const topExts = Object.entries(byExt).sort((a, b) => b[1] - a[1]).slice(0, 20);
          const topTags = Object.entries(byTag).sort((a, b) => b[1] - a[1]).slice(0, 20);

          return JSON.stringify({
            totalFiles: files.length,
            totalSize: `${(totalSize / (1024 * 1024)).toFixed(1)} MB`,
            byCategory,
            topExtensions: Object.fromEntries(topExts),
            topTags: Object.fromEntries(topTags),
            lastScan: index.lastFullScan,
          });
        },
      );

      // Tool 5: find_duplicates - Detect potential duplicate files
      ctx.registerTool(
        "find_duplicates",
        "Find potential duplicate files in the index based on name similarity and file size. Groups files that may be duplicates.",
        {
          type: "object",
          properties: {
            path: { type: "string", description: "Limit search to files under this directory" },
            method: { type: "string", description: "Detection method: 'name' (similar names), 'size' (same size+ext), 'content' (hash first 8KB). Default: 'size'", enum: ["name", "size", "content"] },
          },
        },
        async (args) => {
          const index = loadIndex();
          let files = index.files;
          const method = args.method ? String(args.method) : "size";

          if (args.path) {
            const p = resolve(String(args.path));
            files = files.filter((f) => f.path.startsWith(p));
          }

          const groups: Map<string, FileRecord[]> = new Map();

          if (method === "name") {
            // Group by base name (without extension)
            for (const f of files) {
              const baseName = basename(f.name, f.ext).toLowerCase().replace(/[\s_\-\(\)\[\]]+/g, "");
              const key = `${baseName}${f.ext.toLowerCase()}`;
              const group = groups.get(key) ?? [];
              group.push(f);
              groups.set(key, group);
            }
          } else if (method === "size") {
            // Group by size + extension
            for (const f of files) {
              if (f.size < 100) continue; // Skip tiny files
              const key = `${f.size}-${f.ext.toLowerCase()}`;
              const group = groups.get(key) ?? [];
              group.push(f);
              groups.set(key, group);
            }
          } else if (method === "content") {
            // Group by content hash of first 8KB
            for (const f of files) {
              if (f.size < 100) continue;
              try {
                const content = readFileSync(f.path, { encoding: "utf-8", flag: "r" }).slice(0, 8192);
                const hash = computeSimpleHash(content);
                const key = `${hash}-${f.size}`;
                const group = groups.get(key) ?? [];
                group.push(f);
                groups.set(key, group);
              } catch {
                // Can't read file, skip
              }
            }
          }

          // Only keep groups with 2+ files
          const duplicates: Array<{ groupKey: string; count: number; files: Array<{ name: string; path: string; size: number; modified: string }> }> = [];
          for (const [key, group] of groups) {
            if (group.length < 2) continue;
            duplicates.push({
              groupKey: key,
              count: group.length,
              files: group.map((f) => ({ name: f.name, path: f.path, size: f.size, modified: f.modifiedAt })),
            });
          }

          duplicates.sort((a, b) => b.count - a.count);

          return JSON.stringify({
            method,
            duplicateGroups: duplicates.length,
            totalDuplicateFiles: duplicates.reduce((sum, g) => sum + g.count, 0),
            groups: duplicates.slice(0, 50),
          });
        },
      );

      // Tool 6: organize_files - Move/copy files based on rules
      ctx.registerTool(
        "organize_files",
        "Move or copy files matching criteria into organized directories. Supports organizing by category, extension, or tags.",
        {
          type: "object",
          properties: {
            source: { type: "string", description: "Source directory to organize" },
            target: { type: "string", description: "Target base directory" },
            organize_by: { type: "string", description: "How to organize: 'category' (document/image/video/...), 'extension' (.pdf/.jpg/...), 'tags'", enum: ["category", "extension", "tags"] },
            mode: { type: "string", description: "File operation: 'move' or 'copy' (default: copy)", enum: ["move", "copy"] },
            dry_run: { type: "string", description: "Preview changes without executing (true/false, default: true)" },
          },
          required: ["source", "target", "organize_by"],
        },
        async (args) => {
          const source = resolve(String(args.source));
          const target = resolve(String(args.target));
          const organizeBy = String(args.organize_by);
          const mode = String(args.mode ?? "copy");
          const dryRun = String(args.dry_run ?? "true") !== "false";

          if (!existsSync(source)) return JSON.stringify({ error: `Source not found: ${source}` });

          const index = loadIndex();
          const sourceFiles = index.files.filter((f) => f.path.startsWith(source));

          if (sourceFiles.length === 0) {
            return JSON.stringify({ error: `No indexed files in ${source}. Run index_directory first.` });
          }

          const plan: Array<{ from: string; to: string; reason: string }> = [];

          for (const f of sourceFiles) {
            let subDir: string;
            if (organizeBy === "category") {
              subDir = f.category;
            } else if (organizeBy === "extension") {
              subDir = f.ext.replace(".", "") || "no-extension";
            } else if (organizeBy === "tags") {
              subDir = f.tags[0] || "untagged";
            } else {
              continue;
            }

            const destDir = join(target, subDir);
            const destPath = join(destDir, f.name);

            // Skip if already in right place
            if (f.path === destPath) continue;

            plan.push({
              from: f.path,
              to: destPath,
              reason: `${organizeBy}: ${subDir}`,
            });
          }

          if (dryRun) {
            return JSON.stringify({
              dryRun: true,
              mode,
              totalFiles: sourceFiles.length,
              filesToMove: plan.length,
              skipped: sourceFiles.length - plan.length,
              plan: plan.slice(0, 50),
              note: plan.length > 50 ? `... and ${plan.length - 50} more` : undefined,
            });
          }

          // Execute the plan
          let moved = 0;
          let failed = 0;
          const errors: string[] = [];

          for (const p of plan) {
            try {
              mkdirSync(dirname(p.to), { recursive: true });
              if (mode === "move") {
                renameSync(p.from, p.to);
              } else {
                copyFileSync(p.from, p.to);
              }
              // Update index
              const record = index.files.find((f) => f.path === p.from);
              if (record) {
                if (mode === "move") {
                  record.path = p.to;
                  record.name = basename(p.to);
                } else {
                  // Add copy as new record
                  index.files.push({ ...record, path: p.to, name: basename(p.to), indexedAt: new Date().toISOString() });
                }
              }
              moved++;
            } catch (err) {
              failed++;
              errors.push(`${p.from}: ${(err as Error).message}`);
            }
          }

          saveIndex(index);

          return JSON.stringify({
            dryRun: false,
            mode,
            succeeded: moved,
            failed,
            errors: errors.length > 0 ? errors.slice(0, 10) : undefined,
          });
        },
      );

      // Tool 7: file_stats - Get detailed stats about a specific file
      ctx.registerTool(
        "file_stats",
        "Get detailed information about a specific file including size, dates, category, tags, and whether it's indexed in RAG.",
        {
          type: "object",
          properties: {
            path: { type: "string", description: "File path" },
          },
          required: ["path"],
        },
        async (args) => {
          const filePath = resolve(String(args.path));
          if (!existsSync(filePath)) return JSON.stringify({ error: `File not found: ${filePath}` });

          const stat = statSync(filePath);
          const ext = extname(filePath).toLowerCase();
          const index = loadIndex();
          const record = index.files.find((f) => f.path === filePath);

          const sizeStr = stat.size < 1024 ? `${stat.size} B`
            : stat.size < 1024 * 1024 ? `${(stat.size / 1024).toFixed(1)} KB`
            : `${(stat.size / (1024 * 1024)).toFixed(1)} MB`;

          return JSON.stringify({
            name: basename(filePath),
            path: filePath,
            size: sizeStr,
            sizeBytes: stat.size,
            extension: ext,
            category: categorizeFile(ext),
            created: stat.birthtime.toISOString(),
            modified: stat.mtime.toISOString(),
            accessed: stat.atime.toISOString(),
            indexed: !!record,
            tags: record?.tags ?? autoTag(filePath, ext),
            inRAG: !!record?.ragDocId,
            ragDocId: record?.ragDocId,
          });
        },
      );

      // Tool 8: recent_files - Find recently modified files
      ctx.registerTool(
        "recent_files",
        "Find recently modified files in a directory, sorted by modification date.",
        {
          type: "object",
          properties: {
            path: { type: "string", description: "Directory to search (default: home directory)" },
            days: { type: "number", description: "Files modified within this many days (default: 7)" },
            category: { type: "string", description: "Filter by category" },
            limit: { type: "number", description: "Max results (default: 30)" },
          },
        },
        async (args) => {
          const dirPath = args.path ? resolve(String(args.path)) : process.env.HOME ?? "/home";
          const days = args.days ? Number(args.days) : 7;
          const limit = args.limit ? Number(args.limit) : 30;
          const filterCat = args.category ? String(args.category).toLowerCase() : undefined;
          const cutoff = Date.now() - (days * 24 * 60 * 60 * 1000);

          // Check index first
          const index = loadIndex();
          let results = index.files
            .filter((f) => f.path.startsWith(dirPath))
            .filter((f) => new Date(f.modifiedAt).getTime() > cutoff)
            .filter((f) => !filterCat || f.category === filterCat)
            .sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime())
            .slice(0, limit);

          // If no indexed results, do a live scan
          if (results.length === 0) {
            const files = walkDir(dirPath, { maxDepth: 3, maxFiles: 5000 });
            const liveResults: Array<FileRecord & { live: boolean }> = [];

            for (const fp of files) {
              try {
                const st = statSync(fp);
                if (st.mtime.getTime() < cutoff) continue;
                const ext = extname(fp).toLowerCase();
                const cat = categorizeFile(ext);
                if (filterCat && cat !== filterCat) continue;
                liveResults.push({
                  path: fp,
                  name: basename(fp),
                  ext,
                  size: st.size,
                  modifiedAt: st.mtime.toISOString(),
                  tags: autoTag(fp, ext),
                  category: cat,
                  indexedAt: "",
                  live: true,
                });
              } catch { /* skip */ }
            }

            liveResults.sort((a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime());
            return JSON.stringify({
              source: "live-scan",
              directory: dirPath,
              withinDays: days,
              count: Math.min(liveResults.length, limit),
              files: liveResults.slice(0, limit).map((f) => ({
                name: f.name,
                path: f.path,
                category: f.category,
                size: f.size,
                modified: f.modifiedAt,
                tags: f.tags,
              })),
            });
          }

          return JSON.stringify({
            source: "index",
            directory: dirPath,
            withinDays: days,
            count: results.length,
            files: results.map((f) => ({
              name: f.name,
              path: f.path,
              category: f.category,
              size: f.size,
              modified: f.modifiedAt,
              tags: f.tags,
            })),
          });
        },
      );

      // Tool 9: remove_from_index - Remove files from the index
      ctx.registerTool(
        "remove_from_index",
        "Remove files from the index by path or query. Does NOT delete the actual files.",
        {
          type: "object",
          properties: {
            path: { type: "string", description: "Exact file path or directory prefix to remove" },
            query: { type: "string", description: "Query to find files to remove from index" },
            missing_only: { type: "string", description: "Only remove entries for files that no longer exist on disk (true/false, default: false)" },
          },
        },
        async (args) => {
          const index = loadIndex();
          const before = index.files.length;

          if (String(args.missing_only) === "true") {
            index.files = index.files.filter((f) => existsSync(f.path));
          } else if (args.path) {
            const p = resolve(String(args.path));
            index.files = index.files.filter((f) => !f.path.startsWith(p));
          } else if (args.query) {
            const q = String(args.query).toLowerCase();
            index.files = index.files.filter((f) => !f.name.toLowerCase().includes(q) && !f.path.toLowerCase().includes(q));
          } else {
            return JSON.stringify({ error: "Provide path, query, or set missing_only to true" });
          }

          const removed = before - index.files.length;
          saveIndex(index);
          return JSON.stringify({ removed, remaining: index.files.length });
        },
      );

      ctx.logger.info("File Organizer plugin activated (9 tools)");
    },
  };
}
