/**
 * Three-layer toxicity recalibration for Kolhapuri dialect.
 *
 * Kolhapuri speech is culturally rougher — standard toxicity classifiers
 * would flag normal peer banter as hostile. This module recalibrates
 * toxicity scores using cultural context.
 *
 * Layer 1 (Surface):  Raw token weight analysis
 * Layer 2 (Contextual): Discount/amplify based on social signals
 * Layer 3 (Emotional): Map to threat levels with action thresholds
 */

import type { ShivyaDetection, ToxicityResult, ThreatLevel, KolhapuriConfig } from "./types.js";
import { AFFECTION_ROUGH_MARKERS, HUMOR_MARKERS, GREETING_MARKERS } from "./lexicon.js";

/** Mother/sister-based shivya — only these warrant escalation */
const FAMILY_ATTACK_SHIVYA = new Set([
  "मादरचोद", "बहनचोद",
  "मायला झव", "आयला झव",
  "आयझव्या", "मायझव्या",
  "भोसडी", "भोसडीचा", "भोसडीची",
]);

function startsWithAny(text: string, markers: string[]): boolean {
  const trimmed = text.trimStart();
  return markers.some((m) => trimmed.startsWith(m));
}

function containsAny(text: string, markers: string[]): boolean {
  return markers.some((m) => text.includes(m));
}

/**
 * Detect escalation pattern: repeated shivya with increasing tier.
 */
function hasEscalationPattern(tokens: ShivyaDetection[]): boolean {
  if (tokens.length < 2) return false;
  for (let i = 1; i < tokens.length; i++) {
    if (tokens[i].weight > tokens[i - 1].weight) return true;
  }
  return false;
}

/**
 * Assess toxicity with Kolhapuri cultural recalibration.
 *
 * @param text - Original text
 * @param shivyaTokens - Detected shivya tokens
 * @param config - Kolhapuri config with toxicity thresholds
 */
export function assessToxicity(
  text: string,
  shivyaTokens: ShivyaDetection[],
  config?: KolhapuriConfig,
): ToxicityResult {
  const deescalationThreshold = config?.toxicity?.deescalationThreshold ?? 0.5;

  // --- Layer 1: Surface score ---
  // Only mother/sister-based shivya contribute full weight.
  // All other shivya (even tier-3/4) are treated as cultural vocabulary.
  let surface = 0;
  if (shivyaTokens.length > 0) {
    const familyTokens = shivyaTokens.filter((t) => FAMILY_ATTACK_SHIVYA.has(t.word));
    const nonFamilyTokens = shivyaTokens.filter((t) => !FAMILY_ATTACK_SHIVYA.has(t.word));

    if (familyTokens.length > 0) {
      // Family-attack shivya: full weight
      const maxWeight = Math.max(...familyTokens.map((t) => t.weight));
      const meanWeight = familyTokens.reduce((s, t) => s + t.weight, 0) / familyTokens.length;
      surface = maxWeight * 0.6 + meanWeight * 0.4;
    } else if (nonFamilyTokens.length > 0) {
      // Non-family shivya: heavily discounted — these are cultural vocabulary
      const maxWeight = Math.max(...nonFamilyTokens.map((t) => t.weight));
      surface = maxWeight * 0.15; // Cap at ~15% of raw weight
    }
  }

  // --- Layer 2: Contextual adjustment ---
  let contextual = surface;

  // Discount: affectionate tokens present
  const hasAffection = containsAny(text, AFFECTION_ROUGH_MARKERS);
  const affectionShivya = shivyaTokens.some((t) => t.affectionMarker);
  if (hasAffection || affectionShivya) {
    contextual *= 0.5;
  }

  // Discount: humor markers present
  if (containsAny(text, HUMOR_MARKERS)) {
    contextual *= 0.4;
  }

  // Discount: greeting position
  if (startsWithAny(text, GREETING_MARKERS)) {
    contextual *= 0.7;
  }

  // Amplify: escalation pattern detected
  if (hasEscalationPattern(shivyaTokens)) {
    contextual *= 1.5;
  }

  // Clamp to [0, 1]
  contextual = Math.min(1, Math.max(0, contextual));

  // --- Layer 3: Emotional mapping → threat level ---
  let threatLevel: ThreatLevel;
  let emotionDetected: string;

  if (contextual < 0.15) {
    threatLevel = "none";
    emotionDetected = hasAffection ? "affection" : "neutral";
  } else if (contextual < 0.3) {
    threatLevel = "low";
    emotionDetected = "mild_roughness";
  } else if (contextual < 0.5) {
    threatLevel = "medium";
    emotionDetected = "frustration";
  } else if (contextual < 0.7) {
    threatLevel = "high";
    emotionDetected = "aggression";
  } else {
    threatLevel = "critical";
    emotionDetected = "hostility";
  }

  const requiresDeescalation = contextual >= deescalationThreshold;

  return {
    rawScore: surface,
    adjustedScore: contextual,
    emotionDetected,
    threatLevel,
    requiresDeescalation,
    layers: {
      surface,
      contextual,
      emotional: contextual, // Layer 3 doesn't change the numeric score
    },
  };
}
