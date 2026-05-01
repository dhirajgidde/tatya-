import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { existsSync, readFileSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { createSkillCreatorPlugin } from "../src/builtins/skill-creator.js";
import type { PluginContext, TatyaConfig } from "@tatya/core";
import { createLogger } from "@tatya/core";

const TEST_SKILLS_DIR = resolve("skills");

function createMockContext(): {
  ctx: PluginContext;
  tools: Map<string, { handler: (args: Record<string, unknown>) => Promise<string>; description: string }>;
} {
  const tools = new Map<string, { handler: (args: Record<string, unknown>) => Promise<string>; description: string }>();

  const mockConfig = {
    identity: { name: "Test", systemPrompt: "test" },
    llm: { defaultProvider: "mock", defaultModel: "mock-1", providers: {} },
    channels: {},
    gateway: { port: 3777, host: "127.0.0.1" },
    session: { storePath: "", transcriptDir: "" },
    memory: { enabled: false, dbPath: "", embeddingProvider: "" },
    cron: { enabled: false, storePath: "" },
  } as TatyaConfig;

  const ctx: PluginContext = {
    config: mockConfig,
    logger: createLogger("test-skill-creator"),
    registerTool: (name, desc, schemaOrHandler, handler?) => {
      const h = typeof schemaOrHandler === "function" ? schemaOrHandler : handler!;
      tools.set(name, { handler: h as (args: Record<string, unknown>) => Promise<string>, description: desc });
    },
    registerHook: vi.fn(),
    registerCommand: vi.fn(),
    registerGatewayMethod: vi.fn(),
    registerService: vi.fn(),
    registerHttpRoute: vi.fn(),
  };

  return { ctx, tools };
}

function cleanupSkill(name: string): void {
  const dir = join(TEST_SKILLS_DIR, name);
  if (existsSync(dir)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("skill-creator plugin", () => {
  beforeEach(() => {
    cleanupSkill("test-skill");
    cleanupSkill("greet-skill");
    cleanupSkill("math-skill");
  });

  afterEach(() => {
    cleanupSkill("test-skill");
    cleanupSkill("greet-skill");
    cleanupSkill("math-skill");
  });

  it("activates and registers management tools", async () => {
    const { ctx, tools } = createMockContext();
    const plugin = createSkillCreatorPlugin();
    await plugin.activate(ctx);

    expect(tools.has("create_skill")).toBe(true);
    expect(tools.has("list_skills")).toBe(true);
    expect(tools.has("remove_skill")).toBe(true);
    expect(tools.has("get_skill_template")).toBe(true);
  });

  it("creates a skill with tools", async () => {
    const { ctx, tools } = createMockContext();
    const plugin = createSkillCreatorPlugin();
    await plugin.activate(ctx);

    const createHandler = tools.get("create_skill")!.handler;
    const result = JSON.parse(
      await createHandler({
        name: "test-skill",
        description: "A test skill for unit testing",
        tags: "test,unit",
        tools: JSON.stringify([
          {
            name: "test_echo",
            description: "Echoes the input back",
            parameters: {
              message: { type: "string", description: "Message to echo", required: true },
            },
            implementation: 'return JSON.stringify({ echo: args.message });',
          },
        ]),
      }),
    );

    expect(result.created).toBe("test-skill");
    expect(result.tools_registered).toContain("test_echo");

    // Verify files were created
    const skillDir = join(TEST_SKILLS_DIR, "test-skill");
    expect(existsSync(join(skillDir, "SKILL.md"))).toBe(true);
    expect(existsSync(join(skillDir, "manifest.json"))).toBe(true);

    // Verify manifest content
    const manifest = JSON.parse(readFileSync(join(skillDir, "manifest.json"), "utf-8"));
    expect(manifest.name).toBe("test-skill");
    expect(manifest.description).toBe("A test skill for unit testing");
    expect(manifest.tags).toEqual(["test", "unit"]);
    expect(manifest.tools).toHaveLength(1);
    expect(manifest.tools[0].name).toBe("test_echo");
  });

  it("registers skill tools that actually work", async () => {
    const { ctx, tools } = createMockContext();
    const plugin = createSkillCreatorPlugin();
    await plugin.activate(ctx);

    const createHandler = tools.get("create_skill")!.handler;
    await createHandler({
      name: "greet-skill",
      description: "Greeting skill",
      tools: JSON.stringify([
        {
          name: "greet_user",
          description: "Greets a user by name",
          parameters: {
            name: { type: "string", description: "User name", required: true },
          },
          implementation: 'return JSON.stringify({ greeting: "Hello, " + args.name + "!" });',
        },
      ]),
    });

    // The tool should now be registered
    expect(tools.has("greet_user")).toBe(true);

    // Execute the dynamically created tool
    const greetHandler = tools.get("greet_user")!.handler;
    const result = JSON.parse(await greetHandler({ name: "World" }));
    expect(result.greeting).toBe("Hello, World!");
  });

  it("lists installed skills", async () => {
    const { ctx, tools } = createMockContext();
    const plugin = createSkillCreatorPlugin();
    await plugin.activate(ctx);

    // List should be empty initially (or only have pre-existing skills)
    const listHandler = tools.get("list_skills")!.handler;
    const emptyResult = JSON.parse(await listHandler({}));
    const initialCount = emptyResult.count || 0;

    // Create a skill
    const createHandler = tools.get("create_skill")!.handler;
    await createHandler({
      name: "test-skill",
      description: "A listed skill",
      tools: JSON.stringify([
        {
          name: "listed_tool",
          description: "A tool to list",
          parameters: {},
          implementation: 'return "ok";',
        },
      ]),
    });

    // Now list should show it
    const result = JSON.parse(await listHandler({}));
    expect(result.count).toBe(initialCount + 1);

    const skill = result.skills.find((s: { name: string }) => s.name === "test-skill");
    expect(skill).toBeDefined();
    expect(skill.description).toBe("A listed skill");
    expect(skill.tools).toContain("listed_tool");
  });

  it("removes a skill", async () => {
    const { ctx, tools } = createMockContext();
    const plugin = createSkillCreatorPlugin();
    await plugin.activate(ctx);

    // Create a skill first
    const createHandler = tools.get("create_skill")!.handler;
    await createHandler({
      name: "test-skill",
      description: "Skill to be removed",
      tools: JSON.stringify([
        {
          name: "removable_tool",
          description: "Will be removed",
          parameters: {},
          implementation: 'return "bye";',
        },
      ]),
    });

    const skillDir = join(TEST_SKILLS_DIR, "test-skill");
    expect(existsSync(skillDir)).toBe(true);

    // Remove it
    const removeHandler = tools.get("remove_skill")!.handler;
    const result = JSON.parse(await removeHandler({ name: "test-skill" }));
    expect(result.removed).toBe("test-skill");
    expect(existsSync(skillDir)).toBe(false);
  });

  it("prevents duplicate skill creation", async () => {
    const { ctx, tools } = createMockContext();
    const plugin = createSkillCreatorPlugin();
    await plugin.activate(ctx);

    const createHandler = tools.get("create_skill")!.handler;
    const toolsDef = JSON.stringify([
      {
        name: "dup_tool",
        description: "Dup tool",
        parameters: {},
        implementation: 'return "first";',
      },
    ]);

    await createHandler({ name: "test-skill", description: "First", tools: toolsDef });
    const result = JSON.parse(
      await createHandler({ name: "test-skill", description: "Second", tools: toolsDef }),
    );

    expect(result.error).toContain("already exists");
  });

  it("handles invalid tools JSON", async () => {
    const { ctx, tools } = createMockContext();
    const plugin = createSkillCreatorPlugin();
    await plugin.activate(ctx);

    const createHandler = tools.get("create_skill")!.handler;
    const result = JSON.parse(
      await createHandler({ name: "bad-skill", description: "Bad", tools: "not json" }),
    );

    expect(result.error).toContain("Invalid tools JSON");
  });

  it("returns error when removing non-existent skill", async () => {
    const { ctx, tools } = createMockContext();
    const plugin = createSkillCreatorPlugin();
    await plugin.activate(ctx);

    const removeHandler = tools.get("remove_skill")!.handler;
    const result = JSON.parse(await removeHandler({ name: "nonexistent-skill" }));
    expect(result.error).toContain("not found");
  });

  it("returns the skill template", async () => {
    const { ctx, tools } = createMockContext();
    const plugin = createSkillCreatorPlugin();
    await plugin.activate(ctx);

    const templateHandler = tools.get("get_skill_template")!.handler;
    const result = JSON.parse(await templateHandler({}));

    expect(result.template).toBeDefined();
    expect(result.template).toContain("skill-name");
    expect(result.template).toContain("## Purpose");
  });

  it("generates valid SKILL.md content", async () => {
    const { ctx, tools } = createMockContext();
    const plugin = createSkillCreatorPlugin();
    await plugin.activate(ctx);

    const createHandler = tools.get("create_skill")!.handler;
    await createHandler({
      name: "math-skill",
      description: "Basic math operations",
      tags: "math,utility",
      tools: JSON.stringify([
        {
          name: "add_numbers",
          description: "Add two numbers",
          parameters: {
            a: { type: "number", description: "First number", required: true },
            b: { type: "number", description: "Second number", required: true },
          },
          implementation: 'return JSON.stringify({ sum: Number(args.a) + Number(args.b) });',
        },
      ]),
    });

    const skillMd = readFileSync(join(TEST_SKILLS_DIR, "math-skill", "SKILL.md"), "utf-8");
    expect(skillMd).toContain("math-skill");
    expect(skillMd).toContain("Basic math operations");
    expect(skillMd).toContain("add_numbers");
    expect(skillMd).toContain("First number");
    expect(skillMd).toContain("Second number");
  });

  it("loads existing skills on activation", async () => {
    // First create a skill with one plugin instance
    const { ctx: ctx1, tools: tools1 } = createMockContext();
    const plugin1 = createSkillCreatorPlugin();
    await plugin1.activate(ctx1);

    await tools1.get("create_skill")!.handler({
      name: "test-skill",
      description: "Persistent skill",
      tools: JSON.stringify([
        {
          name: "persistent_tool",
          description: "Should persist across activations",
          parameters: {},
          implementation: 'return JSON.stringify({ persistent: true });',
        },
      ]),
    });

    // Now create a fresh plugin instance — it should load the existing skill
    const { ctx: ctx2, tools: tools2 } = createMockContext();
    const plugin2 = createSkillCreatorPlugin();
    await plugin2.activate(ctx2);

    // The tool from the previously created skill should be registered
    expect(tools2.has("persistent_tool")).toBe(true);

    const result = JSON.parse(await tools2.get("persistent_tool")!.handler({}));
    expect(result.persistent).toBe(true);
  });

  it("creates skill with multiple tools", async () => {
    const { ctx, tools } = createMockContext();
    const plugin = createSkillCreatorPlugin();
    await plugin.activate(ctx);

    const createHandler = tools.get("create_skill")!.handler;
    const result = JSON.parse(
      await createHandler({
        name: "math-skill",
        description: "Math operations",
        tools: JSON.stringify([
          {
            name: "math_add",
            description: "Add numbers",
            parameters: { a: { type: "number", description: "First", required: true }, b: { type: "number", description: "Second", required: true } },
            implementation: 'return JSON.stringify({ result: Number(args.a) + Number(args.b) });',
          },
          {
            name: "math_multiply",
            description: "Multiply numbers",
            parameters: { a: { type: "number", description: "First", required: true }, b: { type: "number", description: "Second", required: true } },
            implementation: 'return JSON.stringify({ result: Number(args.a) * Number(args.b) });',
          },
        ]),
      }),
    );

    expect(result.tools_registered).toHaveLength(2);
    expect(result.tools_registered).toContain("math_add");
    expect(result.tools_registered).toContain("math_multiply");

    // Test both tools work
    const addResult = JSON.parse(await tools.get("math_add")!.handler({ a: 3, b: 4 }));
    expect(addResult.result).toBe(7);

    const mulResult = JSON.parse(await tools.get("math_multiply")!.handler({ a: 3, b: 4 }));
    expect(mulResult.result).toBe(12);
  });
});
