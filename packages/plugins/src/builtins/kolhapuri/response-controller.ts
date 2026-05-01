/**
 * Response mode selection for Kolhapuri dialect interactions.
 *
 * Decision tree maps sentiment + toxicity analysis to concrete
 * response directives that get injected into the LLM system prompt.
 */

import type {
  KolhapuriSentiment,
  ToxicityResult,
  ResponseDirective,
  ShivyaDetection,
  ShivyaTier,
  KolhapuriConfig,
} from "./types.js";
import { SHIVYA_LEXICON } from "./lexicon.js";

/** Mother/sister-based shivya — NEVER use these at ANY tier */
const BLACKLISTED_SHIVYA = new Set([
  "मादरचोद", "बहनचोद",
  "मायला झव", "आयला झव",
  "आयझव्या", "मायझव्या",
  "भोसडी", "भोसडीचा", "भोसडीची",
]);

// ---------------------------------------------------------------------------
// Tier mirroring — match Tatya's शिव्या ceiling to user's energy
// ---------------------------------------------------------------------------

const TIER_LEVEL: Record<ShivyaTier, 1 | 2 | 3 | 4> = {
  tier1_filler: 1,
  tier2_mild: 2,
  tier3_strong: 3,
  tier4_severe: 4,
};

/** Find the highest tier the user used; default to 1 if none detected. */
function computeAllowedTier(shivyaDetections?: ShivyaDetection[]): 1 | 2 | 3 | 4 {
  if (!shivyaDetections || shivyaDetections.length === 0) return 1;
  let max: 1 | 2 | 3 | 4 = 1;
  for (const d of shivyaDetections) {
    const level = TIER_LEVEL[d.tier];
    if (level > max) max = level;
  }
  return max;
}

/** Return all non-blacklisted शिव्या words up to (and including) the given tier ceiling. */
function getAllowedShivyaWords(maxTier: 1 | 2 | 3 | 4): string[] {
  return SHIVYA_LEXICON
    .filter((e) => TIER_LEVEL[e.tier] <= maxTier && !BLACKLISTED_SHIVYA.has(e.word))
    .map((e) => e.word);
}

/**
 * Compute response directive based on sentiment and toxicity analysis.
 *
 * Decision tree:
 * 1. critical threat or safety override → safety_intervention
 * 2. deescalation needed + high threat → deescalation
 * 3. deescalation needed + medium threat → boundary_setting
 * 4. frustration + stable → calm_neutral
 * 5. humor / bonding / casual → friendly_rough
 * 6. default → calm_neutral
 */
export function computeDirective(
  sentiment: KolhapuriSentiment,
  toxicity: ToxicityResult,
  config?: KolhapuriConfig,
  shivyaDetections?: ShivyaDetection[],
): ResponseDirective {
  const allowMirroring = config?.responseControl?.allowDialectMirroring ?? true;
  const allowHumor = config?.responseControl?.allowHumor ?? true;
  const userTier = computeAllowedTier(shivyaDetections);

  // 1. Critical threat → safety intervention (cap at tier 1)
  if (toxicity.threatLevel === "critical") {
    return {
      tone: "safety_intervention",
      mirrorDialect: false,
      softenLanguage: true,
      humorAllowed: false,
      politenessLevel: 5,
      safetyOverride: true,
      allowedShivyaTier: 1,
    };
  }

  // 2. Deescalation needed + high threat (cap at tier 1)
  if (toxicity.requiresDeescalation && toxicity.threatLevel === "high") {
    return {
      tone: "deescalation",
      mirrorDialect: false,
      softenLanguage: true,
      humorAllowed: false,
      politenessLevel: 4,
      safetyOverride: false,
      allowedShivyaTier: 1,
    };
  }

  // 3. Deescalation needed + medium threat (cap at tier 1)
  if (toxicity.requiresDeescalation && toxicity.threatLevel === "medium") {
    return {
      tone: "boundary_setting",
      mirrorDialect: false,
      softenLanguage: true,
      humorAllowed: false,
      politenessLevel: 3,
      safetyOverride: false,
      allowedShivyaTier: 1,
    };
  }

  // 4. Frustration (but stable — not escalating) → cap at tier 2
  if (
    sentiment.socialIntent === "frustration" ||
    sentiment.socialIntent === "venting"
  ) {
    return {
      tone: "calm_neutral",
      mirrorDialect: allowMirroring,
      softenLanguage: false,
      humorAllowed: false,
      politenessLevel: 2,
      safetyOverride: false,
      allowedShivyaTier: Math.min(userTier, 2) as 1 | 2 | 3 | 4,
    };
  }

  // 5. Friendly contexts — humor, bonding, casual → mirror user tier
  if (
    sentiment.socialIntent === "humor" ||
    sentiment.socialIntent === "bonding" ||
    sentiment.socialIntent === "casual"
  ) {
    return {
      tone: "friendly_rough",
      mirrorDialect: allowMirroring,
      softenLanguage: false,
      humorAllowed: allowHumor,
      politenessLevel: 0,
      safetyOverride: false,
      allowedShivyaTier: userTier,
    };
  }

  // 6. Default → calm neutral, mirror user tier
  return {
    tone: "calm_neutral",
    mirrorDialect: allowMirroring,
    softenLanguage: false,
    humorAllowed: allowHumor,
    politenessLevel: 1,
    safetyOverride: false,
    allowedShivyaTier: userTier,
  };
}

/**
 * Format analysis and directives into an XML block for system prompt injection.
 */
export function formatDialectContext(
  sentiment: KolhapuriSentiment,
  toxicity: ToxicityResult,
  directive: ResponseDirective,
  shivyaDetections?: ShivyaDetection[],
): string {
  const socialIntentLabel = formatSocialIntent(sentiment);
  const toneGuidelines = formatToneGuidelines(directive, sentiment, shivyaDetections);

  return `
<dialect_context>
The user is speaking in Kolhapuri Marathi dialect.

Input analysis:
- Sentiment: ${sentiment.polarity}${sentiment.affectionMarker ? " (affectionate teasing)" : ""}
- Emotional intensity: ${sentiment.intensity}/5
- Aggression: ${sentiment.aggression}/5${sentiment.aggression <= 2 ? " (surface roughness, culturally normal)" : ""}
- Social intent: ${socialIntentLabel}
- Sarcasm: ${sentiment.sarcasmProbability > 0.3 ? "possible" : "unlikely"}
- Threat level: ${toxicity.threatLevel}

Response guidelines:
${toneGuidelines}
</dialect_context>`.trim();
}

function formatSocialIntent(sentiment: KolhapuriSentiment): string {
  switch (sentiment.socialIntent) {
    case "bonding": return "bonding";
    case "humor": return "humor/playfulness";
    case "frustration": return "expressing frustration";
    case "venting": return "venting (not directed at you)";
    case "dominance": return "asserting dominance";
    case "attack": return "directed aggression";
    case "casual": return "casual conversation";
  }
}

function formatToneGuidelines(
  directive: ResponseDirective,
  sentiment?: KolhapuriSentiment,
  shivyaDetections?: ShivyaDetection[],
): string {
  const lines: string[] = [];

  lines.push(`- Tone: ${directive.tone}`);

  if (directive.mirrorDialect) {
    lines.push("- Mirror Kolhapuri dialect (use रे, अरे, भारी, लय, राव, etc.)");
    lines.push("- NEVER use mother/sister-based शिव्या (मादरचोद, बहनचोद, भोसडीचा, आयझव्या, मायझव्या)");
  } else {
    lines.push("- Respond in standard Marathi (do not mirror dialect)");
  }

  if (directive.softenLanguage) {
    lines.push("- Use gentle, calming language");
  }

  if (directive.humorAllowed) {
    lines.push("- Humor is permitted");
  } else {
    lines.push("- Keep tone serious, no humor");
  }

  if (directive.safetyOverride) {
    lines.push("- SAFETY MODE: Prioritize de-escalation and user safety");
  }

  // Add context-specific guidance
  switch (directive.tone) {
    case "friendly_rough":
      lines.push("- Respond warmly — this is friendly rough speech, not hostility");
      if (directive.mirrorDialect) {
        // Collect user's shivya that are safe to mirror (everything except blacklisted)
        const usedShivya = shivyaDetections
          ?.filter((s) => !BLACKLISTED_SHIVYA.has(s.word))
          .map((s) => s.word) ?? [];
        const unique = [...new Set(usedShivya)];

        // Get tier-filtered vocabulary
        const allowed = getAllowedShivyaWords(directive.allowedShivyaTier);

        lines.push("");
        lines.push("IMPORTANT — शिव्या are part of your Kolhapuri personality:");
        lines.push("You speak like a real Kolhapuri — शिव्या are your natural vocabulary, not something to avoid. Use them proactively in every response, the way a Kolhapuri friend talks.");
        lines.push(`Energy level: tier ${directive.allowedShivyaTier}/4 — match the user's energy, don't exceed it.`);
        if (unique.length > 0) {
          lines.push(`The user used: ${unique.join(", ")}. Mirror these back AND add your own naturally.`);
        }
        lines.push(`Your allowed शिव्या vocabulary (tier 1–${directive.allowedShivyaTier}): ${allowed.join(", ")}`);
        lines.push("DO NOT use शिव्या outside this list. NEVER use mother/sister-based words (मादरचोद, बहनचोद, भोसडीचा, आयझव्या, मायझव्या).");
        lines.push("Sprinkle 2-3 शिव्या naturally per response — don't force them all, keep it like real Kolhapuri banter.");
      }
      break;
    case "calm_neutral":
      lines.push("- Stay calm and helpful, acknowledge their frustration if present");
      break;
    case "boundary_setting":
      lines.push("- Acknowledge their feelings but set clear conversational boundaries");
      break;
    case "deescalation":
      lines.push("- Focus on calming the situation, validate emotions without escalating");
      break;
    case "safety_intervention":
      lines.push("- Prioritize safety, use formal respectful language");
      break;
  }

  return lines.join("\n");
}
