import type { PluginDefinition, PluginContext } from "@tatya/core";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

interface ShoppingItem {
  id: string;
  name: string;
  quantity?: number;
  unit?: string;
  category?: string;
  checked: boolean;
  addedAt: string;
}

interface ShoppingList {
  id: string;
  name: string;
  items: ShoppingItem[];
  createdAt: string;
  updatedAt: string;
}

interface ShoppingData {
  lists: ShoppingList[];
}

const DATA_PATH = "./data/shopping-lists.json";

function loadData(): ShoppingData {
  if (!existsSync(DATA_PATH)) return { lists: [] };
  try {
    return JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return { lists: [] };
  }
}

function saveData(data: ShoppingData): void {
  mkdirSync(dirname(DATA_PATH), { recursive: true });
  writeFileSync(DATA_PATH, JSON.stringify(data, null, 2));
}

export function createShoppingListPlugin(): PluginDefinition {
  return {
    id: "tatya-shopping-list",
    name: "Shopping List",

    async activate(ctx: PluginContext) {
      ctx.registerTool(
        "create_shopping_list",
        "Create a new shopping list.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "List name (e.g. 'Groceries', 'Hardware Store')" },
          },
          required: ["name"],
        },
        async (args) => {
          const data = loadData();
          const now = new Date().toISOString();
          const list: ShoppingList = {
            id: `sl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            name: String(args.name),
            items: [],
            createdAt: now,
            updatedAt: now,
          };
          data.lists.push(list);
          saveData(data);
          return JSON.stringify({ created: list });
        },
      );

      ctx.registerTool(
        "add_shopping_item",
        "Add an item to a shopping list.",
        {
          type: "object",
          properties: {
            listId: { type: "string", description: "Shopping list ID" },
            name: { type: "string", description: "Item name" },
            quantity: { type: "number", description: "Quantity" },
            unit: { type: "string", description: "Unit (e.g. 'kg', 'pieces', 'liters')" },
            category: { type: "string", description: "Category (e.g. 'produce', 'dairy')" },
          },
          required: ["listId", "name"],
        },
        async (args) => {
          const data = loadData();
          const list = data.lists.find((l) => l.id === String(args.listId));
          if (!list) return JSON.stringify({ error: `List not found: ${args.listId}` });

          const item: ShoppingItem = {
            id: `si-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            name: String(args.name),
            quantity: args.quantity ? Number(args.quantity) : undefined,
            unit: args.unit ? String(args.unit) : undefined,
            category: args.category ? String(args.category) : undefined,
            checked: false,
            addedAt: new Date().toISOString(),
          };
          list.items.push(item);
          list.updatedAt = new Date().toISOString();
          saveData(data);
          return JSON.stringify({ added: item, listName: list.name });
        },
      );

      ctx.registerTool(
        "check_shopping_item",
        "Check or uncheck a shopping list item.",
        {
          type: "object",
          properties: {
            listId: { type: "string", description: "Shopping list ID" },
            itemId: { type: "string", description: "Item ID" },
            checked: { type: "string", description: "Set checked state (true/false). Defaults to true." },
          },
          required: ["listId", "itemId"],
        },
        async (args) => {
          const data = loadData();
          const list = data.lists.find((l) => l.id === String(args.listId));
          if (!list) return JSON.stringify({ error: `List not found: ${args.listId}` });
          const item = list.items.find((i) => i.id === String(args.itemId));
          if (!item) return JSON.stringify({ error: `Item not found: ${args.itemId}` });

          item.checked = args.checked !== undefined ? String(args.checked) !== "false" : true;
          list.updatedAt = new Date().toISOString();
          saveData(data);
          return JSON.stringify({ updated: item });
        },
      );

      ctx.registerTool(
        "remove_shopping_item",
        "Remove an item from a shopping list.",
        {
          type: "object",
          properties: {
            listId: { type: "string", description: "Shopping list ID" },
            itemId: { type: "string", description: "Item ID to remove" },
          },
          required: ["listId", "itemId"],
        },
        async (args) => {
          const data = loadData();
          const list = data.lists.find((l) => l.id === String(args.listId));
          if (!list) return JSON.stringify({ error: `List not found: ${args.listId}` });
          const idx = list.items.findIndex((i) => i.id === String(args.itemId));
          if (idx === -1) return JSON.stringify({ error: `Item not found: ${args.itemId}` });
          const removed = list.items.splice(idx, 1)[0];
          list.updatedAt = new Date().toISOString();
          saveData(data);
          return JSON.stringify({ removed });
        },
      );

      ctx.registerTool(
        "get_shopping_list",
        "Get a shopping list with all its items.",
        {
          type: "object",
          properties: {
            listId: { type: "string", description: "Shopping list ID (omit to list all lists)" },
          },
        },
        async (args) => {
          const data = loadData();
          if (args.listId) {
            const list = data.lists.find((l) => l.id === String(args.listId));
            if (!list) return JSON.stringify({ error: `List not found: ${args.listId}` });
            return JSON.stringify(list);
          }
          return JSON.stringify({
            count: data.lists.length,
            lists: data.lists.map((l) => ({
              id: l.id,
              name: l.name,
              itemCount: l.items.length,
              checkedCount: l.items.filter((i) => i.checked).length,
              updatedAt: l.updatedAt,
            })),
          });
        },
      );

      ctx.registerTool(
        "clear_checked_items",
        "Remove all checked items from a shopping list.",
        {
          type: "object",
          properties: {
            listId: { type: "string", description: "Shopping list ID" },
          },
          required: ["listId"],
        },
        async (args) => {
          const data = loadData();
          const list = data.lists.find((l) => l.id === String(args.listId));
          if (!list) return JSON.stringify({ error: `List not found: ${args.listId}` });
          const before = list.items.length;
          list.items = list.items.filter((i) => !i.checked);
          list.updatedAt = new Date().toISOString();
          saveData(data);
          return JSON.stringify({ cleared: before - list.items.length, remaining: list.items.length });
        },
      );

      ctx.registerTool(
        "delete_shopping_list",
        "Delete an entire shopping list.",
        {
          type: "object",
          properties: {
            listId: { type: "string", description: "Shopping list ID to delete" },
          },
          required: ["listId"],
        },
        async (args) => {
          const data = loadData();
          const idx = data.lists.findIndex((l) => l.id === String(args.listId));
          if (idx === -1) return JSON.stringify({ error: `List not found: ${args.listId}` });
          const removed = data.lists.splice(idx, 1)[0];
          saveData(data);
          return JSON.stringify({ deleted: { id: removed.id, name: removed.name } });
        },
      );

      ctx.logger.info("Shopping list plugin activated (7 tools)");
    },
  };
}
