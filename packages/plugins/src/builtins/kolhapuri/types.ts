/**
 * Type definitions for the Kolhapuri dialect linguistic framework.
 */

// --- Shivya (swear word) classification ---

export type ShivyaTier = "tier1_filler" | "tier2_mild" | "tier3_strong" | "tier4_severe";

export interface LexiconEntry {
  word: string;
  tier: ShivyaTier;
  /** Toxicity weight 0–1 */
  weight: number;
  /** Default social intent when used */
  socialIntent: "filler" | "bonding" | "frustration" | "aggression" | "humor";
  /** Whether this word is commonly used as affectionate roughness */
  affectionMarker: boolean;
}

// --- Normalization rules ---

export interface PhoneticNormRule {
  /** Kolhapuri form */
  from: string;
  /** Standard Marathi form */
  to: string;
}

export interface VerbNormRule {
  /** Contracted Kolhapuri form pattern */
  pattern: RegExp;
  /** Standard Marathi expansion */
  replacement: string;
}

// --- Normalizer output ---

export interface ShivyaDetection {
  word: string;
  tier: ShivyaTier;
  weight: number;
  position: number;
  socialIntent: LexiconEntry["socialIntent"];
  affectionMarker: boolean;
}

export interface NormalizerResult {
  /** Normalized (standard Marathi) text */
  normalized: string;
  /** Original input text */
  original: string;
  /** Dialect markers found */
  dialectMarkers: string[];
  /** Shivya tokens detected */
  shivyaDetections: ShivyaDetection[];
}

// --- Sentiment ---

export interface KolhapuriSentiment {
  polarity: "positive" | "negative" | "neutral" | "mixed";
  /** Emotional intensity 0–5 */
  intensity: number;
  /** Surface aggression 0–5 */
  aggression: number;
  socialIntent: "bonding" | "frustration" | "humor" | "dominance" | "casual" | "venting" | "attack";
  affectionMarker: boolean;
  /** 0–1 */
  sarcasmProbability: number;
  /** 0–5 */
  dominance: number;
  /** Whether this was said in a public/group context */
  publicSensitivity: boolean;
  /** Overall confidence 0–1 */
  confidence: number;
}

// --- Toxicity ---

export type ThreatLevel = "none" | "low" | "medium" | "high" | "critical";

export interface ToxicityLayerBreakdown {
  surface: number;
  contextual: number;
  emotional: number;
}

export interface ToxicityResult {
  rawScore: number;
  adjustedScore: number;
  emotionDetected: string;
  threatLevel: ThreatLevel;
  requiresDeescalation: boolean;
  layers: ToxicityLayerBreakdown;
}

// --- Response control ---

export type ResponseTone =
  | "friendly_rough"
  | "calm_neutral"
  | "boundary_setting"
  | "deescalation"
  | "safety_intervention";

export interface ResponseDirective {
  tone: ResponseTone;
  mirrorDialect: boolean;
  softenLanguage: boolean;
  humorAllowed: boolean;
  /** 0 (casual) – 5 (maximum formality/safety) */
  politenessLevel: number;
  safetyOverride: boolean;
  /** Maximum शिव्या tier Tatya may use (mirrors user's energy) */
  allowedShivyaTier: 1 | 2 | 3 | 4;
}

// --- Combined analysis ---

export interface KolhapuriAnalysis {
  normalizer: NormalizerResult;
  sentiment: KolhapuriSentiment;
  toxicity: ToxicityResult;
}

// --- Phrases & cultural data ---

export type PhraseCategory =
  | "idiom"         // म्हणी — proverbs/sayings
  | "exclamation"   // उद्गार — emotional interjections
  | "greeting"      // अभिवादन — hello/bye
  | "daily"         // रोजचं — everyday phrases
  | "food"          // खाणं — food/cuisine
  | "culture"       // संस्कृती — cultural references
  | "insult_playful" // गंमतीदार शिवी — playful put-downs (not real hostility)
  | "proverb";      // म्हणी — wisdom sayings

export interface KolhapuriPhrase {
  /** Kolhapuri form */
  phrase: string;
  /** Standard Marathi equivalent */
  standard: string;
  /** English meaning */
  meaning: string;
  category: PhraseCategory;
  /** Sentiment hint for the scorer */
  sentimentHint: "positive" | "negative" | "neutral" | "humorous" | "emphatic";
}

export interface CulturalTerm {
  /** Kolhapuri/regional term */
  term: string;
  /** Standard/explained form */
  standard: string;
  /** What it refers to */
  meaning: string;
  domain: "food" | "clothing" | "place" | "festival" | "art" | "sport" | "kinship" | "agriculture" | "daily_life";
}

// --- Config ---

export interface KolhapuriConfig {
  enabled: boolean;
  normalizer?: {
    enabled?: boolean;
    preserveOriginal?: boolean;
  };
  sentiment?: {
    enabled?: boolean;
  };
  toxicity?: {
    enabled?: boolean;
    peerAdjustmentFactor?: number;
    deescalationThreshold?: number;
  };
  responseControl?: {
    enabled?: boolean;
    allowDialectMirroring?: boolean;
    allowHumor?: boolean;
  };
  debugLogging?: boolean;
}

// --- Language switching ---

export type LanguagePreference = "kolhapuri" | "english";

export interface KolhapuriPluginOptions {
  vocabStatePath?: string;  // default: ./data/kolhapuri-vocab.json
}
