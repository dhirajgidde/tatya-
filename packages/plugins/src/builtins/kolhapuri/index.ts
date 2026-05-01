/**
 * Kolhapuri Dialect Linguistic Framework — Plugin.
 *
 * Provides input-side dialect processing across ALL channels:
 * - Normalizes Kolhapuri Marathi → standard Marathi for LLM comprehension
 * - Scores dialect-aware sentiment (rough != hostile)
 * - Recalibrates toxicity for cultural roughness
 * - Injects response directives into LLM system prompt
 * - Active vocabulary injection — rotates phrases/idioms into system prompt
 * - Language switching — per-session English ↔ Kolhapuri toggle
 *
 * Works with the existing kolhapuri-preprocessor.ts on the OUTPUT side
 * (standard Marathi → Kolhapuri for TTS).
 */

import { Cron } from "croner";
import type { PluginDefinition, PluginContext } from "@tatya/core";
import type {
  KolhapuriAnalysis,
  KolhapuriConfig,
  KolhapuriPluginOptions,
  LanguagePreference,
} from "./types.js";
import { containsDevanagari, detectKolhapuriMarkers } from "./detector.js";
import { normalize } from "./normalizer.js";
import { scoreSentiment } from "./sentiment.js";
import { assessToxicity } from "./toxicity.js";
import { computeDirective, formatDialectContext } from "./response-controller.js";
import { VocabularyManager } from "./vocabulary.js";

// ---------------------------------------------------------------------------
// Language switch detection
// ---------------------------------------------------------------------------

function detectEnglishSwitch(text: string): boolean {
  return [
    /\bchat in english\b/i, /\bspeak (?:in )?english\b/i,
    /\benglish (?:please|plz|pls)\b/i, /\bswitch to english\b/i,
    /\benglish m(?:ein|e) bol/i, /\benglish madh(?:e|ye) bol/i,
    /इंग्लिश(?:मध्ये| मध्ये| मधी) बोल/, /इंग्रजीत बोल/,
  ].some((p) => p.test(text));
}

function detectKolhapuriSwitch(text: string): boolean {
  return [
    /कोल्हापुरी(?:त| मध्ये| मधी) बोल/, /मराठीत बोल/,
    /\bswitch to (?:kolhapuri|marathi)\b/i, /\bchat in (?:kolhapuri|marathi)\b/i,
    /\bspeak (?:in )?(?:kolhapuri|marathi)\b/i, /\b(?:kolhapuri|marathi) (?:please|plz)\b/i,
  ].some((p) => p.test(text));
}

// ---------------------------------------------------------------------------
// Plugin factory
// ---------------------------------------------------------------------------

export function createKolhapuriPlugin(options?: KolhapuriPluginOptions): PluginDefinition {
  // Cross-hook state: store analysis from message_received for before_llm
  const analysisMap = new Map<string, KolhapuriAnalysis>();
  const languagePrefs = new Map<string, LanguagePreference>();

  return {
    id: "tatya-kolhapuri",
    name: "Kolhapuri Dialect Framework",

    async activate(ctx: PluginContext) {
      const config = (ctx.config as unknown as Record<string, unknown>).kolhapuri as KolhapuriConfig | undefined;

      if (!config?.enabled) {
        ctx.logger.info("Kolhapuri dialect framework disabled");
        return;
      }

      const debug = config.debugLogging ?? false;
      ctx.logger.info("Kolhapuri dialect framework enabled");

      // ---------------------------------------------------------------
      // Vocabulary manager — active vocabulary rotation
      // ---------------------------------------------------------------
      const vocabStatePath = options?.vocabStatePath ?? "./data/kolhapuri-vocab.json";
      const vocabManager = new VocabularyManager(vocabStatePath);

      // Rotate on startup if stale (or first run)
      if (vocabManager.needsRotation()) {
        const result = vocabManager.rotate();
        ctx.logger.info(
          { added: result.added.length, retired: result.retired.length },
          "Vocabulary rotated on startup",
        );
      }

      // Schedule rotation every 2 hours
      const vocabCron = new Cron("0 */2 * * *", () => {
        const result = vocabManager.rotate();
        ctx.logger.info(
          { added: result.added.length, retired: result.retired.length },
          "Vocabulary rotated",
        );
      });

      if (debug) {
        const active = vocabManager.getActiveVocabulary();
        ctx.logger.debug(
          { count: active.length, sample: active.slice(0, 3).map((e) => e.text) },
          "Active vocabulary loaded",
        );
      }

      // -------------------------------------------------------------------
      // Hook: message_received
      // Language detection + normalize input + score sentiment + assess toxicity
      // -------------------------------------------------------------------
      ctx.registerHook("message_received", async (data) => {
        const { msg } = data as { msg: { text?: string; channelId: string; from: string } };

        if (!msg?.text) return data;

        // Language switch detection (runs on ALL text, before Devanagari check)
        const sessionKey = `${msg.channelId}:${msg.from}`;
        if (detectEnglishSwitch(msg.text)) {
          languagePrefs.set(sessionKey, "english");
          if (debug) ctx.logger.debug({ sessionKey }, "Language switched to English");
        } else if (detectKolhapuriSwitch(msg.text)) {
          languagePrefs.set(sessionKey, "kolhapuri");
          if (debug) ctx.logger.debug({ sessionKey }, "Language switched to Kolhapuri");
        }

        // Fast gate: skip non-Devanagari text
        if (!containsDevanagari(msg.text)) return data;

        // Detect Kolhapuri markers
        const detection = detectKolhapuriMarkers(msg.text);
        if (!detection.isLikelyKolhapuri) return data;

        if (debug) {
          ctx.logger.debug({ markers: detection.markerCount }, "Kolhapuri dialect detected");
        }

        // Stage 1: Normalize
        const normResult = normalize(msg.text);

        if (debug) {
          ctx.logger.debug({
            original: normResult.original,
            normalized: normResult.normalized,
            dialectMarkers: normResult.dialectMarkers,
            shivya: normResult.shivyaDetections.map((s) => `${s.word}(${s.tier})`),
          }, "Normalization result");
        }

        // Stage 2: Sentiment scoring (on ORIGINAL text)
        const sentiment = (config.sentiment?.enabled !== false)
          ? scoreSentiment(msg.text, normResult.shivyaDetections)
          : scoreSentiment(msg.text, []); // Minimal scoring without shivya

        if (debug) {
          ctx.logger.debug({
            polarity: sentiment.polarity,
            aggression: sentiment.aggression,
            socialIntent: sentiment.socialIntent,
            affection: sentiment.affectionMarker,
          }, "Sentiment analysis");
        }

        // Stage 3: Toxicity assessment (on ORIGINAL text)
        const toxicity = (config.toxicity?.enabled !== false)
          ? assessToxicity(msg.text, normResult.shivyaDetections, config)
          : assessToxicity(msg.text, [], config);

        if (debug) {
          ctx.logger.debug({
            raw: toxicity.rawScore.toFixed(3),
            adjusted: toxicity.adjustedScore.toFixed(3),
            threat: toxicity.threatLevel,
            deescalate: toxicity.requiresDeescalation,
          }, "Toxicity assessment");
        }

        // Store analysis for before_llm hook
        const key = `${msg.channelId}:${msg.from}`;
        analysisMap.set(key, {
          normalizer: normResult,
          sentiment,
          toxicity,
        });

        // Replace text with normalized version for LLM
        if (config.normalizer?.enabled !== false) {
          msg.text = normResult.normalized;
        }

        return data;
      });

      // -------------------------------------------------------------------
      // Hook: before_llm
      // Retrieve analysis and inject response directives + vocabulary
      // -------------------------------------------------------------------
      ctx.registerHook("before_llm", async (data) => {
        if (config.responseControl?.enabled === false) return data;

        const { messages, systemPrompt } = data as {
          messages: Array<{ role: string; content: string }>;
          systemPrompt: string;
        };

        // Find the last user message to extract channel:from key
        const lastUserMsg = [...messages].reverse().find((m) => m.role === "user");
        if (!lastUserMsg) return data;

        // Try to find matching analysis — iterate map entries
        // The key format is channelId:from, but we don't have that in messages.
        // Use the most recent analysis entry instead.
        let analysis: KolhapuriAnalysis | undefined;
        let matchedKey: string | undefined;

        // Get most recent entry (there should typically be only one pending)
        for (const [key, value] of analysisMap) {
          analysis = value;
          matchedKey = key;
          break; // Take first (most recent set)
        }

        // Determine language preference for this session
        const langPref: LanguagePreference = matchedKey
          ? (languagePrefs.get(matchedKey) ?? "kolhapuri")
          : "kolhapuri";

        let updatedPrompt = systemPrompt;

        if (langPref === "english") {
          // English mode — override IDENTITY.md's Kolhapuri instruction
          updatedPrompt += "\n\n<language_mode>\nThe user has requested English. Respond entirely in English. Maintain your personality but communicate in English.\n</language_mode>";
          // Clean up analysis if present (skip dialect context)
          if (matchedKey) analysisMap.delete(matchedKey);
        } else {
          // Kolhapuri mode — inject active vocabulary
          const vocabBlock = vocabManager.formatForPrompt();
          if (vocabBlock) {
            updatedPrompt += "\n\n" + vocabBlock;
          }

          // Inject dialect context from analysis (existing behavior)
          if (analysis && matchedKey) {
            const directive = computeDirective(analysis.sentiment, analysis.toxicity, config, analysis.normalizer.shivyaDetections);

            if (debug) {
              ctx.logger.debug({
                tone: directive.tone,
                mirror: directive.mirrorDialect,
                humor: directive.humorAllowed,
                politeness: directive.politenessLevel,
                shivyaTier: directive.allowedShivyaTier,
              }, "Response directive");
            }

            const dialectContext = formatDialectContext(
              analysis.sentiment,
              analysis.toxicity,
              directive,
              analysis.normalizer.shivyaDetections,
            );

            updatedPrompt += "\n\n" + dialectContext;

            // Clean up — consumed
            analysisMap.delete(matchedKey);
          }
        }

        return {
          ...(data as object),
          systemPrompt: updatedPrompt,
        };
      });
    },
  };
}
