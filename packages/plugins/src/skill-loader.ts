import { readFileSync, existsSync, readdirSync } from "node:fs";
import { resolve, join } from "node:path";

export interface SkillMeta {
  name: string;
  description: string;
  tools: string[];
  hooks: string[];
  content: string;
}

/**
 * Parse a SKILL.md file with YAML frontmatter into SkillMeta.
 * Frontmatter format:
 * ---
 * name: my-skill
 * description: Does something
 * tools: [tool_a, tool_b]
 * hooks: [before_llm]
 * ---
 * (markdown body)
 */
export function parseSkillMd(filePath: string): SkillMeta | null {
  if (!existsSync(filePath)) return null;

  try {
    const raw = readFileSync(filePath, "utf-8");
    const fmMatch = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n([\s\S]*)$/);

    if (!fmMatch) {
      // No frontmatter — treat entire file as content
      const name = filePath.split("/").slice(-2, -1)[0] ?? "unknown";
      return { name, description: "", tools: [], hooks: [], content: raw.trim() };
    }

    const frontmatter = fmMatch[1];
    const body = fmMatch[2].trim();

    // Simple YAML-like parsing (avoids dependency)
    const meta: Record<string, string | string[]> = {};
    for (const line of frontmatter.split("\n")) {
      const kv = line.match(/^(\w+):\s*(.+)$/);
      if (kv) {
        const key = kv[1];
        const val = kv[2].trim();
        // Parse array: [a, b, c]
        if (val.startsWith("[") && val.endsWith("]")) {
          meta[key] = val.slice(1, -1).split(",").map((s) => s.trim()).filter(Boolean);
        } else {
          meta[key] = val;
        }
      }
    }

    return {
      name: (meta.name as string) ?? "unknown",
      description: (meta.description as string) ?? "",
      tools: (meta.tools as string[]) ?? [],
      hooks: (meta.hooks as string[]) ?? [],
      content: body,
    };
  } catch {
    return null;
  }
}

/**
 * Scan a directory for subdirectories containing SKILL.md files.
 * Structure: {skillsDir}/{skill-name}/SKILL.md
 */
export function loadSkillsFromDir(skillsDir: string): SkillMeta[] {
  const resolved = resolve(skillsDir);
  if (!existsSync(resolved)) return [];

  const skills: SkillMeta[] = [];
  try {
    const entries = readdirSync(resolved, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const skillFile = join(resolved, entry.name, "SKILL.md");
      const skill = parseSkillMd(skillFile);
      if (skill) {
        skills.push(skill);
      }
    }
  } catch {
    // Directory read failed
  }

  return skills;
}

/**
 * Format loaded skills as XML context for injection into the system prompt.
 */
export function formatSkillsContext(skills: SkillMeta[]): string {
  if (skills.length === 0) return "";

  const blocks = skills.map((s) => {
    const toolList = s.tools.length > 0 ? `\n  Tools: ${s.tools.join(", ")}` : "";
    return `<skill name="${s.name}">
  ${s.description}${toolList}
  ${s.content}
</skill>`;
  });

  return `<available_skills>\n${blocks.join("\n")}\n</available_skills>`;
}
