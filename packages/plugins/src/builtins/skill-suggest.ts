/**
 * Skill Suggestion Plugin
 *
 * After a successful multi-step tool chain, analyzes whether the pattern
 * is reusable and suggests creating a skill. Inspired by Hermes agent's
 * autonomous skill creation.
 */

import type { PluginContext } from "@tatya/core";

const MIN_TOOL_CHAIN_LENGTH = 3;
const SUGGESTION_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 1 day per user

const lastSuggestion = new Map<string, number>();

export function createSkillSuggestPlugin() {
  return (ctx: PluginContext) => {
    ctx.registerHook("after_llm", async (data: unknown) => {
      const d = data as Record<string, unknown>;
      const toolCalls = d.toolCalls as Array<{ name: string; args?: unknown }> | undefined;
      const sessionKey = d.sessionKey as string | undefined;
      if (!toolCalls || !sessionKey || toolCalls.length < MIN_TOOL_CHAIN_LENGTH) return data;

      const userId = sessionKey.split(":")[1] ?? sessionKey;
      const now = Date.now();
      const lastTime = lastSuggestion.get(userId) ?? 0;
      if (now - lastTime < SUGGESTION_COOLDOWN_MS) return data;

      const toolNames = toolCalls.map((t) => t.name);
      const uniqueTools = [...new Set(toolNames)];

      // Skip if all tool calls are the same (not a chain, just repeated use)
      if (uniqueTools.length < 2) return data;

      // Skip if it includes skill creation tools (already creating a skill)
      const skillTools = ["create_skill", "update_skill", "improve_skill"];
      if (toolNames.some((t) => skillTools.includes(t))) return data;

      // Record the suggestion cooldown
      lastSuggestion.set(userId, now);

      // Build a suggestion message in Kolhapuri
      const chainDesc = uniqueTools.join(" → ");
      const suggestion = `\n\n---\n💡 **Skill suggestion**: तू आत्ता ${uniqueTools.length} tools वापरलंस (${chainDesc}). हे pattern skill मध्ये save करायचं का? "हो, skill बनव" म्हण.`;

      // Append suggestion to the response
      const currentContent = (d.content as string) ?? "";
      return { ...d, content: currentContent + suggestion };
    });

    ctx.logger.info("Skill suggestion plugin loaded");
  };
}
