/**
 * Kolhapuri dialect text preprocessor for TTS.
 *
 * Applies phonetic spelling transformations so that Sarvam TTS
 * pronounces standard-Marathi slips in a Kolhapuri way.
 * Idempotent — already-Kolhapuri text passes through unchanged.
 *
 * Rules are sourced from IDENTITY.md and organized by impact/confidence.
 * Each rule is annotated for tuning — listen to TTS output and adjust.
 */

const WB = String.raw`(?<=^|[\s।,!?\u0964\u0965])`;  // word boundary (before)
const WE = String.raw`(?=$|[\s।,!?\u0964\u0965])`;    // word boundary (after)

// ---------------------------------------------------------------------------
// Layer 1 — Generic verb contraction patterns (regex with callbacks)
//
// Instead of hardcoding each verb, these patterns match ANY verb stem +
// suffix and contract it. Handles verbs the LLM might use that aren't
// in the hardcoded list (e.g., "बोलतो आहे" → "बोलतूय").
//
// Order: longer suffixes first to prevent partial matches.
// \S+ ensures we don't match standalone pronouns (तो, ते, etc.)
//
// Impact: HIGH — verb contractions are the strongest Kolhapuri marker
// Confidence: HIGH — these patterns are grammatically regular
// ---------------------------------------------------------------------------
type VerbRule = { pattern: RegExp; replace: (match: string, ...args: string[]) => string };

const VERB_PATTERNS: VerbRule[] = [
  // *तो आहेस → *तोयस (2nd person present continuous: "तू करतो आहेस" → "तू करतोयस")
  { pattern: new RegExp(`${WB}(\\S+तो) आहेस${WE}`, "g"), replace: (_, v) => v + "यस" },

  // *तो आहे → *तूय (masc. present continuous: "करतो आहे" → "करतूय")
  { pattern: new RegExp(`${WB}(\\S+तो) आहे${WE}`, "g"), replace: (_, v) => v.slice(0, -1) + "ूय" },

  // *ते आहे → *त्ये (fem. present continuous: "करते आहे" → "करत्ये")
  { pattern: new RegExp(`${WB}(\\S+ते) आहे${WE}`, "g"), replace: (_, v) => v.slice(0, -1) + "्ये" },

  // *त आहेत → *तायत (plural present continuous: "करत आहेत" → "करतायत")
  { pattern: new RegExp(`${WB}(\\S+त) आहेत${WE}`, "g"), replace: (_, v) => v + "ायत" },

  // *ला आहे → *लाय (masc. perfect: "गेला आहे" → "गेलाय")
  { pattern: new RegExp(`${WB}(\\S+ला) आहे${WE}`, "g"), replace: (_, v) => v + "य" },

  // *ली आहे → *लीय (fem. perfect: "गेली आहे" → "गेलीय")
  { pattern: new RegExp(`${WB}(\\S+ली) आहे${WE}`, "g"), replace: (_, v) => v + "य" },

  // *लं आहे → *लंय (neut. perfect: "गेलं आहे" → "गेलंय", "केलं आहे" → "केलंय")
  { pattern: new RegExp(`${WB}(\\S+लं) आहे${WE}`, "g"), replace: (_, v) => v + "य" },

  // *तील → *त्याल (plural future: "येतील" → "येत्याल", "करतील" → "करत्याल")
  { pattern: new RegExp(`${WB}(\\S+)तील${WE}`, "g"), replace: (_, stem) => stem + "त्याल" },
];

// ---------------------------------------------------------------------------
// Layer 2 — Phonetic substitutions (word-boundary-aware)
//
// These are word-level replacements from IDENTITY.md phonetic table.
// Ordered longest-match-first within prefix groups (e.g., आहेस before आहे).
//
// Each entry: [pattern, replacement, impact, confidence]
//   impact:     "high" | "medium" | "low" — how much it affects Kolhapuri feel
//   confidence: "high" | "medium" — risk of false positives
// ---------------------------------------------------------------------------
interface PhoneticRule {
  pattern: RegExp;
  replacement: string;
  impact: "high" | "medium" | "low";
  confidence: "high" | "medium";
  note: string;
}

function wr(word: string, repl: string, impact: PhoneticRule["impact"], confidence: PhoneticRule["confidence"], note: string): PhoneticRule {
  return { pattern: new RegExp(`${WB}${word}${WE}`, "g"), replacement: repl, impact, confidence, note };
}

const PHONETIC_RULES: PhoneticRule[] = [
  // --- Auxiliary verb आहे family (high frequency, high impact) ---
  wr("आहेस", "हायस", "high", "high", "2nd person: कुठं हायस?"),
  wr("आहेत", "हायेत", "high", "high", "plural: समदी हायेत"),
  wr("आहे", "हाय", "high", "high", "singular: तो घरात हाय"),

  // --- Negation ---
  wr("नाही", "न्हाय", "high", "high", "negation: मला न्हाय कळलं"),

  // --- Affirmation ---
  wr("हो", "हू", "medium", "medium", "yes: हू, मी येतोय — risk: हो appears in other words"),

  // --- Intensifiers ---
  wr("खूप", "लय", "high", "high", "very: लय भारी!"),
  wr("फार", "लय", "high", "high", "very: लय छान"),

  // --- Pronouns / demonstratives (ए→ये glide) ---
  wr("सगळं", "समदं", "high", "high", "all (neut): समदं झालं"),
  wr("सगळी", "समदी", "high", "high", "all (fem): समदी मानसं आली"),
  wr("सगळे", "समदे", "high", "high", "all (masc pl): समदे आले"),
  wr("हे", "ह्ये", "medium", "high", "this: ह्ये बग"),
  wr("ते", "त्ये", "medium", "high", "that: त्ये बग"),

  // --- Verbs / imperatives ---
  wr("बघ", "बग", "high", "high", "look: बग ह्ये"),
  wr("पहा", "बगा", "high", "high", "see: बगा काय झालं"),
  wr("नकोस", "नकस", "medium", "high", "don't (2nd person): करू नकस"),
  wr("नको", "नगस", "medium", "high", "don't: नगस करू"),

  // --- ण→न shift (Kolhapuri hallmark) ---
  wr("पाणी", "पानी", "medium", "high", "water: पानी दे"),
  wr("माणसं", "मानसं", "medium", "high", "people: मानसं आली"),
  wr("माणूस", "मानूस", "medium", "high", "person: मानूस चांगला हाय"),

  // --- Postpositions / adverbs ---
  wr("कुठे", "कुठं", "high", "high", "where: कुठं गेलास?"),
  wr("मग", "मंग", "medium", "high", "then: मंग काय केलंस?"),
  wr("तिथे", "तिकडं", "medium", "medium", "there: तिकडं जा"),
  wr("इथे", "इकडं", "medium", "medium", "here: इकडं ये"),

  // --- अ→ऊ epenthesis (Kolhapuri vowel shift) ---
  wr("कागद", "कागूद", "low", "high", "paper: कागूद आण"),
  wr("दगड", "दगूड", "low", "high", "stone: दगूड पडला"),

  // --- Semantic shifts ---
  wr("शेत", "रान", "low", "medium", "field: रानात गेलो — risk: changes meaning nuance"),
];

// ---------------------------------------------------------------------------
// Safety — segment splitter
// ---------------------------------------------------------------------------

/**
 * Split text into segments, separating backtick-delimited code spans
 * and ASCII-only tokens from Devanagari content.
 * Only Devanagari segments get transformed.
 */
function splitSegments(text: string): { text: string; transform: boolean }[] {
  const re = /(`[^`]*`)|([A-Za-z0-9_./\-@#$%^&*+=]+)/g;
  const segments: { text: string; transform: boolean }[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(re)) {
    const start = match.index!;
    if (start > lastIndex) {
      segments.push({ text: text.slice(lastIndex, start), transform: true });
    }
    segments.push({ text: match[0], transform: false });
    lastIndex = start + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), transform: true });
  }

  return segments;
}

// ---------------------------------------------------------------------------
// Core transform
// ---------------------------------------------------------------------------

function applyTransformations(text: string): string {
  // Layer 1: generic verb contractions (must run before phonetic subs
  // so "करतो आहे" is contracted before "आहे" → "हाय" fires)
  for (const { pattern, replace } of VERB_PATTERNS) {
    text = text.replace(pattern, replace);
  }

  // Layer 2: phonetic substitutions
  for (const { pattern, replacement } of PHONETIC_RULES) {
    text = text.replace(pattern, replacement);
  }

  return text;
}

/** Preprocess text to nudge TTS pronunciation toward Kolhapuri dialect. */
export function preprocessKolhapuri(text: string): string {
  const segments = splitSegments(text);
  return segments.map((s) => (s.transform ? applyTransformations(s.text) : s.text)).join("");
}

/**
 * Exported for testing and tuning — lists all rules with their metadata.
 * Useful for generating A/B comparison matrices.
 */
export function listRules(): { layer: string; note: string; impact: string; confidence: string }[] {
  const rules: { layer: string; note: string; impact: string; confidence: string }[] = [];

  for (const vr of VERB_PATTERNS) {
    rules.push({ layer: "verb", note: vr.pattern.source, impact: "high", confidence: "high" });
  }

  for (const pr of PHONETIC_RULES) {
    rules.push({ layer: "phonetic", note: pr.note, impact: pr.impact, confidence: pr.confidence });
  }

  return rules;
}
