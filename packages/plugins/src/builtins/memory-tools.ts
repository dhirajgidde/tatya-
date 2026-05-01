import type { PluginDefinition, PluginContext } from "@tatya/core";
import type { MemoryStore } from "@tatya/memory";

export interface MemoryToolsOptions {
  memoryStore: MemoryStore;
}

const IMPORTANCE_MAP: Record<string, number> = {
  low: 0.3,
  medium: 0.6,
  high: 0.9,
};

export function createMemoryToolsPlugin(options: MemoryToolsOptions): PluginDefinition {
  const { memoryStore } = options;

  return {
    id: "tatya-memory-tools",
    name: "Memory Tools",

    async activate(ctx: PluginContext) {
      // remember — explicitly save knowledge
      ctx.registerTool(
        "remember",
        "Explicitly save a piece of knowledge to long-term memory with optional tags and importance level.",
        {
          type: "object",
          properties: {
            content: { type: "string", description: "The knowledge or fact to remember" },
            tags: { type: "string", description: "Comma-separated tags (e.g. 'preference,food')" },
            importance: { type: "string", description: "Importance level: low, medium, or high (default: high)", enum: ["low", "medium", "high"] },
          },
          required: ["content"],
        },
        async (args) => {
          const content = args.content as string;
          const tagsStr = (args.tags as string) ?? "";
          const importanceStr = (args.importance as string) ?? "high";

          const tags = tagsStr ? tagsStr.split(",").map((t) => t.trim()).filter(Boolean) : [];
          const importance = IMPORTANCE_MAP[importanceStr] ?? 0.9;

          const id = await memoryStore.add(content, "explicit", undefined, undefined, {
            tags,
            importance,
            pinned: importance >= 0.9,
          });

          return `Remembered (id: ${id}, tags: [${tags.join(", ")}], importance: ${importanceStr}).`;
        },
      );

      // forget — find and delete or archive a memory
      ctx.registerTool(
        "forget",
        "Find a memory by searching its content and either delete or archive it.",
        {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query to find the memory to forget" },
            mode: { type: "string", description: "How to handle the memory: delete permanently or archive (default: archive)", enum: ["delete", "archive"] },
          },
          required: ["query"],
        },
        async (args) => {
          const query = args.query as string;
          const mode = (args.mode as string) ?? "archive";

          const entries = memoryStore.findByContent(query, 5);
          if (entries.length === 0) {
            return "No matching memories found.";
          }

          const results: string[] = [];
          for (const entry of entries) {
            if (mode === "delete") {
              memoryStore.deleteEntry(entry.id);
              results.push(`Deleted: "${entry.content.slice(0, 80)}..."`);
            } else {
              memoryStore.updateEntry(entry.id, { archived: true });
              results.push(`Archived: "${entry.content.slice(0, 80)}..."`);
            }
          }

          return results.join("\n");
        },
      );

      // recall — search with filters
      ctx.registerTool(
        "recall",
        "Search long-term memory with optional tag and importance filters.",
        {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query" },
            tags: { type: "string", description: "Comma-separated tags to filter by" },
            limit: { type: "string", description: "Maximum number of results (default: 5)" },
            min_importance: { type: "string", description: "Minimum importance threshold 0.0-1.0 (default: 0)" },
          },
          required: ["query"],
        },
        async (args) => {
          const query = args.query as string;
          const tagsStr = (args.tags as string) ?? "";
          const limit = parseInt(args.limit as string, 10) || 5;
          const minImportance = parseFloat(args.min_importance as string) || 0;

          const tags = tagsStr ? tagsStr.split(",").map((t) => t.trim()).filter(Boolean) : undefined;

          const results = await memoryStore.search(query, {
            limit,
            tags,
            minImportance,
            includeArchived: false,
          });

          if (results.length === 0) {
            return "No matching memories found.";
          }

          return results.map((r, i) => {
            const tagLine = r.entry.tags.length > 0 ? ` [${r.entry.tags.join(", ")}]` : "";
            const pinned = r.entry.pinned ? " (pinned)" : "";
            return `${i + 1}. ${r.chunkText.slice(0, 200)}${tagLine}${pinned} (importance: ${r.entry.importance.toFixed(1)}, score: ${r.score.toFixed(2)})`;
          }).join("\n");
        },
      );

      // tag_memory — add/remove tags on existing memory
      ctx.registerTool(
        "tag_memory",
        "Find a memory by searching its content and add or remove tags.",
        {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query to find the memory to tag" },
            add_tags: { type: "string", description: "Comma-separated tags to add" },
            remove_tags: { type: "string", description: "Comma-separated tags to remove" },
          },
          required: ["query"],
        },
        async (args) => {
          const query = args.query as string;
          const addTags = (args.add_tags as string)?.split(",").map((t) => t.trim()).filter(Boolean) ?? [];
          const removeTags = new Set((args.remove_tags as string)?.split(",").map((t) => t.trim()).filter(Boolean) ?? []);

          const entries = memoryStore.findByContent(query, 3);
          if (entries.length === 0) {
            return "No matching memories found.";
          }

          const results: string[] = [];
          for (const entry of entries) {
            const currentTags = new Set(entry.tags);
            for (const tag of addTags) currentTags.add(tag);
            for (const tag of removeTags) currentTags.delete(tag);
            const newTags = Array.from(currentTags);

            memoryStore.updateEntry(entry.id, { tags: newTags });
            results.push(`Updated tags on "${entry.content.slice(0, 60)}...": [${newTags.join(", ")}]`);
          }

          return results.join("\n");
        },
      );

      // list_tags — list all tags with counts
      ctx.registerTool(
        "list_tags",
        "List all memory tags and their usage counts.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          const tags = memoryStore.listTags();
          if (tags.length === 0) {
            return "No tags found.";
          }
          return tags.map((t) => `${t.tag}: ${t.count}`).join("\n");
        },
      );

      ctx.logger.info("5 memory tools registered");
    },
  };
}
