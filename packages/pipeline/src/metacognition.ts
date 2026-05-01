/**
 * Metacognition + Social Intelligence — heuristic confidence, error
 * detection, reflection, and communication style adaptation.
 *
 * Phase 5: Zero extra LLM calls. All estimation is keyword/threshold-based.
 * Token overhead: ~30-50 tokens per dispatch when active.
 */

// --- A. Confidence Estimation ---

export interface ConfidenceSignals {
  memoryRecallCount: number;
  knowledgeHitCount: number;
  hasMatchingProcedure: boolean;
  procedureReliability?: number;
  perception: { intent: string; sentiment: string; urgency: number; referenceType: string };
  recentErrorRate: number;
}

/**
 * Estimate confidence for the current request using heuristic signals.
 * Returns 0.0–1.0. ~0ms, no LLM calls.
 */
export function estimateConfidence(signals: ConfidenceSignals): number {
  let confidence = 0.5;

  if (signals.memoryRecallCount > 0) confidence += 0.15;
  if (signals.knowledgeHitCount > 0) confidence += 0.1;
  if (signals.hasMatchingProcedure) confidence += 0.1;
  if (signals.procedureReliability !== undefined && signals.procedureReliability > 0.7) confidence += 0.05;
  if (signals.perception.intent === "command" || signals.perception.intent === "query") confidence += 0.05;
  if (signals.recentErrorRate > 0.3) confidence -= 0.1;
  if (signals.perception.sentiment === "frustrated") confidence -= 0.1;
  if (signals.perception.referenceType === "correction") confidence -= 0.05;

  return Math.min(1.0, Math.max(0.0, confidence));
}

// --- B. Confidence Context Builder ---

/**
 * Build a system prompt hint for low-confidence situations.
 * Returns empty string when confidence >= 0.4 to save tokens.
 */
export function buildConfidenceHint(confidence: number): string {
  if (confidence < 0.4) {
    return `\n\n<metacognition>\nYour confidence is low for this request. Consider qualifying your response or asking for clarification if needed.\n</metacognition>`;
  }
  return "";
}

// --- C. Error Detection ---

export interface ErrorSignal {
  type: "tool_failure" | "user_correction" | "low_confidence";
  description: string;
  severity: number; // 0-1
}

/**
 * Detect errors from the completed dispatch cycle.
 * Returns an array of error signals (may be empty).
 */
export function detectErrors(opts: {
  toolCallSequence?: Array<{ name: string; isError: boolean }>;
  perception: { referenceType: string; sentiment: string };
  confidence: number;
}): ErrorSignal[] {
  const errors: ErrorSignal[] = [];

  if (opts.toolCallSequence) {
    for (const tc of opts.toolCallSequence) {
      if (tc.isError) {
        errors.push({ type: "tool_failure", description: tc.name, severity: 0.6 });
      }
    }
  }

  if (opts.perception.referenceType === "correction") {
    errors.push({ type: "user_correction", description: "User corrected previous response", severity: 0.7 });
  }

  if (opts.confidence < 0.3) {
    errors.push({ type: "low_confidence", description: "Very low confidence response", severity: 0.4 });
  }

  return errors;
}

// --- D. Style Adaptation (Social Intelligence) ---

export interface StyleAdaptation {
  verbosity: "terse" | "concise" | "detailed";
  formality: "casual" | "professional" | "technical";
  approach: string;
}

/**
 * Determine communication style based on sentiment, intent, urgency,
 * channel, and recent error history. ~0ms, no LLM calls.
 */
export function adaptStyle(opts: {
  sentiment: string;
  intent: string;
  urgency: number;
  channelId: string;
  recentErrorCount: number;
}): StyleAdaptation {
  let verbosity: StyleAdaptation["verbosity"] = "concise";
  let formality: StyleAdaptation["formality"] = "professional";
  let approach = "";

  if (opts.sentiment === "frustrated") {
    verbosity = "terse";
    formality = "professional";
    approach = "Be direct and actionable. The user may be experiencing difficulties.";
  } else if (opts.sentiment === "excited") {
    verbosity = "detailed";
    formality = "casual";
    approach = "Match the user's enthusiasm.";
  } else if (opts.urgency > 0.7) {
    verbosity = "terse";
    formality = "professional";
    approach = "Prioritize speed and clarity.";
  } else if (opts.intent === "social") {
    verbosity = "concise";
    formality = "casual";
    approach = "Be warm and conversational.";
  } else if (opts.intent === "command") {
    verbosity = "concise";
    formality = "technical";
    approach = "Be precise and structured.";
  } else if (opts.intent === "query") {
    verbosity = "detailed";
    formality = "professional";
    approach = "Be thorough in your explanation.";
  }

  if (opts.recentErrorCount > 2 && approach) {
    approach += " Be extra careful — recent responses had issues.";
  } else if (opts.recentErrorCount > 2) {
    approach = "Be extra careful — recent responses had issues.";
  }

  return { verbosity, formality, approach };
}

// --- E. Style Context Builder ---

/**
 * Build a system prompt fragment for communication style.
 * Only emits when the style has a non-empty approach hint (~15-30 tokens).
 */
export function buildStyleContext(style: StyleAdaptation): string {
  if (!style.approach) return "";
  return `\n\n<communication_style>\nRespond in a ${style.verbosity}, ${style.formality} manner. ${style.approach}\n</communication_style>`;
}

// --- F. Reflection ---

export interface ReflectionResult {
  toolSequenceOptimal: boolean;
  errorCount: number;
  shouldCreateLearningEvent: boolean;
  learningDescription?: string;
}

/**
 * Reflect on a completed cognitive cycle to determine if learning
 * events should be created from errors.
 */
export function reflectOnCycle(opts: {
  confidence: number;
  errors: ErrorSignal[];
  toolCallCount: number;
  hadErrors: boolean;
}): ReflectionResult {
  const toolSequenceOptimal = !opts.hadErrors;
  const errorCount = opts.errors.length;
  const highSeverityErrors = opts.errors.filter(e => e.severity > 0.5);
  const shouldCreateLearningEvent = highSeverityErrors.length > 0;

  let learningDescription: string | undefined;
  if (shouldCreateLearningEvent) {
    const parts = highSeverityErrors.map(e => `${e.type}: ${e.description}`);
    learningDescription = `Cycle errors: ${parts.join("; ")}`;
  }

  return { toolSequenceOptimal, errorCount, shouldCreateLearningEvent, learningDescription };
}
