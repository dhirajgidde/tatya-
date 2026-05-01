import type { ToolDefinition } from "@tatya/core";
import type { ToolRegistry } from "./dispatch.js";

/** Tools that must be available in background dispatches (spawn, cron, threads). */
export const BACKGROUND_TOOLS = new Set([
  "spawn_agent",
  "manage_cron",
  "create_thread",
  "complete_thread",
  "stop_thread",
  "send_notification",
  "run_shell",
  "read_file",
  "write_file",
  "web_search",
  "web_fetch",
  "http_request",
  "remember",
  "recall",
  "create_workflow",
  "create_workflow_step",
  "trigger_workflow",
  "create_skill",
  "claw_code",
  "claw_code_read",
]);

/** Tools that are always sent with full schemas regardless of context. */
export const CORE_TOOLS = new Set([
  "web_search",
  "web_fetch",
  "remember",
  "recall",
  "send_notification",
  "list_channels",
  "read_file",
  "write_file",
  "run_shell",
  "spawn_agent",
  "get_task_result",
  "system_info",
  // Workflow, skill, and thread tools — critical operational capabilities
  "create_workflow",
  "create_workflow_step",
  "list_workflows",
  "trigger_workflow",
  "create_skill",
  "create_thread",
  "complete_thread",
  "list_threads",
  "stop_thread",
  "manage_cron",
  "update_user_profile",
  "read_user_profile",
  "send_document",
  // Claw Code — coding agent tools (always available)
  "claw_code",
  "claw_code_read",
  "claw_code_status",
]);

/** Keyword-triggered tool categories. */
export const TOOL_CATEGORIES: Array<{
  name: string;
  toolNames: string[];
  keywords: RegExp;
}> = [
  {
    name: "browser",
    toolNames: ["browser_navigate", "browser_click", "browser_type", "browser_screenshot", "browser_scroll", "browser_evaluate", "browser_wait", "browser_close"],
    keywords: /\b(?:brows(?:e|er|ing)|webpage?|website|click|screenshot|scrape|navigate|open\s+(?:url|page|site)|visit|check\s+(?:url|page|site|if\s+\S+\s+is)|look\s+at|\.com|\.org|\.net|https?:\/\/)\b/i,
  },
  {
    name: "android",
    toolNames: ["android_shell", "android_screenshot", "android_tap", "android_long_press", "android_type", "android_swipe", "android_keyevent", "android_open_app", "android_list_apps", "android_device_info", "android_file_push", "android_file_pull", "android_list_files", "android_contacts", "android_sms", "android_call", "android_clipboard"],
    keywords: /\b(?:android|phone|device|adb|app|mobile|sms|contact|call|tap|swipe|screen|notification|फोन)\b/i,
  },
  {
    name: "cron",
    toolNames: ["manage_cron"],
    keywords: /\b(?:cron|schedul(?:e|ed|ing)|remind(?:er|me)|recurring|timer|alarm|every\s+\d+\s+(?:min|hour|day))\b/i,
  },
  {
    name: "documents",
    toolNames: ["search_documents", "list_documents", "move_document", "delete_document", "append_file", "list_dir", "send_document"],
    keywords: /\b(?:document|file|folder|directory|search\s+(?:for|in)|find|move|delete|rename|organize|send|पाठव|पाठवा)\b/i,
  },
  {
    name: "system",
    toolNames: ["system_info", "process_manage", "http_request", "file_watch", "shutdown_tatya"],
    keywords: /\b(?:system|process|cpu|memory|disk|network|http|request|api|watch|shutdown|server|uptime|health|status|बंद)\b/i,
  },
  {
    name: "packages",
    toolNames: ["pkg_search", "pkg_info", "pkg_list", "pkg_install", "pkg_remove", "pkg_update"],
    keywords: /\b(?:package|install|npm|pip|apt|brew|dependency|module)\b/i,
  },
  {
    name: "delegation",
    toolNames: ["spawn_agent", "get_task_result"],
    keywords: /\b(?:spawn|dagadu|मुशक|delegate|background|agent|task|असाइन|सांग)\b/i,
  },
  {
    name: "threads",
    toolNames: ["create_thread", "complete_thread", "stop_thread", "list_threads", "resume_thread", "get_thread_status"],
    keywords: /\b(?:thread|persistent|long.?running|monitor|watch|track)\b/i,
  },
  {
    name: "workflows",
    toolNames: ["create_workflow", "create_workflow_step", "get_workflow_details", "list_workflows", "remove_workflow", "trigger_workflow", "import_workflow"],
    keywords: /\b(?:workflow|automat(?:e|ion)|trigger|pipeline|sequence|step|webhook)\b/i,
  },
  {
    name: "skills",
    toolNames: ["create_skill"],
    keywords: /\b(?:skill|capability|plugin|create.?tool|new.?tool)\b/i,
  },
];

export interface SelectToolsResult {
  tools: ToolDefinition[];
  catalogNote: string;
}

/**
 * Smart tool filtering to reduce token overhead.
 * - If ≤12 tools total → send all (no filtering needed).
 * - Always include CORE_TOOLS with full schemas.
 * - Match TOOL_CATEGORIES against recent messages via keyword regex.
 * - Remaining tools listed with name + description in a catalog note,
 *   so the LLM can intelligently call them (progressive disclosure adds full schemas on use).
 */
export interface SelectToolsOptions {
  isBackgroundDispatch?: boolean;
}

export function selectTools(
  registry: ToolRegistry,
  userMessage: string,
  recentHistory: Array<{ content: string }>,
  options?: SelectToolsOptions,
): SelectToolsResult {
  const allTools = registry.listTools();

  // Small toolset → no filtering
  if (allTools.length <= 12) {
    return {
      tools: allTools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.schema ?? { type: "object" as const },
      })),
      catalogNote: "",
    };
  }

  // Build context string from user message + last 3 messages
  const contextParts = [userMessage];
  for (const msg of recentHistory.slice(-3)) {
    if (msg.content) contextParts.push(msg.content);
  }
  const context = contextParts.join(" ");

  // Determine which tools to include with full schemas
  const selectedNames = new Set<string>();

  // Always include core tools
  for (const name of CORE_TOOLS) {
    selectedNames.add(name);
  }

  // For background dispatches, force-include all background tools (skip keyword matching)
  if (options?.isBackgroundDispatch) {
    for (const name of BACKGROUND_TOOLS) {
      selectedNames.add(name);
    }
  }

  // Match categories against context
  for (const category of TOOL_CATEGORIES) {
    if (category.keywords.test(context)) {
      for (const name of category.toolNames) {
        selectedNames.add(name);
      }
    }
  }

  const selectedTools: ToolDefinition[] = [];
  const catalogOnlyTools: Array<{ name: string; description: string }> = [];

  for (const t of allTools) {
    if (selectedNames.has(t.name)) {
      selectedTools.push({
        name: t.name,
        description: t.description,
        inputSchema: t.schema ?? { type: "object" as const },
      });
    } else {
      catalogOnlyTools.push({ name: t.name, description: t.description });
    }
  }

  // Build catalog note with descriptions so the LLM can make informed tool choices.
  // Progressive disclosure (dispatch.ts) auto-adds full schemas when the LLM calls these.
  let catalogNote = "";
  if (catalogOnlyTools.length > 0) {
    const toolLines = catalogOnlyTools
      .map((t) => `- ${t.name}: ${truncateDescription(t.description)}`)
      .join("\n");
    catalogNote = `\n\n<additional_tools>\nYou have these additional tools available. Call any of them directly — they will be activated automatically:\n${toolLines}\n</additional_tools>`;
  }

  return { tools: selectedTools, catalogNote };
}

/** Truncate tool description to keep catalog note compact (~80 chars max per tool). */
function truncateDescription(desc: string): string {
  // Take first sentence or first 80 chars, whichever is shorter
  const firstSentence = desc.split(/\.\s/)[0];
  const text = firstSentence.length <= 80 ? firstSentence : firstSentence.slice(0, 77) + "...";
  return text.endsWith(".") ? text : text + ".";
}
