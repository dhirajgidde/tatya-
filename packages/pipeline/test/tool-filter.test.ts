import { describe, it, expect } from "vitest";
import {
  selectTools,
  CORE_TOOLS,
  BACKGROUND_TOOLS,
  TOOL_CATEGORIES,
} from "../src/tool-filter.js";
import type { ToolRegistry } from "../src/dispatch.js";

/** Build a mock registry with the given tool names. */
function mockRegistry(
  tools: Array<{ name: string; description?: string; schema?: object }>,
): ToolRegistry {
  return {
    getTool(name) {
      const t = tools.find((tt) => tt.name === name);
      if (!t) return undefined;
      return { handler: async () => "ok" };
    },
    listTools() {
      return tools.map((t) => ({
        name: t.name,
        description: t.description ?? `Description for ${t.name}`,
        schema: (t.schema as any) ?? undefined,
      }));
    },
  };
}

/** Generate a large tool set that includes core + category + extra tools. */
function largeRegistry(): ToolRegistry {
  const names = new Set<string>();
  for (const name of CORE_TOOLS) names.add(name);
  for (const cat of TOOL_CATEGORIES) {
    for (const name of cat.toolNames) names.add(name);
  }
  // Add some extras to ensure >12 tools
  for (let i = 0; i < 10; i++) {
    names.add(`extra_tool_${i}`);
  }
  return mockRegistry(
    [...names].map((name) => ({ name, description: `Does ${name} things.` })),
  );
}

describe("selectTools", () => {
  it("returns all tools when registry has ≤12 tools", () => {
    const registry = mockRegistry([
      { name: "tool_a" },
      { name: "tool_b" },
      { name: "tool_c" },
    ]);
    const result = selectTools(registry, "hello", []);
    expect(result.tools).toHaveLength(3);
    expect(result.catalogNote).toBe("");
  });

  it("always includes CORE_TOOLS in selected tools", () => {
    const registry = largeRegistry();
    const result = selectTools(registry, "hello", []);
    const selectedNames = new Set(result.tools.map((t) => t.name));
    for (const coreName of CORE_TOOLS) {
      // Only check tools that are actually in the registry
      if (registry.listTools().some((t) => t.name === coreName)) {
        expect(selectedNames.has(coreName)).toBe(true);
      }
    }
  });

  it("includes BACKGROUND_TOOLS when isBackgroundDispatch is true", () => {
    const registry = largeRegistry();
    const result = selectTools(registry, "hello", [], { isBackgroundDispatch: true });
    const selectedNames = new Set(result.tools.map((t) => t.name));
    for (const bgName of BACKGROUND_TOOLS) {
      if (registry.listTools().some((t) => t.name === bgName)) {
        expect(selectedNames.has(bgName)).toBe(true);
      }
    }
  });

  it("activates browser tools when message contains URL-like words", () => {
    const registry = largeRegistry();
    const result = selectTools(registry, "check if google.com is up", []);
    const selectedNames = new Set(result.tools.map((t) => t.name));
    expect(selectedNames.has("browser_navigate")).toBe(true);
    expect(selectedNames.has("browser_screenshot")).toBe(true);
  });

  it("activates android tools when message mentions phone", () => {
    const registry = largeRegistry();
    const result = selectTools(registry, "take a screenshot of my phone", []);
    const selectedNames = new Set(result.tools.map((t) => t.name));
    expect(selectedNames.has("android_screenshot")).toBe(true);
    expect(selectedNames.has("android_tap")).toBe(true);
  });

  it("activates system tools when message mentions server/health", () => {
    const registry = largeRegistry();
    const result = selectTools(registry, "check server status", []);
    const selectedNames = new Set(result.tools.map((t) => t.name));
    expect(selectedNames.has("system_info")).toBe(true);
  });

  it("catalog note includes descriptions, not just names", () => {
    const registry = largeRegistry();
    const result = selectTools(registry, "hello", []);
    // There should be catalog-only tools since we have extras
    expect(result.catalogNote).toContain("<additional_tools>");
    expect(result.catalogNote).toContain("Call any of them directly");
    // Each catalog entry should have "name: description" format
    expect(result.catalogNote).toMatch(/- \w+: .+/);
    // Should NOT be a bare comma-separated list
    expect(result.catalogNote).not.toMatch(/\w+, \w+, \w+/);
  });

  it("catalog note descriptions are truncated to stay compact", () => {
    const longDesc = "A".repeat(200) + ". Second sentence.";
    const registry = mockRegistry([
      ...Array.from(CORE_TOOLS).map((name) => ({ name })),
      { name: "verbose_tool", description: longDesc },
      // Need >12 total
      ...Array.from({ length: 5 }, (_, i) => ({ name: `pad_${i}` })),
    ]);
    const result = selectTools(registry, "hello", []);
    // The long description should be truncated
    expect(result.catalogNote).not.toContain(longDesc);
    if (result.catalogNote.includes("verbose_tool")) {
      const line = result.catalogNote.split("\n").find((l) => l.includes("verbose_tool"))!;
      // name + ": " + description should be reasonable length
      expect(line.length).toBeLessThan(120);
    }
  });

  it("considers recent history for keyword matching", () => {
    const registry = largeRegistry();
    const result = selectTools(registry, "yes do it", [
      { content: "I want to browse a website" },
    ]);
    const selectedNames = new Set(result.tools.map((t) => t.name));
    expect(selectedNames.has("browser_navigate")).toBe(true);
  });

  it("activates cron tools for scheduling-related messages", () => {
    const registry = largeRegistry();
    const result = selectTools(registry, "remind me every 5 minutes to drink water", []);
    const selectedNames = new Set(result.tools.map((t) => t.name));
    expect(selectedNames.has("manage_cron")).toBe(true);
  });
});
