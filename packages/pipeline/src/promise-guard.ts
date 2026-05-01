/**
 * Promise Guard — detects LLM responses that promise action ("I'm checking...",
 * "बघतो हं...") without actually calling any tools, and strips or flags them.
 *
 * Runs after the tool loop completes but before the response is sent.
 * Follows the same module pattern as loop-detection.ts.
 */

export interface PromiseGuardResult {
  violated: boolean;
  /** Matched promise phrases found in the content. */
  phrases: string[];
  /** Content with promise sentences removed (only set if violated). */
  strippedContent?: string;
}

// English promise phrases — present/future tense only.
// Avoids past tense ("I checked") and ambiguous phrases ("I'm looking at your code").
const EN_PROMISE_RE =
  /\b(?:I'?m (?:checking|searching|looking into|fetching|monitoring|running|scanning|analyzing|investigating|working on)|Let me (?:check|search|look into|fetch|find|run|scan|analyze|investigate|pull up)|I'?ll (?:check|search|look into|fetch|find|run|look up|pull up) (?:that|this|it|for you))/i;

// Marathi promise phrases
const MR_PROMISE_RE =
  /(?:बघतो|बघते|बघतोय|चेक करतो|चेक करते|शोधतो|शोधते|तपासतो|तपासते)/;

// Tools that are considered "passive" — they don't count as fulfilling a promise.
// Everything NOT in this set counts as an action tool.
const PASSIVE_TOOLS = new Set([
  "clarify",
  "list_skills",
  "get_skill_template",
  "skill_stats",
  "list_channels",
  "list_threads",
  "list_workflows",
  "list_documents",
]);

/**
 * Detect unfulfilled promises in LLM content.
 *
 * A promise is "unfulfilled" when the LLM uses promise phrases but no
 * substantive (action) tool was called during the tool loop.
 */
export function detectUnfulfilledPromises(
  content: string,
  toolCallSequence: Array<{ name: string; isError: boolean }>,
): PromiseGuardResult {
  // If any action tool was called, promises are considered fulfilled
  const hasActionTool = toolCallSequence.some((tc) => !PASSIVE_TOOLS.has(tc.name));
  if (hasActionTool) {
    return { violated: false, phrases: [] };
  }

  // Scan for promise phrases
  const phrases: string[] = [];

  const enMatch = content.match(EN_PROMISE_RE);
  if (enMatch) phrases.push(enMatch[0]);

  const mrMatch = content.match(MR_PROMISE_RE);
  if (mrMatch) phrases.push(mrMatch[0]);

  if (phrases.length === 0) {
    return { violated: false, phrases: [] };
  }

  // Strip sentences containing promise phrases
  const strippedContent = stripPromiseSentences(content);

  return {
    violated: true,
    phrases,
    strippedContent,
  };
}

/**
 * Remove sentences that contain promise phrases from the content.
 * Splits on sentence boundaries (.!?\n) and filters out promise sentences.
 * Treats ellipsis (...) as a sentence boundary for splitting purposes.
 */
function stripPromiseSentences(content: string): string {
  // Split on: sentence-ending punctuation followed by whitespace, ellipsis, or newlines
  const sentences = content
    .split(/(?:\.{3}|(?<=[.!?]))\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const kept = sentences.filter((sentence) => {
    return !EN_PROMISE_RE.test(sentence) && !MR_PROMISE_RE.test(sentence);
  });

  let result = kept.join(" ").trim();

  // Clean up leading/trailing punctuation artifacts
  result = result.replace(/^\s*[,;]\s*/, "").trim();

  return result;
}
