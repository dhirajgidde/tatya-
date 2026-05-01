/**
 * Working Memory — the cognitive blackboard.
 *
 * Phase 0: Type definitions and factory.
 * Phase 1: Perception integration, capacity tracking.
 */

import type { InboundMessage, LLMMessage, SessionEntry } from "@tatya/core";
import type { SearchResult } from "@tatya/memory";
import type { PerceptionResult } from "./perception.js";

// --- Input Layer ---

export interface WorkingMemoryInput {
  message: InboundMessage;
  perceived?: PerceptionResult;
}

// --- Context Layer ---

export interface ActiveGoal {
  id: string;
  description: string;
  status: "active" | "paused" | "completed" | "failed";
  priority: number;
  progress: number;
  subGoals?: ActiveGoal[];
}

export interface PlanStep {
  id: string;
  description: string;
  status: "pending" | "in_progress" | "completed" | "failed" | "skipped";
  toolName?: string;
  result?: string;
}

export interface CurrentPlan {
  goalId: string;
  steps: PlanStep[];
  currentStepIndex: number;
}

export interface WorkingMemoryContext {
  session: SessionEntry;
  sessionKey: string;
  userProfile?: string;
  history: LLMMessage[];
  memories: SearchResult[];
  activeGoals: ActiveGoal[];
  currentPlan?: CurrentPlan;
  dailyNote?: string;
  skills?: string;
}

// --- Processing Layer ---

export interface WorkingMemoryProcessing {
  systemPrompt: string;
  messages: LLMMessage[];
  toolResults: Array<{ toolName: string; result: string; isError: boolean }>;
  pendingActions: string[];
}

// --- Attention Layer ---

export interface WorkingMemoryAttention {
  focus: string;
  urgency: number;
  interruptible: boolean;
}

// --- Meta Layer ---

export interface WorkingMemoryMeta {
  cycleId: string;
  startedAt: number;
  tokenBudget: number;
  tokensUsed: number;
  confidence: number;
  iterationCount: number;
}

// --- Top-level Blackboard ---

export interface WorkingMemory {
  input: WorkingMemoryInput;
  context: WorkingMemoryContext;
  processing: WorkingMemoryProcessing;
  attention: WorkingMemoryAttention;
  meta: WorkingMemoryMeta;
}

/**
 * Rough token estimate from string length (~4 chars per token).
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Create a WorkingMemory with sensible defaults for the current cognitive cycle.
 */
export function createWorkingMemory(
  msg: InboundMessage,
  session: SessionEntry,
  sessionKey: string,
  perception?: PerceptionResult,
): WorkingMemory {
  const cycleId = `cog-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    input: {
      message: msg,
      perceived: perception,
    },
    context: {
      session,
      sessionKey,
      history: [],
      memories: [],
      activeGoals: [],
    },
    processing: {
      systemPrompt: "",
      messages: [],
      toolResults: [],
      pendingActions: [],
    },
    attention: {
      focus: msg.text,
      urgency: perception?.urgency ?? 0.5,
      interruptible: true,
    },
    meta: {
      cycleId,
      startedAt: Date.now(),
      tokenBudget: 0,
      tokensUsed: 0,
      confidence: 0.5,
      iterationCount: 0,
    },
  };
}
