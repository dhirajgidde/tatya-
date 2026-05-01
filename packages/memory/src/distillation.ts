import type { LLMProvider } from "@tatya/core";
import type { MemoryStore, MemoryEntry } from "./store.js";

export interface DistillationConfig {
  olderThanDays: number;
  minClusterSize: number;
  maxBatchSize: number;
  model?: string;
}

export interface DistillationResult {
  deduplicated: number;
  clustered: number;
  consolidated: number;
  archived: number;
}

/**
 * Distill old memories: dedup near-duplicates, cluster related entries,
 * LLM-summarize clusters, and archive originals.
 */
export async function distillMemories(
  memoryStore: MemoryStore,
  llmProvider: LLMProvider,
  config: DistillationConfig,
): Promise<DistillationResult> {
  const result: DistillationResult = { deduplicated: 0, clustered: 0, consolidated: 0, archived: 0 };

  // 1. Fetch old non-pinned, non-archived entries
  const entries = memoryStore.getEntriesByAge(config.olderThanDays, config.maxBatchSize);
  if (entries.length < 2) return result;

  // 2. Dedup pass: Jaccard similarity > 0.8 → archive lower-importance duplicate
  const archived = new Set<string>();
  for (let i = 0; i < entries.length; i++) {
    if (archived.has(entries[i].id)) continue;
    for (let j = i + 1; j < entries.length; j++) {
      if (archived.has(entries[j].id)) continue;
      const sim = jaccardSimilarity(tokenize(entries[i].content), tokenize(entries[j].content));
      if (sim > 0.8) {
        // Archive the one with lower importance
        const toArchive = entries[i].importance >= entries[j].importance ? entries[j] : entries[i];
        memoryStore.updateEntry(toArchive.id, { archived: true });
        archived.add(toArchive.id);
        result.deduplicated++;
      }
    }
  }

  // 3. Cluster pass: group by session key + tag overlap
  const remaining = entries.filter((e) => !archived.has(e.id));
  const clusters = clusterEntries(remaining, config.minClusterSize);
  result.clustered = clusters.length;

  // 4. Summarize pass: LLM summarizes each cluster
  const model = config.model ?? llmProvider.models[0]?.id;
  if (!model) return result;

  for (const cluster of clusters) {
    try {
      const combinedContent = cluster.map((e) => e.content).join("\n\n---\n\n");
      const response = await llmProvider.chat({
        model,
        messages: [{ role: "user", content: combinedContent }],
        systemPrompt:
          "You are a memory consolidation assistant. Summarize the following related memory entries into a single concise entry that preserves all important facts, preferences, and decisions. Output only the consolidated summary, no preamble.",
        maxTokens: 500,
      });

      // Compute consolidated entry properties
      const maxImportance = Math.max(...cluster.map((e) => e.importance));
      const allTags = [...new Set(cluster.flatMap((e) => e.tags))];
      const originalIds = cluster.map((e) => e.id);

      // Create consolidated entry
      await memoryStore.add(
        response.content,
        "distillation",
        cluster[0].sessionKey,
        { distilledFrom: originalIds },
        { tags: allTags, importance: maxImportance },
      );
      result.consolidated++;

      // Archive originals
      for (const entry of cluster) {
        memoryStore.updateEntry(entry.id, { archived: true });
        archived.add(entry.id);
        result.archived++;
      }
    } catch {
      // If LLM fails for a cluster, skip it
    }
  }

  return result;
}

function clusterEntries(entries: MemoryEntry[], minClusterSize: number): MemoryEntry[][] {
  // Group by session key first
  const bySession = new Map<string, MemoryEntry[]>();
  for (const entry of entries) {
    const key = entry.sessionKey ?? "__none__";
    const list = bySession.get(key) ?? [];
    list.push(entry);
    bySession.set(key, list);
  }

  const clusters: MemoryEntry[][] = [];

  for (const group of bySession.values()) {
    if (group.length < minClusterSize) continue;

    // Sub-cluster by tag overlap within session group
    const used = new Set<number>();
    for (let i = 0; i < group.length; i++) {
      if (used.has(i)) continue;
      const cluster = [group[i]];
      used.add(i);

      for (let j = i + 1; j < group.length; j++) {
        if (used.has(j)) continue;
        // Check tag overlap or content similarity
        const tagOverlap = group[i].tags.some((t) => group[j].tags.includes(t));
        const contentSim = jaccardSimilarity(tokenize(group[i].content), tokenize(group[j].content));
        if (tagOverlap || contentSim > 0.3) {
          cluster.push(group[j]);
          used.add(j);
        }
      }

      if (cluster.length >= minClusterSize) {
        clusters.push(cluster);
      }
    }
  }

  return clusters;
}

function tokenize(text: string): Set<string> {
  return new Set(
    text.toLowerCase().replace(/[^\w\s]/g, " ").split(/\s+/).filter((w) => w.length > 1),
  );
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}
