/**
 * Perception Module — heuristic input classification.
 *
 * Phase 1: All classification is regex/keyword-based. Zero LLM cost.
 * Handles ~80% of messages accurately. A future LLM-assisted slow path
 * can be added for ambiguous cases.
 */

import type { InboundMessage } from "@tatya/core";

// --- Types ---

export type Intent = "query" | "command" | "feedback" | "social" | "urgent" | "continuation";

export type Sentiment = "positive" | "negative" | "neutral" | "frustrated" | "excited";

export type ReferenceType = "none" | "reply" | "followup" | "correction" | "elaboration";

export interface ExtractedEntity {
  type: "person" | "date" | "time" | "file" | "url" | "amount";
  value: string;
  raw: string;
}

export interface PerceptionResult {
  intent: Intent;
  entities: ExtractedEntity[];
  sentiment: Sentiment;
  urgency: number;
  referenceType: ReferenceType;
}

// --- Intent Classification ---

const URGENT_RE = /\b(urgent|emergency|asap|critical|immediately|right\s+now|sos|breaking|time[- ]sensitive)\b/i;
const HELP_BANG_RE = /\bhelp\s*!/i;

const COMMAND_RE = /^(?:please\s+)?(?:can you\s+|could you\s+|would you\s+)?(do|make|create|delete|send|run|install|deploy|update|fix|set|add|remove|stop|start|build|write|read|search|find|open|close|restart|configure|schedule|cancel|move|copy|rename|download|upload|check|test|debug|compile|push|pull|commit|merge|rebase|tag|release|publish|execute|clean|clear|reset|list|show|get|fetch|save|export|import|enable|disable|toggle|remind|remember|forget|recall)\b/i;

const FEEDBACK_RE = /\b(thanks|thank you|good job|well done|wrong|incorrect|not what i|perfect|exactly|love it|hate it|terrible|awesome|great job|nope|that's right|that's wrong|nice work|brilliant|excellent|horrible|awful|fantastic|useless|helpful|unhelpful|bravo|spot on)\b/i;

const SOCIAL_RE = /^(hi|hello|hey|morning|good\s+morning|good\s+evening|good\s+night|goodbye|bye|see you|how\s+are\s+you|what's\s+up|sup|yo|howdy|cheers|later|greetings|namaste|hola|bonjour)\b/i;

const CONTINUATION_RE = /^(yes|no|ok|okay|sure|go\s+ahead|continue|proceed|and|also|what\s+about|how\s+about|one\s+more|another|next|then|right|yep|yup|nah|nope|yeah|correct|affirmative|exactly|got it)\b/i;

function classifyIntent(text: string): Intent {
  const trimmed = text.trim();

  if (URGENT_RE.test(trimmed) || HELP_BANG_RE.test(trimmed)) return "urgent";
  if (SOCIAL_RE.test(trimmed) && trimmed.split(/\s+/).length <= 6) return "social";
  if (FEEDBACK_RE.test(trimmed) && trimmed.split(/\s+/).length <= 12) return "feedback";
  if (CONTINUATION_RE.test(trimmed) && trimmed.split(/\s+/).length <= 8) return "continuation";
  if (COMMAND_RE.test(trimmed)) return "command";

  return "query";
}

// --- Entity Extraction ---

const URL_RE = /https?:\/\/[^\s<>)]+/g;
const FILE_RE = /(?:~\/|\.\/|\/(?!\/))[\w./-]+\.\w+/g;
const DATE_ABSOLUTE_RE = /\b(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/g;
const DATE_RELATIVE_RE = /\b(today|tomorrow|yesterday|day\s+after\s+tomorrow|next\s+(?:week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|last\s+(?:week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|this\s+(?:week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/gi;
const TIME_RE = /\b(\d{1,2}:\d{2}(?:\s*(?:am|pm))?|\d{1,2}\s*(?:am|pm)|noon|midnight|in\s+\d+\s+(?:hours?|minutes?|mins?|hrs?))\b/gi;
const AMOUNT_RE = /[$€£₹¥]\s?\d[\d,]*\.?\d*|\d[\d,]*\.?\d*\s*(?:dollars?|rupees?|euros?|pounds?|usd|inr|eur|gbp|cents?)\b/gi;
const PERSON_RE = /@[\w]+/g;

function extractEntities(text: string): ExtractedEntity[] {
  const entities: ExtractedEntity[] = [];

  for (const match of text.matchAll(URL_RE)) {
    entities.push({ type: "url", value: match[0], raw: match[0] });
  }

  // Files — exclude matches already captured as URLs
  const urlRanges = [...text.matchAll(URL_RE)].map(m => [m.index!, m.index! + m[0].length]);
  for (const match of text.matchAll(FILE_RE)) {
    const start = match.index!;
    const inUrl = urlRanges.some(([s, e]) => start >= s && start < e);
    if (!inUrl) {
      entities.push({ type: "file", value: match[0], raw: match[0] });
    }
  }

  for (const match of text.matchAll(DATE_ABSOLUTE_RE)) {
    entities.push({ type: "date", value: match[1], raw: match[0] });
  }
  for (const match of text.matchAll(DATE_RELATIVE_RE)) {
    entities.push({ type: "date", value: match[1].toLowerCase(), raw: match[0] });
  }

  for (const match of text.matchAll(TIME_RE)) {
    entities.push({ type: "time", value: match[0].toLowerCase(), raw: match[0] });
  }

  for (const match of text.matchAll(AMOUNT_RE)) {
    entities.push({ type: "amount", value: match[0], raw: match[0] });
  }

  for (const match of text.matchAll(PERSON_RE)) {
    entities.push({ type: "person", value: match[0].slice(1), raw: match[0] });
  }

  return entities;
}

// --- Sentiment Detection ---

const POSITIVE_RE = /\b(thanks|thank\s+you|great|awesome|perfect|love|excellent|wonderful|amazing|happy|glad|nice|cool|fantastic|brilliant|superb|beautiful|good|well\s+done|bravo|sweet|cheers)\b/i;
const NEGATIVE_RE = /\b(bad|terrible|awful|horrible|hate|worst|annoying|disappointed|sucks|ugly|disgusting|pathetic|stupid|dumb|lousy|useless|trash|garbage)\b/i;
const FRUSTRATED_RE = /\b(why\s+isn'?t|doesn'?t\s+work|still\s+broken|not\s+working|keeps?\s+failing|can'?t\s+believe|seriously\?|ugh|wtf|come\s+on|for\s+the\s+love|how\s+many\s+times|this\s+is\s+ridiculous|i\s+give\s+up|sick\s+of)\b/i;
const FRUSTRATED_PATTERN_RE = /\?{2,}|!{3,}/;
const EXCITED_RE = /\b(wow|incredible|finally|omg|oh\s+my\s+god|yay|woohoo|can'?t\s+wait|so\s+excited|let'?s\s+go|absolutely|!!)\b/i;

function detectSentiment(text: string): Sentiment {
  // Frustrated takes priority over negative (more specific)
  if (FRUSTRATED_RE.test(text) || FRUSTRATED_PATTERN_RE.test(text)) return "frustrated";
  if (EXCITED_RE.test(text) || /!{2,}/.test(text)) return "excited";
  if (NEGATIVE_RE.test(text)) return "negative";
  if (POSITIVE_RE.test(text)) return "positive";
  return "neutral";
}

// --- Urgency Scoring ---

const TIME_PRESSURE_RE = /\b(asap|now|immediately|hurry|quickly|fast|deadline|right\s+away|time\s+is|running\s+out|overdue|behind\s+schedule|due\s+today|due\s+tomorrow)\b/i;
const CAPS_WORD_RE = /\b[A-Z]{3,}\b/;

function scoreUrgency(text: string, intent: Intent, sentiment: Sentiment): number {
  let score = 0.3;

  if (intent === "urgent") score += 0.3;
  if (TIME_PRESSURE_RE.test(text)) score += 0.2;
  if (/!{2,}/.test(text)) score += 0.15;
  if (CAPS_WORD_RE.test(text)) score += 0.1;
  if (sentiment === "frustrated") score += 0.1;

  // Lower urgency for casual messages
  if (intent === "social") score = Math.min(score, 0.2);
  if (intent === "feedback" && sentiment === "positive") score = Math.min(score, 0.3);

  return Math.min(1.0, Math.max(0.0, score));
}

// --- Reference Type Detection ---

const CORRECTION_RE = /\b(no[,.]?\s*(?:i|that|it)\s*(?:meant|mean|said|was)|that'?s\s+(?:wrong|incorrect|not)|not\s+what\s+i|actually[,.]?\s*(?:i|it|that)|let\s+me\s+(?:correct|clarify|rephrase)|i\s+meant)\b/i;
const ELABORATION_RE = /\b(also|additionally|one\s+more|another\s+thing|and\s+(?:also|another)|furthermore|moreover|by\s+the\s+way|btw|oh\s+and|plus)\b/i;
const FOLLOWUP_RE = /\b(what\s+about|how\s+about|can\s+you\s+also|and\s+then|what\s+if|could\s+you\s+also|also\s+(?:do|make|check|try)|then\s+(?:do|make|check)|now\s+(?:do|make|can))\b/i;

function detectReferenceType(text: string, msg: InboundMessage): ReferenceType {
  if (msg.replyTo) return "reply";
  if (CORRECTION_RE.test(text)) return "correction";
  if (FOLLOWUP_RE.test(text)) return "followup";
  if (ELABORATION_RE.test(text)) return "elaboration";
  return "none";
}

// --- Goal Signal Extraction ---

export interface GoalSignal {
  shouldCreate: boolean;
  type: "immediate" | "session";
  description: string;
  priority: number;
  isMultiStep: boolean;
}

const MULTI_STEP_RE = /\b(first|then|after\s+that|and\s+then|finally|step\s+\d+|next|afterwards|once\s+(?:that|you|done))\b/i;
const COMMAND_VERBS_RE = /\b(do|make|create|delete|send|run|install|deploy|update|fix|set|add|remove|stop|start|build|write|read|search|find|open|close|restart|configure|schedule|cancel|move|copy|rename|download|upload|check|test|debug|compile|push|pull|commit|merge|rebase|tag|release|publish|execute|clean|clear|reset)\b/gi;

/**
 * Extract goal signals from a message based on perception results.
 * Only command and urgent intents create goals. Multi-step detection
 * uses sequential-action keywords and distinct command verb count.
 */
export function extractGoalSignals(text: string, perception: PerceptionResult): GoalSignal {
  // Only command and urgent intents warrant goal creation
  if (perception.intent !== "command" && perception.intent !== "urgent") {
    return { shouldCreate: false, type: "immediate", description: "", priority: 0, isMultiStep: false };
  }

  // Multi-step detection: sequential keywords OR 2+ distinct command verbs
  const hasSequentialKeywords = MULTI_STEP_RE.test(text);
  const verbMatches = text.match(COMMAND_VERBS_RE) ?? [];
  const uniqueVerbs = new Set(verbMatches.map(v => v.toLowerCase()));
  const isMultiStep = hasSequentialKeywords || uniqueVerbs.size >= 2;

  const type = isMultiStep ? "session" : "immediate";
  const description = text.length > 200 ? text.slice(0, 200) + "…" : text;
  const priority = Math.min(1.0, perception.urgency + 0.1);

  return { shouldCreate: true, type, description, priority, isMultiStep };
}

// --- Knowledge Entity Extraction ---

export interface KnowledgeEntitySignal {
  name: string;
  type: "person" | "project" | "tool" | "concept" | "location";
}

const TECH_KEYWORDS_RE = /\b(docker|kubernetes|k8s|react|angular|vue|svelte|python|node|nodejs|typescript|javascript|rust|golang|go|java|ruby|php|swift|kotlin|flutter|django|flask|fastapi|express|nextjs|nuxt|redis|postgres|postgresql|mysql|mongodb|sqlite|nginx|apache|aws|azure|gcp|terraform|ansible|grafana|prometheus|jenkins|github|gitlab|bitbucket|jira|confluence|vscode|vim|neovim|emacs|webpack|vite|esbuild|rollup|pnpm|npm|yarn|bun|deno|playwright|cypress|jest|mocha|pytest)\b/gi;

const PROJECT_NAME_RE = /\b@[\w-]+\/[\w-]+\b/g;
const CAPITALIZED_PROJECT_RE = /\b([A-Z][a-zA-Z0-9]+(?:\s+[A-Z][a-zA-Z0-9]+){0,2})\b/g;

const LOCATION_RE = /\b(?:in|at|from)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)\b/g;

/**
 * Extract knowledge entities for the knowledge graph.
 * Combines perception's ExtractedEntity results with additional regex NER.
 * Returns max 5 entities per message to avoid noise.
 */
export function extractKnowledgeEntities(text: string, perceptionEntities: ExtractedEntity[]): KnowledgeEntitySignal[] {
  const seen = new Set<string>();
  const results: KnowledgeEntitySignal[] = [];

  const addUnique = (name: string, type: KnowledgeEntitySignal["type"]) => {
    const key = name.toLowerCase();
    if (seen.has(key) || key.length < 2) return;
    seen.add(key);
    results.push({ name, type });
  };

  // Map perception entities
  for (const e of perceptionEntities) {
    if (e.type === "person") addUnique(e.value, "person");
    else if (e.type === "url") addUnique(e.value, "concept");
    else if (e.type === "file") addUnique(e.value, "tool");
  }

  // Scoped package names (@scope/package)
  for (const match of text.matchAll(PROJECT_NAME_RE)) {
    addUnique(match[0], "project");
  }

  // Tech/tool keywords
  for (const match of text.matchAll(TECH_KEYWORDS_RE)) {
    addUnique(match[0].toLowerCase(), "tool");
  }

  // Locations: "in City", "at Place", "from Place"
  for (const match of text.matchAll(LOCATION_RE)) {
    // Filter out common false positives
    const loc = match[1];
    if (loc.length >= 3 && !/^(In|At|From|The|This|That|And|But|For|Not|All|Can|Has|Had|Was|Are|Its|Let|May|Our|Set|Use)$/.test(loc)) {
      addUnique(loc, "location");
    }
  }

  // Capitalized multi-word project/concept names (only if 2+ words to reduce noise)
  for (const match of text.matchAll(CAPITALIZED_PROJECT_RE)) {
    const name = match[1];
    if (name.includes(" ") && name.length >= 4) {
      addUnique(name, "project");
    }
  }

  // Limit to 5 entities
  return results.slice(0, 5);
}

// --- Public API ---

/**
 * Run heuristic perception on an inbound message.
 * Zero LLM cost — all regex/keyword-based.
 */
export function perceive(msg: InboundMessage): PerceptionResult {
  const text = msg.text;
  const intent = classifyIntent(text);
  const entities = extractEntities(text);
  const sentiment = detectSentiment(text);
  const urgency = scoreUrgency(text, intent, sentiment);
  const referenceType = detectReferenceType(text, msg);

  return { intent, entities, sentiment, urgency, referenceType };
}
