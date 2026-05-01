/**
 * Kolhapuri → Standard Marathi normalizer.
 *
 * Reverse of packages/voice/src/tts/kolhapuri-preprocessor.ts.
 * Takes Kolhapuri dialect text and normalizes it to standard Marathi
 * so the LLM receives clean, unambiguous input.
 *
 * Pipeline:
 *   1. Verb expansion (contracted → full auxiliaries)
 *   2. Phonetic normalization (dialect → standard spelling)
 *   3. Shivya detection + tagging
 */

import type { NormalizerResult, ShivyaDetection } from "./types.js";
import {
  PHONETIC_NORM_RULES,
  VERB_EXPANSION_RULES,
  SHIVYA_LEXICON,
  KOLHAPURI_PHRASES,
  WB,
  WE,
} from "./lexicon.js";

// ---------------------------------------------------------------------------
// Segment splitter — same safety pattern as kolhapuri-preprocessor.ts
// Skips code spans and ASCII-only tokens from transformation.
// ---------------------------------------------------------------------------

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
// Stage 1: Verb expansion
// ---------------------------------------------------------------------------

function expandVerbs(text: string): string {
  for (const { pattern, replacement } of VERB_EXPANSION_RULES) {
    // Reset lastIndex for global regex reuse
    pattern.lastIndex = 0;
    text = text.replace(pattern, replacement);
  }
  return text;
}

// ---------------------------------------------------------------------------
// Stage 2: Phonetic normalization
// ---------------------------------------------------------------------------

/** Pre-compiled regex map for phonetic rules */
const phoneticRegexes: { regex: RegExp; to: string }[] = PHONETIC_NORM_RULES.map((rule) => ({
  regex: new RegExp(`${WB}${rule.from}${WE}`, "g"),
  to: rule.to,
}));

function normalizePhoneticsFull(text: string): { text: string; markers: string[] } {
  const markers: string[] = [];

  for (let i = 0; i < phoneticRegexes.length; i++) {
    const { regex, to } = phoneticRegexes[i];
    regex.lastIndex = 0;
    if (regex.test(text)) {
      markers.push(PHONETIC_NORM_RULES[i].from);
      regex.lastIndex = 0;
      text = text.replace(regex, to);
    }
  }

  return { text, markers };
}

// ---------------------------------------------------------------------------
// Stage 2.5: Multi-word phrase normalization
//
// Handles Kolhapuri phrases/idioms that need multi-word replacement.
// Must run AFTER verb expansion but BEFORE single-word phonetic rules
// so phrases are matched before individual words get transformed.
// ---------------------------------------------------------------------------

/** Pre-built phrase replacements — only phrases where phrase != standard */
const phraseReplacements: { from: string; to: string }[] = KOLHAPURI_PHRASES
  .filter((p) => p.phrase !== p.standard && p.category === "daily" || p.category === "greeting" || p.category === "exclamation")
  .filter((p) => p.phrase !== p.standard)
  .map((p) => ({ from: p.phrase, to: p.standard }))
  // Sort longest first to prevent partial matches
  .sort((a, b) => b.from.length - a.from.length);

function normalizePhrases(text: string): { text: string; matchedPhrases: string[] } {
  const matchedPhrases: string[] = [];
  for (const { from, to } of phraseReplacements) {
    if (text.includes(from)) {
      text = text.replaceAll(from, to);
      matchedPhrases.push(from);
    }
  }
  return { text, matchedPhrases };
}

// ---------------------------------------------------------------------------
// Stage 3: Shivya detection
// ---------------------------------------------------------------------------

function detectShivya(text: string): ShivyaDetection[] {
  const detections: ShivyaDetection[] = [];

  for (const entry of SHIVYA_LEXICON) {
    const regex = new RegExp(`${WB}${entry.word}${WE}`, "g");
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      detections.push({
        word: entry.word,
        tier: entry.tier,
        weight: entry.weight,
        position: match.index,
        socialIntent: entry.socialIntent,
        affectionMarker: entry.affectionMarker,
      });
    }
  }

  return detections.sort((a, b) => a.position - b.position);
}

// ---------------------------------------------------------------------------
// Main normalize function
// ---------------------------------------------------------------------------

function applyNormalization(text: string): { normalized: string; markers: string[] } {
  // Stage 1: Verb expansion MUST run before phonetic rules
  const afterVerbs = expandVerbs(text);

  // Stage 2: Multi-word phrase normalization (before single-word phonetics)
  const { text: afterPhrases, matchedPhrases } = normalizePhrases(afterVerbs);

  // Stage 3: Phonetic normalization
  const { text: afterPhonetics, markers } = normalizePhoneticsFull(afterPhrases);

  // Track verb markers too (if text changed)
  if (afterVerbs !== text) {
    markers.unshift("verb_contraction");
  }
  // Track matched phrases
  if (matchedPhrases.length > 0) {
    markers.push(...matchedPhrases);
  }

  return { normalized: afterPhonetics, markers };
}

/**
 * Normalize Kolhapuri dialect text to standard Marathi.
 *
 * Detects shivya on the ORIGINAL text (before normalization)
 * since shivya words are the same in both forms.
 */
export function normalize(text: string): NormalizerResult {
  // Detect shivya on original text
  const shivyaDetections = detectShivya(text);

  // Normalize with segment safety (skip code/ASCII)
  const segments = splitSegments(text);
  const allMarkers: string[] = [];

  const normalizedParts = segments.map((s) => {
    if (!s.transform) return s.text;
    const { normalized, markers } = applyNormalization(s.text);
    allMarkers.push(...markers);
    return normalized;
  });

  return {
    normalized: normalizedParts.join(""),
    original: text,
    dialectMarkers: [...new Set(allMarkers)],
    shivyaDetections,
  };
}
