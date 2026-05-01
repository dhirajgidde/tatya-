import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createExpenseTrackerPlugin } from "../src/builtins/expense-tracker.js";
import type { PluginContext, TatyaConfig } from "@tatya/core";
import { createLogger } from "@tatya/core";
import { existsSync, rmSync, mkdirSync } from "node:fs";

function createMockContext(): {
  ctx: PluginContext;
  tools: Map<string, { handler: (args: Record<string, unknown>) => Promise<string> }>;
} {
  const tools = new Map<string, { handler: (args: Record<string, unknown>) => Promise<string> }>();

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
    logger: createLogger("test-expense-tracker"),
    registerTool: (name, _desc, schemaOrHandler, handler?) => {
      const h = typeof schemaOrHandler === "function" ? schemaOrHandler : handler!;
      tools.set(name, { handler: h as (args: Record<string, unknown>) => Promise<string> });
    },
    registerHook: vi.fn(),
    registerCommand: vi.fn(),
    registerGatewayMethod: vi.fn(),
    registerService: vi.fn(),
    registerHttpRoute: vi.fn(),
  };

  return { ctx, tools };
}

describe("expense-tracker plugin", () => {
  beforeEach(() => {
    if (existsSync("./data/expenses.json")) rmSync("./data/expenses.json");
  });

  afterEach(() => {
    if (existsSync("./data/expenses.json")) rmSync("./data/expenses.json");
  });

  it("activates and registers 4 tools", async () => {
    const { ctx, tools } = createMockContext();
    const plugin = createExpenseTrackerPlugin();
    await plugin.activate(ctx);

    expect(tools.has("log_expense")).toBe(true);
    expect(tools.has("get_expenses")).toBe(true);
    expect(tools.has("expense_summary")).toBe(true);
    expect(tools.has("delete_expense")).toBe(true);
  });

  it("logs and retrieves an expense", async () => {
    const { ctx, tools } = createMockContext();
    await createExpenseTrackerPlugin().activate(ctx);

    const logResult = JSON.parse(
      await tools.get("log_expense")!.handler({
        amount: 42.5,
        category: "food",
        description: "Lunch",
        date: "2025-01-15",
        currency: "USD",
      }),
    );
    expect(logResult.logged.amount).toBe(42.5);
    expect(logResult.logged.category).toBe("food");
    expect(logResult.logged.id).toBeTruthy();

    const getResult = JSON.parse(await tools.get("get_expenses")!.handler({}));
    expect(getResult.count).toBe(1);
    expect(getResult.expenses[0].description).toBe("Lunch");
  });

  it("filters expenses by category", async () => {
    const { ctx, tools } = createMockContext();
    await createExpenseTrackerPlugin().activate(ctx);

    const log = tools.get("log_expense")!.handler;
    await log({ amount: 10, category: "food", description: "Snack" });
    await log({ amount: 50, category: "transport", description: "Uber" });
    await log({ amount: 20, category: "food", description: "Coffee" });

    const result = JSON.parse(
      await tools.get("get_expenses")!.handler({ category: "food" }),
    );
    expect(result.count).toBe(2);
    expect(result.expenses.every((e: { category: string }) => e.category === "food")).toBe(true);
  });

  it("filters expenses by date range", async () => {
    const { ctx, tools } = createMockContext();
    await createExpenseTrackerPlugin().activate(ctx);

    const log = tools.get("log_expense")!.handler;
    await log({ amount: 10, category: "food", description: "Jan", date: "2025-01-10" });
    await log({ amount: 20, category: "food", description: "Feb", date: "2025-02-15" });
    await log({ amount: 30, category: "food", description: "Mar", date: "2025-03-20" });

    const result = JSON.parse(
      await tools.get("get_expenses")!.handler({ startDate: "2025-02-01", endDate: "2025-02-28" }),
    );
    expect(result.count).toBe(1);
    expect(result.expenses[0].description).toBe("Feb");
  });

  it("limits number of results", async () => {
    const { ctx, tools } = createMockContext();
    await createExpenseTrackerPlugin().activate(ctx);

    const log = tools.get("log_expense")!.handler;
    for (let i = 0; i < 5; i++) {
      await log({ amount: i * 10, category: "misc", description: `Item ${i}` });
    }

    const result = JSON.parse(
      await tools.get("get_expenses")!.handler({ limit: 2 }),
    );
    expect(result.count).toBe(2);
  });

  it("calculates expense summary by category", async () => {
    const { ctx, tools } = createMockContext();
    await createExpenseTrackerPlugin().activate(ctx);

    const log = tools.get("log_expense")!.handler;
    await log({ amount: 10, category: "food", description: "A", date: "2025-01-01" });
    await log({ amount: 20, category: "food", description: "B", date: "2025-01-02" });
    await log({ amount: 50, category: "transport", description: "C", date: "2025-01-03" });

    const result = JSON.parse(
      await tools.get("expense_summary")!.handler({ period: "all" }),
    );
    expect(result.categories.food.total).toBe(30);
    expect(result.categories.food.count).toBe(2);
    expect(result.categories.transport.total).toBe(50);
    expect(result.grandTotal).toBe(80);
    expect(result.totalExpenses).toBe(3);
  });

  it("deletes an expense", async () => {
    const { ctx, tools } = createMockContext();
    await createExpenseTrackerPlugin().activate(ctx);

    const logResult = JSON.parse(
      await tools.get("log_expense")!.handler({
        amount: 100,
        category: "misc",
        description: "To delete",
      }),
    );
    const id = logResult.logged.id;

    const deleteResult = JSON.parse(
      await tools.get("delete_expense")!.handler({ id }),
    );
    expect(deleteResult.deleted.id).toBe(id);

    const getResult = JSON.parse(await tools.get("get_expenses")!.handler({}));
    expect(getResult.count).toBe(0);
  });

  it("returns error when deleting non-existent expense", async () => {
    const { ctx, tools } = createMockContext();
    await createExpenseTrackerPlugin().activate(ctx);

    const result = JSON.parse(
      await tools.get("delete_expense")!.handler({ id: "nonexistent" }),
    );
    expect(result.error).toContain("not found");
  });

  it("defaults currency to USD and date to today", async () => {
    const { ctx, tools } = createMockContext();
    await createExpenseTrackerPlugin().activate(ctx);

    const result = JSON.parse(
      await tools.get("log_expense")!.handler({
        amount: 5,
        category: "misc",
        description: "Test defaults",
      }),
    );
    expect(result.logged.currency).toBe("USD");
    expect(result.logged.date).toBe(new Date().toISOString().slice(0, 10));
  });
});
