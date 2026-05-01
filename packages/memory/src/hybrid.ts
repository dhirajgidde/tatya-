export interface ScoredResult<T> {
  item: T;
  score: number;
}

const DEFAULT_VECTOR_WEIGHT = 0.7;
const DEFAULT_BM25_WEIGHT = 0.3;
const DEFAULT_DECAY_HALF_LIFE_DAYS = 30;
const DEFAULT_MMR_LAMBDA = 0.7;

export function buildFTS5Query(query: string): string {
  const words = query
    .replace(/[^\w\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1);
  if (words.length === 0) return "";
  return words.map((w) => `"${w}"`).join(" OR ");
}

export function normalizeBM25Score(rank: number, maxRank: number): number {
  if (maxRank === 0) return 0;
  // FTS5 rank is negative (lower = better), normalize to 0-1
  return 1 - Math.abs(rank) / Math.abs(maxRank);
}

export function mergeHybrid<T>(
  vectorResults: ScoredResult<T>[],
  bm25Results: ScoredResult<T>[],
  getKey: (item: T) => string,
  options?: { vectorWeight?: number; bm25Weight?: number },
): ScoredResult<T>[] {
  const vectorWeight = options?.vectorWeight ?? DEFAULT_VECTOR_WEIGHT;
  const bm25Weight = options?.bm25Weight ?? DEFAULT_BM25_WEIGHT;

  const merged = new Map<string, { item: T; score: number }>();

  // Normalize vector scores to 0-1 range
  const maxVec = vectorResults.length > 0 ? Math.max(...vectorResults.map((r) => r.score)) : 1;
  for (const r of vectorResults) {
    const normScore = maxVec > 0 ? r.score / maxVec : 0;
    const key = getKey(r.item);
    merged.set(key, {
      item: r.item,
      score: normScore * vectorWeight,
    });
  }

  // Normalize BM25 scores to 0-1 range
  const maxBm25 = bm25Results.length > 0 ? Math.max(...bm25Results.map((r) => r.score)) : 1;
  for (const r of bm25Results) {
    const normScore = maxBm25 > 0 ? r.score / maxBm25 : 0;
    const key = getKey(r.item);
    const existing = merged.get(key);
    if (existing) {
      existing.score += normScore * bm25Weight;
    } else {
      merged.set(key, {
        item: r.item,
        score: normScore * bm25Weight,
      });
    }
  }

  return [...merged.values()]
    .sort((a, b) => b.score - a.score)
    .map((m) => ({ item: m.item, score: m.score }));
}

/**
 * Temporal decay: multiplies each result's score by an exponential decay
 * factor based on the entry's age. Recent items score higher.
 *
 * Formula: decayedScore = score × e^(-λ × ageInDays)
 * where λ = ln(2) / halfLifeDays
 *
 * @param getCreatedAt - returns the Unix timestamp (ms) for an item, or undefined for evergreen items (no decay)
 * @param halfLifeDays - after this many days, an item's score is halved (default 30)
 */
export function applyTemporalDecay<T>(
  results: ScoredResult<T>[],
  getCreatedAt: (item: T) => number | undefined,
  isPinnedOrOptions?: ((item: T) => boolean) | { halfLifeDays?: number; now?: number },
  options?: { halfLifeDays?: number; now?: number },
): ScoredResult<T>[] {
  let isPinned: ((item: T) => boolean) | undefined;
  let opts: { halfLifeDays?: number; now?: number } | undefined;

  if (typeof isPinnedOrOptions === "function") {
    isPinned = isPinnedOrOptions;
    opts = options;
  } else {
    opts = isPinnedOrOptions;
  }

  const halfLife = opts?.halfLifeDays ?? DEFAULT_DECAY_HALF_LIFE_DAYS;
  const now = opts?.now ?? Date.now();
  const lambda = Math.LN2 / halfLife;

  return results.map((r) => {
    // Pinned items bypass temporal decay
    if (isPinned?.(r.item)) {
      return r;
    }
    const createdAt = getCreatedAt(r.item);
    if (createdAt === undefined) {
      // Evergreen item — no decay applied
      return r;
    }
    const ageInDays = Math.max(0, (now - createdAt) / (1000 * 60 * 60 * 24));
    const decayFactor = Math.exp(-lambda * ageInDays);
    return { item: r.item, score: r.score * decayFactor };
  });
}

/**
 * MMR (Maximal Marginal Relevance) re-ranking: iteratively selects results
 * that balance relevance with diversity, suppressing near-duplicate content.
 *
 * Formula: MMR = λ × relevance − (1−λ) × max_similarity_to_selected
 * Uses Jaccard token similarity to measure inter-result overlap.
 *
 * @param getText - extracts the text content from an item for similarity comparison
 * @param lambda - relevance vs diversity trade-off (0-1, default 0.7 = favor relevance)
 */
export function applyMMR<T>(
  results: ScoredResult<T>[],
  getText: (item: T) => string,
  options?: { lambda?: number },
): ScoredResult<T>[] {
  if (results.length <= 1) return results;

  const lambda = options?.lambda ?? DEFAULT_MMR_LAMBDA;

  // Pre-tokenize all results
  const tokenSets = results.map((r) => tokenize(getText(r.item)));

  // Normalize scores to 0-1 for fair comparison with similarity
  const maxScore = Math.max(...results.map((r) => r.score));
  const normScores = results.map((r) => (maxScore > 0 ? r.score / maxScore : 0));

  const selected: number[] = [];
  const remaining = new Set(results.map((_, i) => i));

  // Always pick the highest-scoring result first
  const firstIdx = normScores.indexOf(Math.max(...normScores));
  selected.push(firstIdx);
  remaining.delete(firstIdx);

  while (selected.length < results.length) {
    let bestIdx = -1;
    let bestMMR = -Infinity;

    for (const idx of remaining) {
      const relevance = normScores[idx];

      // Max similarity to any already-selected result
      let maxSim = 0;
      for (const selIdx of selected) {
        const sim = jaccardSimilarity(tokenSets[idx], tokenSets[selIdx]);
        if (sim > maxSim) maxSim = sim;
      }

      const mmrScore = lambda * relevance - (1 - lambda) * maxSim;
      if (mmrScore > bestMMR) {
        bestMMR = mmrScore;
        bestIdx = idx;
      }
    }

    if (bestIdx === -1) break;
    selected.push(bestIdx);
    remaining.delete(bestIdx);
  }

  // Return in MMR order with original scores preserved
  return selected.map((idx) => results[idx]);
}

function tokenize(text: string): Set<string> {
  return new Set(
    text.toLowerCase().replace(/[^\w\s]/g, " ").split(/\s+/).filter((w) => w.length > 1)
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
