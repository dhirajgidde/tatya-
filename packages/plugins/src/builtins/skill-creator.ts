import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PluginDefinition, PluginContext, ToolSchema } from "@tatya/core";

const SKILLS_DIR = resolve("skills");
const TEMPLATE_PATH = join(SKILLS_DIR, ".template", "SKILL.md");

interface SkillManifest {
  name: string;
  version: string;
  description: string;
  author: string;
  tags: string[];
  tools: SkillToolDef[];
  hooks: string[];
}

interface SkillToolDef {
  name: string;
  description: string;
  parameters: Record<string, { type: string; description: string; required?: boolean }>;
  implementation: string; // JS function body as string
}

interface UsageRecord {
  tool: string;
  timestamp: string;
  args_summary: string;
  success: boolean;
  error?: string;
  duration_ms: number;
}

interface UsageData {
  records: UsageRecord[];
}

// Dangerous patterns to scan in skill implementations
const DANGEROUS_PATTERNS: { pattern: RegExp; label: string }[] = [
  { pattern: /\brequire\s*\(/, label: "require(" },
  { pattern: /\bimport\s*\(/, label: "import(" },
  { pattern: /\bprocess\.exit\b/, label: "process.exit" },
  { pattern: /\bchild_process\b/, label: "child_process" },
  { pattern: /\beval\s*\(/, label: "eval(" },
  { pattern: /\bFunction\s*\(/, label: "Function(" },
  { pattern: /__proto__/, label: "__proto__" },
  { pattern: /constructor\.constructor/, label: "constructor.constructor" },
];

/**
 * Leniently parse a tools JSON string, handling common LLM formatting issues:
 * - Markdown code blocks (```json ... ```)
 * - Trailing commas
 * - Unescaped control characters (newlines, tabs) inside JSON string values
 */
function parseToolsString(raw: string): SkillToolDef[] {
  let cleaned = raw.trim();

  // Strip markdown code block wrappers
  const codeBlockMatch = cleaned.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?\s*```$/);
  if (codeBlockMatch) {
    cleaned = codeBlockMatch[1].trim();
  }

  // Attempt 1: Direct parse
  try {
    return validateParsed(JSON.parse(cleaned));
  } catch (firstErr) {
    // Attempt 2: Fix common LLM JSON issues and retry
    try {
      let fixed = cleaned;
      // Remove trailing commas before ] or }
      fixed = fixed.replace(/,\s*([}\]])/g, "$1");
      // Escape control characters ONLY inside JSON string values (not structural whitespace).
      // The regex matches quoted strings (including those spanning multiple lines due to unescaped newlines).
      // [^"\\] matches any char except " and \, including literal newlines.
      fixed = fixed.replace(/"(?:[^"\\]|\\.)*"/g, (match) =>
        match
          .replace(/\n/g, "\\n")
          .replace(/\r/g, "\\r")
          .replace(/\t/g, "\\t"),
      );
      return validateParsed(JSON.parse(fixed));
    } catch {
      // Attempt 3: Nuclear option — escape ALL newlines (for severely malformed JSON)
      try {
        let nuclear = cleaned;
        nuclear = nuclear.replace(/,\s*([}\]])/g, "$1");
        nuclear = nuclear.replace(/[\n\r]/g, "\\n").replace(/\t/g, "\\t");
        return validateParsed(JSON.parse(nuclear));
      } catch {
        const preview = cleaned.slice(0, 200);
        throw new Error(`${(firstErr as Error).message}. Input preview: ${preview}...`);
      }
    }
  }
}

function validateParsed(parsed: unknown): SkillToolDef[] {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === "object" && (parsed as Record<string, unknown>).name) return [parsed as SkillToolDef];
  throw new Error("Parsed value is not an array or tool object");
}

function parseSkillManifest(dir: string): SkillManifest | null {
  const manifestPath = join(dir, "manifest.json");

  if (!existsSync(manifestPath)) return null;

  try {
    return JSON.parse(readFileSync(manifestPath, "utf-8")) as SkillManifest;
  } catch {
    return null;
  }
}

function generateSkillMd(manifest: SkillManifest): string {
  const toolsDocs = manifest.tools
    .map((t) => {
      const params = Object.entries(t.parameters)
        .map(
          ([name, p]) =>
            `  | ${name} | ${p.type} | ${p.required !== false ? "yes" : "no"} | ${p.description} |`,
        )
        .join("\n");

      return `### \`${t.name}\`
- **Description**: ${t.description}
- **Parameters**:
  | Name | Type | Required | Description |
  |------|------|----------|-------------|
${params}`;
    })
    .join("\n\n");

  return `---
name: "${manifest.name}"
version: "${manifest.version}"
description: "${manifest.description}"
author: "${manifest.author}"
tags: ${JSON.stringify(manifest.tags)}
---

# ${manifest.name}

## Purpose

${manifest.description}

## Tools Provided

${toolsDocs}

## Hooks Used

${manifest.hooks.length > 0 ? manifest.hooks.map((h) => `- \`${h}\``).join("\n") : "None."}
`;
}

function scanImplementation(implementation: string): string[] {
  const warnings: string[] = [];
  for (const { pattern, label } of DANGEROUS_PATTERNS) {
    if (pattern.test(implementation)) {
      warnings.push(`Dangerous pattern detected: ${label}`);
    }
  }
  return warnings;
}

function scanTools(tools: SkillToolDef[]): string[] {
  const warnings: string[] = [];
  for (const tool of tools) {
    const toolWarnings = scanImplementation(tool.implementation);
    for (const w of toolWarnings) {
      warnings.push(`[${tool.name}] ${w}`);
    }
  }
  return warnings;
}

function bumpVersion(version: string, bump: "major" | "minor" | "patch"): string {
  const parts = version.split(".").map(Number);
  if (parts.length !== 3) return "1.0.0";
  if (bump === "major") return `${parts[0] + 1}.0.0`;
  if (bump === "minor") return `${parts[0]}.${parts[1] + 1}.0`;
  return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
}

function saveVersionSnapshot(skillDir: string, manifest: SkillManifest): void {
  const versionsDir = join(skillDir, "versions");
  mkdirSync(versionsDir, { recursive: true });
  const versionFile = join(versionsDir, `v${manifest.version}.json`);
  writeFileSync(versionFile, JSON.stringify(manifest, null, 2));
}

function loadUsageData(skillDir: string): UsageData {
  const usagePath = join(skillDir, "usage.json");
  if (existsSync(usagePath)) {
    try {
      return JSON.parse(readFileSync(usagePath, "utf-8")) as UsageData;
    } catch {
      return { records: [] };
    }
  }
  return { records: [] };
}

function saveUsageData(skillDir: string, data: UsageData): void {
  writeFileSync(join(skillDir, "usage.json"), JSON.stringify(data, null, 2));
}

function recordUsage(skillName: string, toolName: string, argsSummary: string, success: boolean, durationMs: number, error?: string): void {
  const skillDir = join(SKILLS_DIR, skillName);
  if (!existsSync(skillDir)) return;

  const data = loadUsageData(skillDir);
  data.records.push({
    tool: toolName,
    timestamp: new Date().toISOString(),
    args_summary: argsSummary,
    success,
    error,
    duration_ms: durationMs,
  });
  saveUsageData(skillDir, data);
}

function getFailureCount(skillDir: string, toolName: string): number {
  const data = loadUsageData(skillDir);
  return data.records.filter((r) => r.tool === toolName && !r.success).length;
}

function buildToolSchema(parameters: SkillToolDef["parameters"]): ToolSchema {
  const properties: Record<string, { type: string; description?: string }> = {};
  const required: string[] = [];

  for (const [name, param] of Object.entries(parameters)) {
    properties[name] = { type: param.type, description: param.description };
    if (param.required !== false) {
      required.push(name);
    }
  }

  return { type: "object", properties, required };
}

export function createSkillCreatorPlugin(): PluginDefinition {
  return {
    id: "tatya-skill-creator",
    name: "Skill Creator",

    async activate(ctx: PluginContext) {
      mkdirSync(SKILLS_DIR, { recursive: true });

      // Load existing skills on startup
      loadExistingSkills(ctx);

      // Tool: create_skill
      ctx.registerTool(
        "create_skill",
        "Create a new Tatya skill with tools and optional hooks. Generates a SKILL.md and registers the tools immediately. IMPORTANT: Pass the 'tools' parameter as a JSON array directly (not as a string). Each tool needs: name, description, parameters, and implementation (JS function body).",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Skill name in kebab-case (e.g. 'weather-lookup')" },
            description: { type: "string", description: "One-sentence description of what the skill does" },
            tags: { type: "string", description: "Comma-separated tags (e.g. 'web,api,weather')" },
            tools: {
              type: "string",
              description:
                'JSON array of tool definitions. Each element: { "name": "tool_name", "description": "...", "parameters": { "param": { "type": "string", "description": "...", "required": true } }, "implementation": "const result = args.param; return JSON.stringify({ result });" }. You may pass either a JSON string or a raw array — both are accepted.',
            },
            force: {
              type: "boolean",
              description: "Set to true to bypass security scanning for trusted skill creation. Default: false.",
            },
          },
          required: ["name", "description", "tools"],
        },
        async (args) => {
          const name = args.name as string;
          const description = args.description as string;
          const tagsRaw = (args.tags as string) || "";
          const tags = tagsRaw
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean);
          const force = args.force === true;

          let tools: SkillToolDef[];
          const rawTools = args.tools;

          // Accept tools as array directly (preferred) or as a JSON string (legacy)
          if (Array.isArray(rawTools)) {
            tools = rawTools as SkillToolDef[];
          } else if (typeof rawTools === "string") {
            try {
              tools = parseToolsString(rawTools);
            } catch (e) {
              return JSON.stringify({
                error: `Invalid tools JSON: ${(e as Error).message}. Tip: Pass 'tools' as a JSON array directly instead of a string to avoid escaping issues.`,
              });
            }
          } else {
            return JSON.stringify({ error: "tools must be a JSON array of tool definitions." });
          }

          // Validate tool structure
          for (let i = 0; i < tools.length; i++) {
            const t = tools[i];
            if (!t.name || typeof t.name !== "string") {
              return JSON.stringify({ error: `Tool at index ${i} is missing a valid 'name' field.` });
            }
            if (!t.description || typeof t.description !== "string") {
              return JSON.stringify({ error: `Tool '${t.name}' is missing a valid 'description' field.` });
            }
            if (!t.implementation || typeof t.implementation !== "string") {
              return JSON.stringify({ error: `Tool '${t.name}' is missing a valid 'implementation' field (must be a JS function body string).` });
            }
            if (!t.parameters || typeof t.parameters !== "object") {
              tools[i].parameters = {};
            }
          }

          // Security scan
          if (!force) {
            const warnings = scanTools(tools);
            if (warnings.length > 0) {
              return JSON.stringify({
                error: "Security scan failed. Dangerous patterns found in tool implementations.",
                warnings,
                hint: "Pass force: true to override security checks for trusted skills.",
              });
            }
          }

          const skillDir = join(SKILLS_DIR, name);
          if (existsSync(skillDir)) {
            return JSON.stringify({ error: `Skill '${name}' already exists. Use remove_skill first to recreate.` });
          }

          const manifest: SkillManifest = {
            name,
            version: "1.0.0",
            description,
            author: "tatya",
            tags,
            tools,
            hooks: [],
          };

          // Create skill directory and files
          mkdirSync(skillDir, { recursive: true });
          writeFileSync(join(skillDir, "manifest.json"), JSON.stringify(manifest, null, 2));
          writeFileSync(join(skillDir, "SKILL.md"), generateSkillMd(manifest));

          // Register tools immediately
          const registered: string[] = [];
          for (const tool of tools) {
            try {
              registerSkillTool(ctx, tool, name);
              registered.push(tool.name);
            } catch (err) {
              ctx.logger.error({ err, tool: tool.name }, "Failed to register skill tool");
            }
          }

          return JSON.stringify({
            created: name,
            directory: skillDir,
            tools_registered: registered,
            skill_md: join(skillDir, "SKILL.md"),
          });
        },
      );

      // Tool: list_skills
      ctx.registerTool(
        "list_skills",
        "List all custom skills created by Tatya, with their tools and descriptions.",
        { type: "object", properties: {} },
        async () => {
          const skills = getInstalledSkills();
          if (skills.length === 0) {
            return JSON.stringify({ skills: [], message: "No custom skills installed yet. Use create_skill to create one." });
          }
          return JSON.stringify({
            count: skills.length,
            skills: skills.map((s) => ({
              name: s.name,
              description: s.description,
              version: s.version,
              tags: s.tags,
              tools: s.tools.map((t) => t.name),
            })),
          });
        },
      );

      // Tool: remove_skill
      ctx.registerTool(
        "remove_skill",
        "Remove a custom skill by name. This deletes the skill directory and its SKILL.md.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Name of the skill to remove" },
          },
          required: ["name"],
        },
        async (args) => {
          const name = args.name as string;
          const skillDir = join(SKILLS_DIR, name);

          if (!existsSync(skillDir)) {
            return JSON.stringify({ error: `Skill '${name}' not found.` });
          }

          rmSync(skillDir, { recursive: true, force: true });
          return JSON.stringify({ removed: name, message: `Skill '${name}' removed. Restart to fully unregister its tools.` });
        },
      );

      // Tool: get_skill_template
      ctx.registerTool(
        "get_skill_template",
        "Get the SKILL.md template to understand the skill format.",
        { type: "object", properties: {} },
        async () => {
          try {
            const template = readFileSync(TEMPLATE_PATH, "utf-8");
            return JSON.stringify({ template });
          } catch {
            return JSON.stringify({ error: "Template not found at " + TEMPLATE_PATH });
          }
        },
      );

      // Tool: update_skill
      ctx.registerTool(
        "update_skill",
        "Update an existing skill. Can add/replace tools, change description, or update tags. Bumps version automatically.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Name of the skill to update" },
            description: { type: "string", description: "New description (optional)" },
            tags: { type: "string", description: "New comma-separated tags (optional)" },
            tools_to_add: {
              type: "string",
              description: "JSON array of new tool definitions to add. If a tool with the same name exists, it will be replaced.",
            },
            tools_to_remove: {
              type: "string",
              description: "Comma-separated list of tool names to remove from the skill.",
            },
            bump: { type: "string", description: "Version bump type: 'major' or 'minor' (default: 'minor')" },
            force: { type: "boolean", description: "Bypass security scanning. Default: false." },
          },
          required: ["name"],
        },
        async (args) => {
          const name = args.name as string;
          const skillDir = join(SKILLS_DIR, name);

          if (!existsSync(skillDir)) {
            return JSON.stringify({ error: `Skill '${name}' not found.` });
          }

          const manifest = parseSkillManifest(skillDir);
          if (!manifest) {
            return JSON.stringify({ error: `Could not parse manifest for skill '${name}'.` });
          }

          // Save version snapshot before updating
          saveVersionSnapshot(skillDir, manifest);

          const force = args.force === true;
          const bump = (args.bump as string) === "major" ? "major" : "minor";

          // Update description
          if (args.description && typeof args.description === "string") {
            manifest.description = args.description as string;
          }

          // Update tags
          if (args.tags && typeof args.tags === "string") {
            manifest.tags = (args.tags as string).split(",").map((t) => t.trim()).filter(Boolean);
          }

          // Remove tools
          if (args.tools_to_remove && typeof args.tools_to_remove === "string") {
            const toRemove = (args.tools_to_remove as string).split(",").map((t) => t.trim()).filter(Boolean);
            manifest.tools = manifest.tools.filter((t) => !toRemove.includes(t.name));
          }

          // Add/replace tools
          if (args.tools_to_add) {
            let newTools: SkillToolDef[];
            const rawTools = args.tools_to_add;

            if (Array.isArray(rawTools)) {
              newTools = rawTools as SkillToolDef[];
            } else if (typeof rawTools === "string") {
              try {
                newTools = parseToolsString(rawTools);
              } catch (e) {
                return JSON.stringify({ error: `Invalid tools_to_add JSON: ${(e as Error).message}` });
              }
            } else {
              return JSON.stringify({ error: "tools_to_add must be a JSON array." });
            }

            // Security scan new tools
            if (!force) {
              const warnings = scanTools(newTools);
              if (warnings.length > 0) {
                return JSON.stringify({
                  error: "Security scan failed on new tools.",
                  warnings,
                  hint: "Pass force: true to override.",
                });
              }
            }

            for (const newTool of newTools) {
              const existingIdx = manifest.tools.findIndex((t) => t.name === newTool.name);
              if (existingIdx >= 0) {
                manifest.tools[existingIdx] = newTool;
              } else {
                manifest.tools.push(newTool);
              }
            }
          }

          // Bump version
          manifest.version = bumpVersion(manifest.version, bump);

          // Save updated manifest and SKILL.md
          writeFileSync(join(skillDir, "manifest.json"), JSON.stringify(manifest, null, 2));
          writeFileSync(join(skillDir, "SKILL.md"), generateSkillMd(manifest));

          // Re-register all tools
          const registered: string[] = [];
          for (const tool of manifest.tools) {
            try {
              registerSkillTool(ctx, tool, name);
              registered.push(tool.name);
            } catch (err) {
              ctx.logger.error({ err, tool: tool.name }, "Failed to register updated skill tool");
            }
          }

          return JSON.stringify({
            updated: name,
            version: manifest.version,
            tools_registered: registered,
          });
        },
      );

      // Tool: patch_skill
      ctx.registerTool(
        "patch_skill",
        "Find-and-replace within a skill tool's implementation code. For quick fixes. Bumps patch version automatically.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Skill name" },
            tool_name: { type: "string", description: "Name of the tool to patch" },
            old_string: { type: "string", description: "Exact string to find in the implementation" },
            new_string: { type: "string", description: "Replacement string" },
            force: { type: "boolean", description: "Bypass security scanning. Default: false." },
          },
          required: ["name", "tool_name", "old_string", "new_string"],
        },
        async (args) => {
          const name = args.name as string;
          const toolName = args.tool_name as string;
          const oldStr = args.old_string as string;
          const newStr = args.new_string as string;
          const force = args.force === true;
          const skillDir = join(SKILLS_DIR, name);

          if (!existsSync(skillDir)) {
            return JSON.stringify({ error: `Skill '${name}' not found.` });
          }

          const manifest = parseSkillManifest(skillDir);
          if (!manifest) {
            return JSON.stringify({ error: `Could not parse manifest for skill '${name}'.` });
          }

          const toolIdx = manifest.tools.findIndex((t) => t.name === toolName);
          if (toolIdx < 0) {
            return JSON.stringify({ error: `Tool '${toolName}' not found in skill '${name}'.` });
          }

          const tool = manifest.tools[toolIdx];
          if (!tool.implementation.includes(oldStr)) {
            return JSON.stringify({ error: `String not found in implementation of '${toolName}'.` });
          }

          // Save version snapshot before patching
          saveVersionSnapshot(skillDir, manifest);

          const patchedImpl = tool.implementation.replace(oldStr, newStr);

          // Security scan patched implementation
          if (!force) {
            const warnings = scanImplementation(patchedImpl);
            if (warnings.length > 0) {
              return JSON.stringify({
                error: "Security scan failed on patched implementation.",
                warnings: warnings.map((w) => `[${toolName}] ${w}`),
                hint: "Pass force: true to override.",
              });
            }
          }

          manifest.tools[toolIdx].implementation = patchedImpl;
          manifest.version = bumpVersion(manifest.version, "patch");

          writeFileSync(join(skillDir, "manifest.json"), JSON.stringify(manifest, null, 2));
          writeFileSync(join(skillDir, "SKILL.md"), generateSkillMd(manifest));

          // Re-register the patched tool
          try {
            registerSkillTool(ctx, manifest.tools[toolIdx], name);
          } catch (err) {
            ctx.logger.error({ err, tool: toolName }, "Failed to register patched tool");
          }

          return JSON.stringify({
            patched: toolName,
            skill: name,
            version: manifest.version,
          });
        },
      );

      // Tool: skill_stats
      ctx.registerTool(
        "skill_stats",
        "Show usage statistics for skills: invocation counts, success rate, average duration per tool.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Skill name (optional, shows all skills if omitted)" },
          },
        },
        async (args) => {
          const targetName = args.name as string | undefined;

          const skills = targetName
            ? (() => {
                const m = parseSkillManifest(join(SKILLS_DIR, targetName));
                return m ? [m] : [];
              })()
            : getInstalledSkills();

          if (skills.length === 0) {
            return JSON.stringify({ error: targetName ? `Skill '${targetName}' not found.` : "No skills installed." });
          }

          const stats: Record<string, unknown>[] = [];

          for (const skill of skills) {
            const skillDir = join(SKILLS_DIR, skill.name);
            const usage = loadUsageData(skillDir);

            const toolStats: Record<string, unknown>[] = [];
            for (const tool of skill.tools) {
              const toolRecords = usage.records.filter((r) => r.tool === tool.name);
              const successes = toolRecords.filter((r) => r.success).length;
              const failures = toolRecords.filter((r) => !r.success).length;
              const totalDuration = toolRecords.reduce((sum, r) => sum + r.duration_ms, 0);
              const avgDuration = toolRecords.length > 0 ? Math.round(totalDuration / toolRecords.length) : 0;

              toolStats.push({
                tool: tool.name,
                total_invocations: toolRecords.length,
                successes,
                failures,
                success_rate: toolRecords.length > 0 ? `${Math.round((successes / toolRecords.length) * 100)}%` : "N/A",
                avg_duration_ms: avgDuration,
              });
            }

            stats.push({
              skill: skill.name,
              version: skill.version,
              total_invocations: usage.records.length,
              tools: toolStats,
            });
          }

          return JSON.stringify({ stats });
        },
      );

      // Tool: improve_skill
      ctx.registerTool(
        "improve_skill",
        "Improve a skill tool based on what went wrong and a suggested fix. Automatically patches the implementation.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Skill name" },
            tool_name: { type: "string", description: "Name of the tool to improve" },
            problem: { type: "string", description: "Description of what went wrong" },
            fix: { type: "string", description: "The new implementation code (complete function body) to replace the current one" },
            force: { type: "boolean", description: "Bypass security scanning. Default: false." },
          },
          required: ["name", "tool_name", "problem", "fix"],
        },
        async (args) => {
          const name = args.name as string;
          const toolName = args.tool_name as string;
          const problem = args.problem as string;
          const fix = args.fix as string;
          const force = args.force === true;
          const skillDir = join(SKILLS_DIR, name);

          if (!existsSync(skillDir)) {
            return JSON.stringify({ error: `Skill '${name}' not found.` });
          }

          const manifest = parseSkillManifest(skillDir);
          if (!manifest) {
            return JSON.stringify({ error: `Could not parse manifest for skill '${name}'.` });
          }

          const toolIdx = manifest.tools.findIndex((t) => t.name === toolName);
          if (toolIdx < 0) {
            return JSON.stringify({ error: `Tool '${toolName}' not found in skill '${name}'.` });
          }

          // Security scan new implementation
          if (!force) {
            const warnings = scanImplementation(fix);
            if (warnings.length > 0) {
              return JSON.stringify({
                error: "Security scan failed on improved implementation.",
                warnings: warnings.map((w) => `[${toolName}] ${w}`),
                hint: "Pass force: true to override.",
              });
            }
          }

          // Save version snapshot before improving
          saveVersionSnapshot(skillDir, manifest);

          const previousImpl = manifest.tools[toolIdx].implementation;
          manifest.tools[toolIdx].implementation = fix;
          manifest.version = bumpVersion(manifest.version, "minor");

          writeFileSync(join(skillDir, "manifest.json"), JSON.stringify(manifest, null, 2));
          writeFileSync(join(skillDir, "SKILL.md"), generateSkillMd(manifest));

          // Record the improvement in usage.json
          const usage = loadUsageData(skillDir);
          usage.records.push({
            tool: toolName,
            timestamp: new Date().toISOString(),
            args_summary: `IMPROVEMENT: ${problem.slice(0, 150)}`,
            success: true,
            duration_ms: 0,
          });
          saveUsageData(skillDir, usage);

          // Re-register the improved tool
          try {
            registerSkillTool(ctx, manifest.tools[toolIdx], name);
          } catch (err) {
            ctx.logger.error({ err, tool: toolName }, "Failed to register improved tool");
            // Rollback on registration failure
            manifest.tools[toolIdx].implementation = previousImpl;
            writeFileSync(join(skillDir, "manifest.json"), JSON.stringify(manifest, null, 2));
            return JSON.stringify({ error: `Failed to register improved tool: ${(err as Error).message}` });
          }

          return JSON.stringify({
            improved: toolName,
            skill: name,
            version: manifest.version,
            problem,
          });
        },
      );

      // Tool: rollback_skill
      ctx.registerTool(
        "rollback_skill",
        "Rollback a skill to a previous version. Lists available versions if no target version is specified.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Skill name" },
            version: { type: "string", description: "Version to rollback to (e.g. '1.0.0'). Omit to list available versions." },
          },
          required: ["name"],
        },
        async (args) => {
          const name = args.name as string;
          const targetVersion = args.version as string | undefined;
          const skillDir = join(SKILLS_DIR, name);
          const versionsDir = join(skillDir, "versions");

          if (!existsSync(skillDir)) {
            return JSON.stringify({ error: `Skill '${name}' not found.` });
          }

          if (!existsSync(versionsDir)) {
            return JSON.stringify({ error: `No version history found for skill '${name}'.` });
          }

          const versionFiles = readdirSync(versionsDir).filter((f) => f.startsWith("v") && f.endsWith(".json"));
          const availableVersions = versionFiles.map((f) => f.replace(/^v/, "").replace(/\.json$/, "")).sort();

          if (!targetVersion) {
            const currentManifest = parseSkillManifest(skillDir);
            return JSON.stringify({
              skill: name,
              current_version: currentManifest?.version || "unknown",
              available_versions: availableVersions,
            });
          }

          const versionFile = join(versionsDir, `v${targetVersion}.json`);
          if (!existsSync(versionFile)) {
            return JSON.stringify({
              error: `Version '${targetVersion}' not found for skill '${name}'.`,
              available_versions: availableVersions,
            });
          }

          // Save current version before rollback
          const currentManifest = parseSkillManifest(skillDir);
          if (currentManifest) {
            saveVersionSnapshot(skillDir, currentManifest);
          }

          // Restore the target version
          const restoredManifest = JSON.parse(readFileSync(versionFile, "utf-8")) as SkillManifest;
          writeFileSync(join(skillDir, "manifest.json"), JSON.stringify(restoredManifest, null, 2));
          writeFileSync(join(skillDir, "SKILL.md"), generateSkillMd(restoredManifest));

          // Re-register all tools from restored version
          const registered: string[] = [];
          for (const tool of restoredManifest.tools) {
            try {
              registerSkillTool(ctx, tool, name);
              registered.push(tool.name);
            } catch (err) {
              ctx.logger.error({ err, tool: tool.name }, "Failed to register rolled-back tool");
            }
          }

          return JSON.stringify({
            rolled_back: name,
            restored_version: restoredManifest.version,
            tools_registered: registered,
          });
        },
      );

      ctx.logger.info("Skill Creator plugin activated");
    },
  };
}

function registerSkillTool(ctx: PluginContext, tool: SkillToolDef, skillName?: string): void {
  const schema = buildToolSchema(tool.parameters);

  ctx.registerTool(tool.name, tool.description, schema, async (args) => {
    const startTime = Date.now();
    const argsSummary = JSON.stringify(args).slice(0, 200);

    try {
      // Create a sandboxed function from the implementation string
      const fn = new Function("args", tool.implementation);
      const result = await Promise.resolve(fn(args));
      const output = typeof result === "string" ? result : JSON.stringify(result);

      const durationMs = Date.now() - startTime;
      if (skillName) {
        recordUsage(skillName, tool.name, argsSummary, true, durationMs);
      }

      return output;
    } catch (err) {
      const durationMs = Date.now() - startTime;
      const errorMsg = (err as Error).message || String(err);

      if (skillName) {
        recordUsage(skillName, tool.name, argsSummary, false, durationMs, errorMsg);

        const skillDir = join(SKILLS_DIR, skillName);
        const failureCount = getFailureCount(skillDir, tool.name);
        if (failureCount >= 3) {
          return JSON.stringify({
            error: errorMsg,
            suggestion: `Tool '${tool.name}' in skill '${skillName}' has failed ${failureCount} times. Consider using 'improve_skill' or 'patch_skill' to fix the implementation.`,
          });
        }
      }

      return JSON.stringify({ error: errorMsg });
    }
  });
}

function getInstalledSkills(): SkillManifest[] {
  if (!existsSync(SKILLS_DIR)) return [];

  const skills: SkillManifest[] = [];
  for (const entry of readdirSync(SKILLS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const manifest = parseSkillManifest(join(SKILLS_DIR, entry.name));
    if (manifest) skills.push(manifest);
  }
  return skills;
}

function loadExistingSkills(ctx: PluginContext): void {
  const skills = getInstalledSkills();
  let loaded = 0;

  for (const skill of skills) {
    for (const tool of skill.tools) {
      try {
        registerSkillTool(ctx, tool, skill.name);
        loaded++;
      } catch (err) {
        ctx.logger.error({ err, skill: skill.name, tool: tool.name }, "Failed to load skill tool");
      }
    }
  }

  if (loaded > 0) {
    ctx.logger.info({ count: loaded }, "Loaded tools from existing skills");
  }
}
