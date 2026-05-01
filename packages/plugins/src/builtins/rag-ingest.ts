import type { PluginDefinition, PluginContext } from "@tatya/core";
import type { RAGStore } from "@tatya/memory";

export interface RAGIngestPluginOptions {
  ragStore: RAGStore;
}

export function createRAGIngestPlugin(options: RAGIngestPluginOptions): PluginDefinition {
  const { ragStore } = options;

  return {
    id: "tatya-rag-ingest",
    name: "RAG Ingest",

    async activate(ctx: PluginContext) {
      // ingest_url
      ctx.registerTool(
        "ingest_url",
        "Ingest a web page URL into the knowledge base for RAG retrieval. The page content is chunked, embedded, and indexed.",
        {
          type: "object",
          properties: {
            url: { type: "string", description: "URL to ingest" },
            title: { type: "string", description: "Optional title for the document" },
          },
          required: ["url"],
        },
        async (args) => {
          const url = String(args.url);
          const title = args.title ? String(args.title) : undefined;

          try {
            const doc = await ragStore.ingestUrl(url, title);
            ctx.logger.info({ url, docId: doc.id }, "URL ingested");
            return JSON.stringify({
              ingested: true,
              id: doc.id,
              title: doc.title,
              source: doc.source,
              chunkCount: doc.chunkCount,
              ingestedAt: doc.ingestedAt,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            ctx.logger.error({ err, url }, "Failed to ingest URL");
            return JSON.stringify({ error: `Failed to ingest URL: ${msg}` });
          }
        },
      );

      // ingest_file
      ctx.registerTool(
        "ingest_file",
        "Ingest a local file into the knowledge base for RAG retrieval. Supports text, markdown, PDF, and other document formats.",
        {
          type: "object",
          properties: {
            path: { type: "string", description: "File path to ingest" },
            title: { type: "string", description: "Optional title for the document" },
          },
          required: ["path"],
        },
        async (args) => {
          const path = String(args.path);
          const title = args.title ? String(args.title) : undefined;

          try {
            const doc = await ragStore.ingestFile(path, title);
            ctx.logger.info({ path, docId: doc.id }, "File ingested");
            return JSON.stringify({
              ingested: true,
              id: doc.id,
              title: doc.title,
              source: doc.source,
              chunkCount: doc.chunkCount,
              ingestedAt: doc.ingestedAt,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            ctx.logger.error({ err, path }, "Failed to ingest file");
            return JSON.stringify({ error: `Failed to ingest file: ${msg}` });
          }
        },
      );

      // ingest_directory
      ctx.registerTool(
        "ingest_directory",
        "Ingest all matching files from a directory into the knowledge base. Optionally filter by glob pattern.",
        {
          type: "object",
          properties: {
            path: { type: "string", description: "Directory path to scan" },
            pattern: { type: "string", description: "Glob pattern to filter files (e.g. '*.md', '**/*.txt'). Default: all supported files" },
          },
          required: ["path"],
        },
        async (args) => {
          const path = String(args.path);
          const pattern = args.pattern ? String(args.pattern) : undefined;

          try {
            const docs = await ragStore.ingestDirectory(path, pattern);
            ctx.logger.info({ path, pattern, count: docs.length }, "Directory ingested");
            return JSON.stringify({
              ingested: true,
              path,
              pattern: pattern ?? "*",
              documentCount: docs.length,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            ctx.logger.error({ err, path, pattern }, "Failed to ingest directory");
            return JSON.stringify({ error: `Failed to ingest directory: ${msg}` });
          }
        },
      );

      // list_ingested
      ctx.registerTool(
        "list_ingested",
        "List all documents that have been ingested into the knowledge base.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          try {
            const documents = ragStore.listDocuments();
            if (documents.length === 0) {
              return JSON.stringify({ count: 0, documents: [] });
            }
            return JSON.stringify({
              count: documents.length,
              documents: documents.map((doc) => ({
                id: doc.id,
                title: doc.title,
                source: doc.source,
                chunkCount: doc.chunkCount,
                ingestedAt: doc.ingestedAt,
              })),
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            ctx.logger.error({ err }, "Failed to list ingested documents");
            return JSON.stringify({ error: `Failed to list documents: ${msg}` });
          }
        },
      );

      // remove_ingested
      ctx.registerTool(
        "remove_ingested",
        "Remove an ingested document from the knowledge base by its ID.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Document ID to remove" },
          },
          required: ["id"],
        },
        async (args) => {
          const id = String(args.id);

          try {
            const removed = ragStore.removeDocument(id);
            if (!removed) {
              return JSON.stringify({ error: `Document not found: ${id}` });
            }
            ctx.logger.info({ docId: id }, "Ingested document removed");
            return JSON.stringify({ removed: true, id });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            ctx.logger.error({ err, id }, "Failed to remove document");
            return JSON.stringify({ error: `Failed to remove document: ${msg}` });
          }
        },
      );

      // search_knowledge
      ctx.registerTool(
        "search_knowledge",
        "Search the ingested knowledge base using semantic and keyword search. Returns relevant chunks with source citations.",
        {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query" },
            limit: { type: "string", description: "Maximum number of results (default: 5)" },
          },
          required: ["query"],
        },
        async (args) => {
          const query = String(args.query);
          const limit = parseInt(String(args.limit ?? "5"), 10) || 5;

          try {
            const results = await ragStore.search(query, limit);
            if (results.length === 0) {
              return JSON.stringify({ count: 0, results: [] });
            }
            return JSON.stringify({
              count: results.length,
              results: results.map((r, i) => ({
                rank: i + 1,
                text: r.chunk.text,
                score: r.score,
                source: r.document.source,
                documentId: r.document.id,
                documentTitle: r.document.title,
              })),
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            ctx.logger.error({ err, query }, "Failed to search knowledge base");
            return JSON.stringify({ error: `Search failed: ${msg}` });
          }
        },
      );

      ctx.logger.info("RAG ingest plugin activated (6 tools)");
    },
  };
}
