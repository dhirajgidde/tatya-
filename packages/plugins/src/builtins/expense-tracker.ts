import type { PluginDefinition, PluginContext } from "@tatya/core";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

interface Expense {
  id: string;
  amount: number;
  category: string;
  description: string;
  date: string;
  currency: string;
  createdAt: string;
}

interface ExpenseData {
  expenses: Expense[];
}

const DATA_PATH = "./data/expenses.json";

function loadData(): ExpenseData {
  if (!existsSync(DATA_PATH)) return { expenses: [] };
  try {
    return JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return { expenses: [] };
  }
}

function saveData(data: ExpenseData): void {
  mkdirSync(dirname(DATA_PATH), { recursive: true });
  writeFileSync(DATA_PATH, JSON.stringify(data, null, 2));
}

export function createExpenseTrackerPlugin(): PluginDefinition {
  return {
    id: "tatya-expense-tracker",
    name: "Expense Tracker",

    async activate(ctx: PluginContext) {
      // log_expense
      ctx.registerTool(
        "log_expense",
        "Log a new expense with amount, category, and description.",
        {
          type: "object",
          properties: {
            amount: { type: "number", description: "Expense amount" },
            category: { type: "string", description: "Expense category (e.g. food, transport, utilities)" },
            description: { type: "string", description: "Description of the expense" },
            date: { type: "string", description: "Date of expense (YYYY-MM-DD). Defaults to today." },
            currency: { type: "string", description: "Currency code (e.g. USD, EUR). Defaults to USD." },
          },
          required: ["amount", "category", "description"],
        },
        async (args) => {
          const data = loadData();
          const expense: Expense = {
            id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            amount: Number(args.amount),
            category: String(args.category),
            description: String(args.description),
            date: args.date ? String(args.date) : new Date().toISOString().slice(0, 10),
            currency: args.currency ? String(args.currency) : "USD",
            createdAt: new Date().toISOString(),
          };
          data.expenses.push(expense);
          saveData(data);
          return JSON.stringify({ logged: expense });
        },
      );

      // get_expenses
      ctx.registerTool(
        "get_expenses",
        "List and filter expenses by category, date range, or limit.",
        {
          type: "object",
          properties: {
            category: { type: "string", description: "Filter by category" },
            startDate: { type: "string", description: "Filter from date (YYYY-MM-DD)" },
            endDate: { type: "string", description: "Filter to date (YYYY-MM-DD)" },
            limit: { type: "number", description: "Max number of expenses to return" },
          },
        },
        async (args) => {
          const data = loadData();
          let results = data.expenses;

          if (args.category) {
            const cat = String(args.category).toLowerCase();
            results = results.filter((e) => e.category.toLowerCase() === cat);
          }
          if (args.startDate) {
            const start = String(args.startDate);
            results = results.filter((e) => e.date >= start);
          }
          if (args.endDate) {
            const end = String(args.endDate);
            results = results.filter((e) => e.date <= end);
          }

          // Sort newest first
          results.sort((a, b) => b.date.localeCompare(a.date));

          if (args.limit) {
            results = results.slice(0, Number(args.limit));
          }

          return JSON.stringify({ count: results.length, expenses: results });
        },
      );

      // expense_summary
      ctx.registerTool(
        "expense_summary",
        "Get expense totals grouped by category for a given period.",
        {
          type: "object",
          properties: {
            period: { type: "string", description: "Period: week, month, year, or all", enum: ["week", "month", "year", "all"] },
            startDate: { type: "string", description: "Custom start date (YYYY-MM-DD)" },
            endDate: { type: "string", description: "Custom end date (YYYY-MM-DD)" },
          },
        },
        async (args) => {
          const data = loadData();
          let results = data.expenses;

          // Calculate date range from period
          const now = new Date();
          let startDate = args.startDate ? String(args.startDate) : "";
          const endDate = args.endDate ? String(args.endDate) : now.toISOString().slice(0, 10);

          if (!args.startDate && args.period && args.period !== "all") {
            const d = new Date(now);
            if (args.period === "week") d.setDate(d.getDate() - 7);
            else if (args.period === "month") d.setMonth(d.getMonth() - 1);
            else if (args.period === "year") d.setFullYear(d.getFullYear() - 1);
            startDate = d.toISOString().slice(0, 10);
          }

          if (startDate) results = results.filter((e) => e.date >= startDate);
          if (endDate) results = results.filter((e) => e.date <= endDate);

          // Group by category
          const byCategory: Record<string, { total: number; count: number }> = {};
          let grandTotal = 0;

          for (const e of results) {
            if (!byCategory[e.category]) byCategory[e.category] = { total: 0, count: 0 };
            byCategory[e.category].total += e.amount;
            byCategory[e.category].count += 1;
            grandTotal += e.amount;
          }

          return JSON.stringify({
            period: args.period ?? "custom",
            startDate: startDate || undefined,
            endDate,
            categories: byCategory,
            grandTotal,
            totalExpenses: results.length,
          });
        },
      );

      // delete_expense
      ctx.registerTool(
        "delete_expense",
        "Delete an expense by its ID.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Expense ID to delete" },
          },
          required: ["id"],
        },
        async (args) => {
          const data = loadData();
          const id = String(args.id);
          const idx = data.expenses.findIndex((e) => e.id === id);
          if (idx === -1) {
            return JSON.stringify({ error: `Expense not found: ${id}` });
          }
          const removed = data.expenses.splice(idx, 1)[0];
          saveData(data);
          return JSON.stringify({ deleted: removed });
        },
      );

      ctx.logger.info("Expense tracker plugin activated (4 tools)");
    },
  };
}
