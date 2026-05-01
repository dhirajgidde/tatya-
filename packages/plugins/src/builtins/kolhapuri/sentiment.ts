/**
 * Kolhapuri-aware sentiment scoring.
 *
 * Regex/keyword-based (zero LLM cost), same approach as
 * packages/pipeline/src/perception.ts but tuned for Kolhapuri dialect.
 *
 * Key insight: Kolhapuri speech is inherently rougher than standard Marathi.
 * Shivya (swear words) tier1-2 with affection markers signal bonding, not hostility.
 */

import type { KolhapuriSentiment, ShivyaDetection } from "./types.js";
import {
  POSITIVE_MARKERS,
  NEGATIVE_MARKERS,
  FRUSTRATION_MARKERS,
  AFFECTION_ROUGH_MARKERS,
  GREETING_MARKERS,
  HUMOR_MARKERS,
} from "./lexicon.js";

/** Mother/sister-based shivya — only these signal genuine attack intent */
const FAMILY_ATTACK_SHIVYA = new Set([
  "मादरचोद", "बहनचोद",
  "मायला झव", "आयला झव",
  "आयझव्या", "मायझव्या",
  "भोसडी", "भोसडीचा", "भोसडीची",
]);

function countMatches(text: string, markers: string[]): number {
  let count = 0;
  for (const marker of markers) {
    if (text.includes(marker)) count++;
  }
  return count;
}

function startsWithAny(text: string, markers: string[]): boolean {
  const trimmed = text.trimStart();
  return markers.some((m) => trimmed.startsWith(m));
}

/**
 * Score sentiment of Kolhapuri text.
 *
 * @param text - Original (non-normalized) text
 * @param shivyaTokens - Shivya detections from normalizer
 */
export function scoreSentiment(text: string, shivyaTokens: ShivyaDetection[]): KolhapuriSentiment {
  const wordCount = text.split(/\s+/).length;
  const positiveCount = countMatches(text, POSITIVE_MARKERS);
  const negativeCount = countMatches(text, NEGATIVE_MARKERS);
  const frustrationCount = countMatches(text, FRUSTRATION_MARKERS);
  const affectionCount = countMatches(text, AFFECTION_ROUGH_MARKERS);
  const humorCount = countMatches(text, HUMOR_MARKERS);
  const hasGreeting = startsWithAny(text, GREETING_MARKERS);

  // Shivya analysis
  const shivyaCount = shivyaTokens.length;
  const affectionShivya = shivyaTokens.filter((s) => s.affectionMarker).length;
  const familyAttackShivya = shivyaTokens.filter((s) => FAMILY_ATTACK_SHIVYA.has(s.word)).length;
  const nonFamilyShivya = shivyaCount - familyAttackShivya;
  const maxShivyaWeight = shivyaTokens.length > 0 ? Math.max(...shivyaTokens.map((s) => s.weight)) : 0;

  // --- Base aggression ---
  let aggression = 0;
  // Only family-attack shivya drive high aggression
  if (familyAttackShivya > 0) aggression += Math.min(familyAttackShivya * 2, 5);
  // All other shivya (including tier-3/4) are cultural vocabulary — mild aggression
  else if (shivyaCount > 0) aggression += Math.min(shivyaCount * 0.5, 2);
  if (frustrationCount > 0) aggression += Math.min(frustrationCount, 2);

  // --- Aggression discounts ---
  // Shivya + affection markers → discount aggression
  if (affectionShivya > 0 && affectionCount > 0) {
    aggression = Math.max(0, aggression - 1.5);
  }

  // Greeting position → cap aggression at 2
  if (hasGreeting) {
    aggression = Math.min(aggression, 2);
  }

  aggression = Math.min(5, Math.max(0, Math.round(aggression * 10) / 10));

  // --- Intensity ---
  let intensity = 0;
  intensity += positiveCount * 0.5;
  intensity += negativeCount * 0.7;
  intensity += frustrationCount * 0.8;
  intensity += shivyaCount * 0.5;
  intensity += affectionCount * 0.3;
  intensity = Math.min(5, Math.max(0, Math.round(intensity * 10) / 10));

  // --- Polarity ---
  let polarity: KolhapuriSentiment["polarity"] = "neutral";
  if (positiveCount > 0 && negativeCount > 0) polarity = "mixed";
  else if (positiveCount > negativeCount) polarity = "positive";
  else if (negativeCount > positiveCount) polarity = "negative";
  else if (frustrationCount > 0) polarity = "negative";

  // --- Social intent ---
  let socialIntent: KolhapuriSentiment["socialIntent"] = "casual";

  if (familyAttackShivya > 0 && affectionCount === 0) {
    // Mother/sister-based shivya without affection → likely attack
    socialIntent = "attack";
  } else if (shivyaCount > 0) {
    // Any non-family shivya (even tier-3/4) → bonding in Kolhapuri context
    socialIntent = "bonding";
  } else if (humorCount > 0) {
    socialIntent = "humor";
  } else if (frustrationCount >= 2) {
    // Long utterance + high aggression → venting
    if (wordCount > 10) {
      socialIntent = "venting";
    } else {
      socialIntent = "frustration";
    }
  } else if (aggression >= 3 && wordCount <= 5) {
    // Short utterance + high aggression → dominance signal
    socialIntent = "dominance";
  }

  // --- Affection marker ---
  // Any non-family shivya signals affection/bonding in Kolhapuri
  const affectionMarker = affectionShivya > 0 || (nonFamilyShivya > 0) || (shivyaCount > 0 && affectionCount > 0);

  // --- Sarcasm probability ---
  let sarcasmProbability = 0;
  // Exaggerated praise + contradicting negative context
  if (positiveCount > 0 && negativeCount > 0) {
    sarcasmProbability = 0.4;
  }
  // Excessive positive markers (लय भारी, एकदम मस्त, etc.) in short text
  if (positiveCount >= 3 && wordCount <= 8) {
    sarcasmProbability = Math.max(sarcasmProbability, 0.5);
  }

  // --- Dominance ---
  let dominance = 0;
  if (aggression >= 3 && wordCount <= 5) dominance = Math.min(5, aggression);
  else if (shivyaCount > 0) dominance = Math.min(3, shivyaCount);

  // --- Confidence ---
  let confidence = 0.5;
  const totalMarkers = positiveCount + negativeCount + frustrationCount + affectionCount + shivyaCount;
  if (totalMarkers >= 3) confidence = 0.8;
  else if (totalMarkers >= 1) confidence = 0.6;

  return {
    polarity,
    intensity,
    aggression,
    socialIntent,
    affectionMarker,
    sarcasmProbability,
    dominance,
    publicSensitivity: false, // Determined by channel context, not text analysis
    confidence,
  };
}
