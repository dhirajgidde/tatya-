export interface ImportanceSignals {
  userText: string;
  assistantText: string;
  hadToolCalls: boolean;
  messageLength: number;
}

const GREETINGS_RE = /^(hi|hello|hey|thanks|thank you|ok|okay|bye|goodbye|see ya|lol|haha|sure|yep|yup|nope|no|yes)\b/i;
const DECISIONS_RE = /\b(i prefer|i like|i decided|let's go with|i chose|i want|i need|my choice is|i'd rather)\b/i;
const PERSONAL_FACTS_RE = /\b(address|phone|email|birthday|anniversary|social security|password|passport|license number|zip code|my name is)\b/i;
const EXPLICIT_REMEMBER_RE = /\b(remember|don't forget|keep in mind|important|make a note|note that|never forget)\b/i;

export function scoreImportance(signals: ImportanceSignals): number {
  let score = 0.3;

  // Short messages: likely trivial
  if (signals.messageLength < 20) {
    score -= 0.15;
  }

  // Long messages: more substance
  if (signals.messageLength > 200) {
    score += 0.1;
  }

  // Greetings / trivial
  if (GREETINGS_RE.test(signals.userText)) {
    score -= 0.15;
  }

  // Decisions / preferences
  if (DECISIONS_RE.test(signals.userText)) {
    score += 0.2;
  }

  // Personal facts
  if (PERSONAL_FACTS_RE.test(signals.userText) || PERSONAL_FACTS_RE.test(signals.assistantText)) {
    score += 0.25;
  }

  // Explicit remember request
  if (EXPLICIT_REMEMBER_RE.test(signals.userText)) {
    score += 0.35;
  }

  // Tool usage indicates meaningful interaction
  if (signals.hadToolCalls) {
    score += 0.15;
  }

  return Math.max(0, Math.min(1, score));
}
