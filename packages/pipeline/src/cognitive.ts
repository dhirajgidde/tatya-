/**
 * Cognitive Dispatch — wrapper around dispatch() with perception and episodes.
 *
 * Phase 0: Fast-paths to dispatch() when cognitive is disabled.
 * Phase 1: Runs heuristic perception, injects perception hints.
 * Phase 2: Manages episodic memory (create/accumulate/close episodes),
 *          injects recent episode context into system prompt.
 */

import type { InboundMessage } from "@tatya/core";
import { createLogger, deriveSessionKey } from "@tatya/core";
import { dispatch, type PipelineServices, type PipelineResult } from "./dispatch.js";
import { createWorkingMemory } from "./working-memory.js";
import { perceive, extractGoalSignals, extractKnowledgeEntities, type PerceptionResult, type KnowledgeEntitySignal } from "./perception.js";
import type { Episode, EpisodeManager, Goal, GoalStore, KnowledgeStore, LearningStore, ProcedureStore, KnowledgeEntity, MetricsStore, WorldModelStore } from "@tatya/memory";
import {
  estimateConfidence,
  buildConfidenceHint,
  detectErrors,
  adaptStyle,
  buildStyleContext,
  reflectOnCycle,
  type ConfidenceSignals,
} from "./metacognition.js";
import { updateWorldModel, buildWorldModelContext } from "./world-model.js";

const log = createLogger("cognitive");

/**
 * Build a lightweight system prompt hint from perception results.
 * Only emitted when there's something actionable (urgency/frustration/correction).
 * Typically ~20-40 tokens when triggered, 0 otherwise.
 */
function buildPerceptionHint(p: PerceptionResult): string {
  const hints: string[] = [];

  if (p.urgency > 0.7) hints.push("This message appears urgent. Prioritize a direct, actionable response.");
  if (p.sentiment === "frustrated") hints.push("The user seems frustrated. Be especially clear, concise, and helpful.");
  if (p.sentiment === "excited") hints.push("The user is enthusiastic.");
  if (p.referenceType === "correction") hints.push("The user is correcting a previous response. Pay close attention to what they want changed.");
  if (p.referenceType === "elaboration") hints.push("The user is adding to their previous request.");

  if (hints.length === 0) return "";
  return `\n\n<perception_hint>\n${hints.join(" ")}\n</perception_hint>`;
}

/**
 * Format a unix-second timestamp as a human-readable relative time.
 */
function formatTimeAgo(unixSeconds: number): string {
  const diffMs = Date.now() - unixSeconds * 1000;
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

/**
 * Build episode context for the system prompt.
 * Shows recent closed episodes + current active episode.
 * Typically ~50 tokens for 2-3 episodes.
 */
function buildEpisodeContext(recentEpisodes: Episode[], activeEpisode: Episode | undefined, episodeManager: EpisodeManager): string {
  const lines: string[] = [];

  // Recent closed episodes (skip the active one)
  for (const ep of recentEpisodes) {
    if (activeEpisode && ep.id === activeEpisode.id) continue;
    if (!ep.endedAt) continue; // only closed episodes
    const ago = formatTimeAgo(ep.startedAt);
    const msgCount = episodeManager.messageCount(ep);
    const title = ep.summary || "(untitled)";
    const outcome = ep.outcome ? `, ${ep.outcome}` : "";
    lines.push(`- ${ago}: "${title}" (${msgCount} messages${outcome})`);
    if (lines.length >= 3) break;
  }

  if (activeEpisode) {
    const msgCount = episodeManager.messageCount(activeEpisode);
    const started = formatTimeAgo(activeEpisode.startedAt);
    lines.push(`- Current: started ${started}, ${msgCount} messages so far`);
  }

  if (lines.length === 0) return "";
  return `\n\n<recent_episodes>\n${lines.join("\n")}\n</recent_episodes>`;
}

/** Stale threshold for session goals: 30 minutes in seconds. */
const STALE_GOAL_THRESHOLD_S = 30 * 60;

// --- Phase 4: Learning + Knowledge Context Builders ---

/**
 * Build learning context from preferences for the system prompt.
 * Max 3 preferences, ~40-60 tokens.
 */
function buildLearningContext(preferences: Array<{ description: string; confidence: number }>): string {
  if (preferences.length === 0) return "";

  const lines: string[] = [];
  for (const p of preferences.slice(0, 3)) {
    lines.push(`- ${p.description} (confidence: ${p.confidence.toFixed(1)})`);
  }

  return `\n\n<learned_preferences>\n${lines.join("\n")}\n</learned_preferences>`;
}

/**
 * Build knowledge context from known entities and their relations.
 * Max 3 entities with up to 3 relations each, ~50-80 tokens.
 */
function buildKnowledgeContext(
  entities: KnowledgeEntity[],
  getRelations: (entityId: string) => Array<{ relationType: string; targetName: string }>,
): string {
  if (entities.length === 0) return "";

  const lines: string[] = [];
  for (const e of entities.slice(0, 3)) {
    const rels = getRelations(e.id);
    const relParts = rels.slice(0, 3).map(r => `${r.relationType} "${r.targetName}"`);
    const relStr = relParts.length > 0 ? `: ${relParts.join(", ")}` : "";
    lines.push(`- "${e.name}" (${e.type})${relStr}`);
  }

  return `\n\n<known_facts>\n${lines.join("\n")}\n</known_facts>`;
}

// --- Phase 4: Post-cycle heuristic patterns ---

const PREFERENCE_RE = /\b(?:i\s+prefer|i\s+like|always\s+use|don'?t\s+use|never\s+use|i\s+want|i\s+need)\s+(.{3,60})/i;
/** Map session key → previous cycle ID for retroactive satisfaction updates (Phase 5). */
const lastCycleIds = new Map<string, string>();

const RELATION_USES_RE = /(.{2,30})\s+(?:uses?|using)\s+(.{2,30})/i;
const RELATION_PREFERS_RE = /(.{2,30})\s+(?:prefers?|preferring)\s+(.{2,30})/i;
const RELATION_WORKS_ON_RE = /(.{2,30})\s+(?:works?\s+on|working\s+on)\s+(.{2,30})/i;
const RELATION_IS_IN_RE = /(.{2,30})\s+(?:is\s+in|located\s+in)\s+(.{2,30})/i;

/**
 * Build goal context for the system prompt.
 * Shows active goals sorted by priority, typically ~60-120 tokens for 1-3 goals.
 */
function buildGoalContext(goals: Goal[]): string {
  if (goals.length === 0) return "";

  const lines: string[] = [];
  for (const g of goals) {
    const level = g.priority >= 0.7 ? "HIGH" : g.priority >= 0.4 ? "MED" : "LOW";
    const status = g.type === "immediate" ? "immediate" : `ongoing, ${Math.round(g.progress * 100)}% complete`;
    const desc = g.description.length > 80 ? g.description.slice(0, 80) + "…" : g.description;
    lines.push(`- [${level}] "${desc}" (${status})`);
    if (lines.length >= 3) break;
  }

  return `\n\n<active_goals>\nYou are tracking these goals for this user. Consider them when responding.\n${lines.join("\n")}\n</active_goals>`;
}

/**
 * Check if a new goal description substantially overlaps with an existing goal.
 * Uses simple word-overlap heuristic (>50% shared significant words).
 */
function goalOverlaps(existing: Goal, newDescription: string): boolean {
  const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).filter(w => w.length > 2);
  const existingWords = new Set(normalize(existing.description));
  const newWords = normalize(newDescription);
  if (newWords.length === 0) return false;
  const overlap = newWords.filter(w => existingWords.has(w)).length;
  return overlap / newWords.length > 0.5;
}

export async function cognitiveDispatch(
  msg: InboundMessage,
  services: PipelineServices,
  onTyping?: () => void,
  onPartial?: (chunk: string) => void,
): Promise<PipelineResult> {
  const { config } = services;

  // Fast path: cognitive disabled (default) → call dispatch() directly
  if (!config.cognitive?.enabled) {
    return dispatch(msg, services, onTyping, onPartial);
  }

  // --- Cognitive cycle ---
  const sessionKey = deriveSessionKey(msg.channelId, msg.from);
  const session = services.sessionStore.getOrCreate(sessionKey, msg.channelId, msg.from, msg.fromName);

  // Phase 1: Perception
  let perception: PerceptionResult | undefined;
  if (config.cognitive.perception !== false) {
    perception = perceive(msg);
    log.debug(
      {
        intent: perception.intent,
        sentiment: perception.sentiment,
        urgency: perception.urgency,
        entities: perception.entities.length,
        referenceType: perception.referenceType,
      },
      "Perception complete",
    );

    if (perception.urgency > 0.7) {
      log.info({ from: msg.from, channel: msg.channelId, urgency: perception.urgency }, "High urgency message detected");
    }
  }

  const wm = createWorkingMemory(msg, session, sessionKey, perception);
  log.debug({ cycleId: wm.meta.cycleId, from: msg.from, channel: msg.channelId }, "Cognitive cycle started");

  // Phase 2: Episode management
  const episodeManager = services.episodeManager;
  let activeEpisode: Episode | undefined;
  let episodeContextStr = "";

  if (config.cognitive.episodicMemory !== false && episodeManager) {
    // Check if we need a new episode (time gap or greeting after conversation)
    const needsNew = episodeManager.shouldStartNewEpisode(sessionKey);
    const isGreetingShift = perception?.intent === "social"
      && !needsNew
      && (episodeManager.getActive(sessionKey)?.events.length ?? 0) > 2;

    if (needsNew || isGreetingShift) {
      // Close the previous episode if it exists
      const prev = episodeManager.getActive(sessionKey);
      if (prev) {
        episodeManager.close(prev.id, undefined, "completed");
        log.debug({ episodeId: prev.id, events: prev.events.length }, "Episode closed");
      }

      // Create new episode
      activeEpisode = episodeManager.create(sessionKey, msg.channelId, msg.from);
      log.debug({ episodeId: activeEpisode.id }, "New episode started");
    } else {
      activeEpisode = episodeManager.getActive(sessionKey);
    }

    // Add user message event to current episode
    if (activeEpisode) {
      episodeManager.addEvent(activeEpisode.id, {
        timestamp: Date.now(),
        type: "user_message",
        content: msg.text,
      });
    }

    // Build episode context from recent episodes
    const recentEpisodes = episodeManager.recent(sessionKey, 5);
    episodeContextStr = buildEpisodeContext(recentEpisodes, activeEpisode, episodeManager);
  }

  // Phase 3: Goal management
  const goalStore = services.goalStore;
  let goalContextStr = "";
  let activeGoalId: string | undefined;    // track which goal this message maps to
  let activeGoalType: string | undefined;

  if (config.cognitive.goals !== false && goalStore && perception) {
    const nowS = Math.floor(Date.now() / 1000);

    // Load active goals and abandon stale session goals
    const activeGoals = goalStore.getActive(sessionKey);
    for (const g of activeGoals) {
      if (g.type === "session" && (nowS - g.updatedAt) > STALE_GOAL_THRESHOLD_S) {
        goalStore.abandon(g.id);
        log.debug({ goalId: g.id, description: g.description }, "Abandoned stale session goal");
      }
    }

    // Re-fetch after abandonment
    const currentGoals = goalStore.getActive(sessionKey);

    // Extract goal signal from current message
    const goalSignal = extractGoalSignals(msg.text, perception);

    if (goalSignal.shouldCreate) {
      // Check for continuation → reuse existing session goal
      if (perception.intent === "continuation" && currentGoals.length > 0) {
        const sessionGoal = currentGoals.find(g => g.type === "session");
        if (sessionGoal) {
          activeGoalId = sessionGoal.id;
          activeGoalType = sessionGoal.type;
          goalStore.update(sessionGoal.id, {}); // touch updated_at
          log.debug({ goalId: sessionGoal.id }, "Continuing existing session goal");
        }
      }

      // Create new goal if not continuing an existing one
      if (!activeGoalId) {
        // Check for overlap with existing goals
        const overlapping = currentGoals.find(g => goalOverlaps(g, goalSignal.description));
        if (overlapping) {
          activeGoalId = overlapping.id;
          activeGoalType = overlapping.type;
          goalStore.update(overlapping.id, {}); // touch updated_at
          log.debug({ goalId: overlapping.id }, "Matched existing goal by overlap");
        } else {
          const goal = goalStore.create({
            type: goalSignal.type,
            description: goalSignal.description,
            priority: goalSignal.priority,
            sessionKey,
            channelId: msg.channelId,
          });
          activeGoalId = goal.id;
          activeGoalType = goal.type;
          log.debug({ goalId: goal.id, type: goal.type, priority: goal.priority }, "Created new goal");
        }
      }
    } else if (perception.intent === "continuation" && currentGoals.length > 0) {
      // Continuation without explicit goal signal — reuse most recent session goal
      const sessionGoal = currentGoals.find(g => g.type === "session");
      if (sessionGoal) {
        activeGoalId = sessionGoal.id;
        activeGoalType = sessionGoal.type;
        goalStore.update(sessionGoal.id, {}); // touch updated_at
      }
    }

    // Build goal context from all active goals (sorted by priority desc)
    const goalsForContext = goalStore.getActive(sessionKey);
    goalsForContext.sort((a, b) => b.priority - a.priority);
    goalContextStr = buildGoalContext(goalsForContext);
  }

  // Phase 4a: Learning context (pre-dispatch)
  const learningStore = services.learningStore;
  let learningContextStr = "";

  if (config.cognitive.learning !== false && learningStore) {
    try {
      const preferences = learningStore.getPreferences(sessionKey)
        .filter(p => p.confidence > 0.6);
      if (preferences.length > 0) {
        learningContextStr = buildLearningContext(
          preferences.map(p => ({ description: p.description, confidence: p.confidence })),
        );
      }
    } catch (err) {
      log.warn({ err }, "Failed to load learning preferences");
    }
  }

  // Phase 4b: Knowledge context (pre-dispatch)
  const knowledgeStore = services.knowledgeStore;
  let knowledgeContextStr = "";
  let extractedEntities: KnowledgeEntitySignal[] = [];

  if (config.cognitive.knowledgeGraph !== false && knowledgeStore && perception) {
    try {
      extractedEntities = extractKnowledgeEntities(msg.text, perception.entities);

      // Look up extracted entities in knowledge store
      const foundEntities: KnowledgeEntity[] = [];
      for (const signal of extractedEntities) {
        const matches = knowledgeStore.findByName(signal.name);
        if (matches.length > 0) {
          foundEntities.push(matches[0]);
        }
        if (foundEntities.length >= 3) break;
      }

      if (foundEntities.length > 0) {
        knowledgeContextStr = buildKnowledgeContext(foundEntities, (entityId) => {
          const relations = knowledgeStore.getRelationsFor(entityId);
          return relations.map(r => {
            // Resolve target entity name
            const targetId = r.sourceEntityId === entityId ? r.targetEntityId : r.sourceEntityId;
            const target = knowledgeStore.getEntity(targetId);
            return {
              relationType: r.relationType,
              targetName: target?.name ?? targetId,
            };
          });
        });
      }
    } catch (err) {
      log.warn({ err }, "Failed to build knowledge context");
    }
  }

  // Phase 5a: Confidence estimation (pre-dispatch)
  const metricsStore = services.metricsStore;
  let confidence = 0.5;
  let metacognitionContextStr = "";

  if (config.cognitive.metacognition !== false && metricsStore) {
    try {
      // Count knowledge hits from Phase 4b
      const knowledgeHitCount = extractedEntities.length > 0 && knowledgeStore
        ? extractedEntities.filter(signal => knowledgeStore.findByName(signal.name).length > 0).length
        : 0;

      // Check for matching procedure
      const procedureStore = services.procedureStore;
      let hasMatchingProcedure = false;
      let procedureReliability: number | undefined;
      if (procedureStore && msg.text.length <= 100) {
        const matchedProcs = procedureStore.findByTrigger(msg.text);
        if (matchedProcs.length > 0) {
          hasMatchingProcedure = true;
          const best = matchedProcs[0];
          const total = best.successCount + best.failureCount;
          procedureReliability = total > 0 ? best.successCount / total : undefined;
        }
      }

      // Get recent error rate from metrics
      const averages = metricsStore.getAverages(sessionKey, 1800);
      const recentMetrics = averages.totalCycles > 0 ? metricsStore.getRecent(sessionKey, 10) : [];
      const recentErrorRate = recentMetrics.length > 0
        ? recentMetrics.filter(m => {
            const ctx = m.context as Record<string, unknown>;
            const errors = ctx.errors as unknown[];
            return Array.isArray(errors) && errors.length > 0;
          }).length / recentMetrics.length
        : 0;

      const signals: ConfidenceSignals = {
        memoryRecallCount: 0, // not yet available pre-dispatch; use knowledgeHitCount as proxy
        knowledgeHitCount,
        hasMatchingProcedure,
        procedureReliability,
        perception: perception
          ? { intent: perception.intent, sentiment: perception.sentiment, urgency: perception.urgency, referenceType: perception.referenceType }
          : { intent: "query", sentiment: "neutral", urgency: 0.3, referenceType: "none" },
        recentErrorRate,
      };

      confidence = estimateConfidence(signals);
      metacognitionContextStr = buildConfidenceHint(confidence);

      log.debug({ confidence, knowledgeHitCount, hasMatchingProcedure, recentErrorRate }, "Confidence estimated");
    } catch (err) {
      log.warn({ err }, "Failed to estimate confidence");
    }
  }

  // Phase 5b: Style adaptation (pre-dispatch)
  let socialContextStr = "";

  if (config.cognitive.socialIntelligence !== false && perception) {
    try {
      let recentErrorCount = 0;
      if (metricsStore) {
        const recentMetrics = metricsStore.getRecent(sessionKey, 5);
        recentErrorCount = recentMetrics.filter(m => {
          const ctx = m.context as Record<string, unknown>;
          const errors = ctx.errors as unknown[];
          return Array.isArray(errors) && errors.length > 0;
        }).length;
      }

      const style = adaptStyle({
        sentiment: perception.sentiment,
        intent: perception.intent,
        urgency: perception.urgency,
        channelId: msg.channelId,
        recentErrorCount,
      });

      socialContextStr = buildStyleContext(style);

      if (socialContextStr) {
        log.debug({ verbosity: style.verbosity, formality: style.formality }, "Style adapted");
      }
    } catch (err) {
      log.warn({ err }, "Failed to adapt style");
    }
  }

  // Phase 5e (part 1): Retroactive satisfaction update from current message
  if (metricsStore && perception) {
    try {
      const prevCycleId = lastCycleIds.get(sessionKey);
      if (prevCycleId) {
        if (perception.intent === "feedback" && perception.sentiment === "positive") {
          metricsStore.updateSatisfaction(prevCycleId, 0.8);
          log.debug({ prevCycleId }, "Updated previous cycle satisfaction to 0.8 (positive feedback)");
        } else if (
          perception.intent === "feedback" && (perception.sentiment === "negative" || perception.sentiment === "frustrated")
        ) {
          metricsStore.updateSatisfaction(prevCycleId, 0.2);
          log.debug({ prevCycleId }, "Updated previous cycle satisfaction to 0.2 (negative feedback)");
        } else if (perception.referenceType === "correction") {
          metricsStore.updateSatisfaction(prevCycleId, 0.2);
          log.debug({ prevCycleId }, "Updated previous cycle satisfaction to 0.2 (correction)");
        }
      }
    } catch (err) {
      log.warn({ err }, "Failed to update retroactive satisfaction");
    }
  }

  // Phase 6a: World model context (pre-dispatch)
  const worldModelStore = services.worldModelStore;
  let worldModelContextStr = "";

  if (config.cognitive.worldModel !== false && worldModelStore) {
    try {
      const currentWorldState = worldModelStore.get(sessionKey);
      worldModelContextStr = buildWorldModelContext(currentWorldState);
    } catch (err) {
      log.warn({ err }, "Failed to build world model context");
    }
  }

  // Build enriched services
  let effectiveServices = services;
  const overrides: Partial<PipelineServices> = {};

  if (perception) {
    const hint = buildPerceptionHint(perception);
    if (hint) overrides.perceptionContext = hint;
  }
  if (episodeContextStr) {
    overrides.episodeContext = episodeContextStr;
  }
  if (goalContextStr) {
    overrides.goalContext = goalContextStr;
  }
  if (knowledgeContextStr) {
    overrides.knowledgeContext = knowledgeContextStr;
  }
  if (learningContextStr) {
    overrides.learningContext = learningContextStr;
  }
  if (metacognitionContextStr) {
    overrides.metacognitionContext = metacognitionContextStr;
  }
  if (socialContextStr) {
    overrides.socialContext = socialContextStr;
  }
  if (worldModelContextStr) {
    overrides.worldModelContext = worldModelContextStr;
  }

  if (Object.keys(overrides).length > 0) {
    effectiveServices = { ...services, ...overrides };
  }

  // Delegate to dispatch()
  const result = await dispatch(msg, effectiveServices, onTyping, onPartial);

  // Post-cycle: add assistant response event to episode
  if (activeEpisode && episodeManager) {
    episodeManager.addEvent(activeEpisode.id, {
      timestamp: Date.now(),
      type: "assistant_response",
      content: result.reply,
    });
  }

  // Post-cycle: update goal progress
  if (activeGoalId && goalStore) {
    if (activeGoalType === "immediate") {
      goalStore.complete(activeGoalId);
      log.debug({ goalId: activeGoalId }, "Completed immediate goal");
    } else if (activeGoalType === "session") {
      const goal = goalStore.get(activeGoalId);
      if (goal) {
        // Check sub-goal completion ratio, or increment by 0.1
        const children = goalStore.getChildren(activeGoalId);
        let newProgress: number;
        if (children.length > 0) {
          const completed = children.filter(c => c.status === "completed").length;
          newProgress = completed / children.length;
        } else {
          newProgress = Math.min(1.0, goal.progress + 0.1);
        }
        goalStore.update(activeGoalId, { progress: newProgress });
        log.debug({ goalId: activeGoalId, progress: newProgress }, "Updated session goal progress");
      }
    }
  }

  // Phase 4c: Feedback/preference learning (post-cycle)
  if (config.cognitive.learning !== false && learningStore && perception) {
    try {
      // Detect feedback from perception
      if (perception.intent === "feedback") {
        if (perception.sentiment === "positive") {
          learningStore.record({
            type: "feedback",
            sessionKey,
            description: "User praised response",
            lesson: "User praised response",
            confidence: 0.7,
            context: { sentiment: perception.sentiment },
          });
        } else if (perception.sentiment === "negative" || perception.sentiment === "frustrated") {
          learningStore.record({
            type: "feedback",
            sessionKey,
            description: "User disliked response",
            lesson: "User disliked response",
            confidence: 0.7,
            context: { sentiment: perception.sentiment },
          });
        }
      }

      // Detect corrections
      if (perception.referenceType === "correction") {
        const lesson = msg.text.length > 200 ? msg.text.slice(0, 200) + "…" : msg.text;
        learningStore.record({
          type: "correction",
          sessionKey,
          description: lesson,
          lesson,
          confidence: 0.8,
        });
      }

      // Detect preferences via regex
      const prefMatch = msg.text.match(PREFERENCE_RE);
      if (prefMatch) {
        learningStore.record({
          type: "preference",
          sessionKey,
          description: prefMatch[0].trim(),
          confidence: 0.7,
        });
      }
    } catch (err) {
      log.warn({ err }, "Failed to record learning event");
    }
  }

  // Phase 4d: Knowledge extraction (post-cycle)
  if (config.cognitive.knowledgeGraph !== false && knowledgeStore) {
    try {
      // Upsert extracted entities
      const upsertedEntities: KnowledgeEntity[] = [];
      for (const signal of extractedEntities) {
        const entity = knowledgeStore.upsertEntity({
          name: signal.name,
          type: signal.type,
          sourceSession: sessionKey,
        });
        upsertedEntities.push(entity);
      }

      // Co-occurrence relations: if 2+ entities in same message, create "co_mentioned" relation
      if (upsertedEntities.length >= 2) {
        for (let i = 0; i < upsertedEntities.length - 1 && i < 2; i++) {
          for (let j = i + 1; j < upsertedEntities.length && j < 3; j++) {
            knowledgeStore.upsertRelation({
              sourceEntityId: upsertedEntities[i].id,
              targetEntityId: upsertedEntities[j].id,
              relationType: "co_mentioned",
              confidence: 0.4,
            });
          }
        }
      }

      // Detect explicit relations via regex
      const relationPatterns: Array<{ re: RegExp; type: string }> = [
        { re: RELATION_USES_RE, type: "uses" },
        { re: RELATION_PREFERS_RE, type: "prefers" },
        { re: RELATION_WORKS_ON_RE, type: "works_on" },
        { re: RELATION_IS_IN_RE, type: "located_in" },
      ];

      for (const { re, type } of relationPatterns) {
        const match = msg.text.match(re);
        if (match) {
          const sourceName = match[1].trim();
          const targetName = match[2].trim();
          // Find or create entities for the relation
          const sourceResults = knowledgeStore.findByName(sourceName);
          const targetResults = knowledgeStore.findByName(targetName);
          if (sourceResults.length > 0 && targetResults.length > 0) {
            knowledgeStore.upsertRelation({
              sourceEntityId: sourceResults[0].id,
              targetEntityId: targetResults[0].id,
              relationType: type,
              confidence: 0.6,
            });
          }
        }
      }
    } catch (err) {
      log.warn({ err }, "Failed to extract knowledge");
    }
  }

  // Phase 4e: Procedure recording (post-cycle)
  const procedureStore = services.procedureStore;
  if (config.cognitive.learning !== false && procedureStore && result.toolCallSequence && result.toolCallSequence.length >= 2) {
    try {
      const steps = result.toolCallSequence.map(tc => ({
        toolName: tc.name,
        isError: tc.isError,
      }));

      // Generate procedure name from goal description or first tool
      const procName = activeGoalId && goalStore
        ? (goalStore.get(activeGoalId)?.description.slice(0, 60) ?? steps[0].toolName)
        : steps.map(s => s.toolName).join(" → ");

      const existing = procedureStore.findByName(procName);
      if (existing) {
        // Same procedure — record success/failure
        const hasError = steps.some(s => s.isError);
        const elapsed = Date.now() - wm.meta.startedAt;
        if (hasError) {
          procedureStore.recordFailure(existing.id);
        } else {
          procedureStore.recordSuccess(existing.id, elapsed);
        }
        log.debug({ procedureId: existing.id, success: !hasError }, "Updated existing procedure");
      } else {
        const elapsed = Date.now() - wm.meta.startedAt;
        procedureStore.record({
          name: procName,
          steps,
          triggerPattern: msg.text.length <= 100 ? msg.text : undefined,
          source: "observed",
          durationMs: elapsed,
        });
        log.debug({ name: procName, steps: steps.length }, "Recorded new procedure");
      }
    } catch (err) {
      log.warn({ err }, "Failed to record procedure");
    }
  }

  // Phase 5c: Error detection + reflection (post-dispatch)
  if (config.cognitive.metacognition !== false && perception) {
    try {
      const errors = detectErrors({
        toolCallSequence: result.toolCallSequence,
        perception: { referenceType: perception.referenceType, sentiment: perception.sentiment },
        confidence,
      });

      const reflection = reflectOnCycle({
        confidence,
        errors,
        toolCallCount: result.toolCallSequence?.length ?? 0,
        hadErrors: errors.some(e => e.type === "tool_failure"),
      });

      if (reflection.shouldCreateLearningEvent && reflection.learningDescription && learningStore) {
        learningStore.record({
          type: "pattern",
          sessionKey,
          description: reflection.learningDescription,
          lesson: reflection.learningDescription,
          confidence: 0.6,
          context: { source: "metacognition", errorCount: reflection.errorCount },
        });
        log.debug({ errorCount: reflection.errorCount }, "Learning event created from reflection");
      }

      // Phase 5d: Record performance metric
      if (metricsStore) {
        const endedAt = Math.floor(Date.now() / 1000);
        metricsStore.record({
          cycleId: wm.meta.cycleId,
          sessionKey,
          startedAt: Math.floor(wm.meta.startedAt / 1000),
          endedAt,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          toolCalls: result.toolCallSequence?.length ?? 0,
          memoryRecalls: result.memoryRecallCount ?? 0,
          confidence,
          context: { errors },
        });

        // Phase 5e (part 2): Store current cycle ID for next-message satisfaction lookup
        lastCycleIds.set(sessionKey, wm.meta.cycleId);

        log.debug({ cycleId: wm.meta.cycleId, confidence }, "Performance metric recorded");
      }
    } catch (err) {
      log.warn({ err }, "Failed to run metacognition post-dispatch");
    }
  }

  // Phase 6b: World model update (post-dispatch)
  if (config.cognitive.worldModel !== false && worldModelStore) {
    try {
      const currentWorldState = worldModelStore.get(sessionKey);

      // Gather topics from episode or perception entities
      let wmTopics: string[] = [];
      if (activeEpisode && episodeManager) {
        const ep = episodeManager.get(activeEpisode.id);
        if (ep?.topics && ep.topics.length > 0) {
          wmTopics = ep.topics;
        }
      }
      if (wmTopics.length === 0 && perception) {
        wmTopics = perception.entities.map(e => e.value).slice(0, 5);
      }

      // Gather active goals
      const wmGoals = goalStore
        ? goalStore.getActive(sessionKey).map(g => ({ description: g.description, status: g.status }))
        : [];

      // Get average satisfaction from metrics
      let wmAvgSatisfaction = 0;
      if (metricsStore) {
        const avgs = metricsStore.getAverages(sessionKey, 3600);
        wmAvgSatisfaction = avgs.avgSatisfaction;
      }

      const newWorldState = updateWorldModel({
        sessionKey,
        currentState: currentWorldState,
        perception,
        activeGoals: wmGoals,
        recentTopics: wmTopics,
        toolCallSequence: result.toolCallSequence,
        avgSatisfaction: wmAvgSatisfaction,
      });

      worldModelStore.upsert(newWorldState);
      log.debug({ sessionKey, interactionCount: newWorldState.interactionCount, mood: newWorldState.userMood }, "World model updated");
    } catch (err) {
      log.warn({ err }, "Failed to update world model");
    }
  }

  const elapsed = Date.now() - wm.meta.startedAt;
  log.debug(
    {
      cycleId: wm.meta.cycleId,
      elapsed,
      tokens: result.inputTokens + result.outputTokens,
      intent: perception?.intent,
      episodeId: activeEpisode?.id,
      goalId: activeGoalId,
      confidence,
    },
    "Cognitive cycle completed",
  );

  return result;
}
