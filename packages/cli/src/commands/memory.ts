import { loadConfig, createLogger } from "@tatya/core";
import { MemoryStore, createEmbeddingProvider, ingestFile } from "@tatya/memory";
import { heading, accent, muted, warn, success, error as errorColor } from "../theme.js";

const log = createLogger("cli");

export async function memoryCommand(opts: { config?: string; search?: string; ingest?: string }): Promise<void> {
  const config = loadConfig(opts.config);

  if (!config.memory.enabled) {
    console.log(errorColor("Memory is not enabled in config."));
    return;
  }

  const embeddingProvider = await createEmbeddingProvider(
    config.memory.embeddingProvider ?? "auto",
    {
      openaiApiKey: config.llm.providers.openai?.apiKey ?? process.env.OPENAI_API_KEY,
      geminiApiKey: config.llm.providers.gemini?.apiKey ?? process.env.GEMINI_API_KEY,
      localModelPath: config.memory.localModelPath,
    },
  );
  const store = new MemoryStore(config.memory.dbPath, embeddingProvider);

  try {
    if (opts.search) {
      console.log(muted(`Searching memory for: "${opts.search}"...`));
      const results = await store.search(opts.search, 5);

      if (results.length === 0) {
        console.log(warn("No results found."));
        return;
      }

      console.log("");
      console.log(heading("  Search Results"));
      console.log("");

      for (const result of results) {
        console.log(accent(`  --- Score: ${result.score.toFixed(3)} ---`));
        console.log(`  ${result.chunkText.slice(0, 500)}`);
        if (result.entry.source) {
          console.log(muted(`  Source: ${result.entry.source}`));
        }
        console.log("");
      }
    } else if (opts.ingest) {
      console.log(muted(`Ingesting: ${opts.ingest}...`));
      const id = await ingestFile(opts.ingest, store);
      console.log(success(`Ingested successfully. Entry ID: ${id}`));
    } else {
      console.log(muted("Usage:"));
      console.log(muted("  tatya memory --search <query>   Search memory store"));
      console.log(muted("  tatya memory --ingest <path>    Ingest document into memory"));
    }
  } finally {
    store.close();
  }
}
