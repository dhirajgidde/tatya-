import type { PluginDefinition, PluginContext } from "@tatya/core";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

interface Contact {
  id: string;
  firstName: string;
  lastName?: string;
  nickname?: string;
  email?: string;
  phone?: string;
  address?: string;
  company?: string;
  birthday?: string;
  notes?: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

interface ContactsData {
  contacts: Contact[];
}

const DATA_PATH = "./data/contacts.json";

function loadData(): ContactsData {
  if (!existsSync(DATA_PATH)) return { contacts: [] };
  try {
    return JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return { contacts: [] };
  }
}

function saveData(data: ContactsData): void {
  mkdirSync(dirname(DATA_PATH), { recursive: true });
  writeFileSync(DATA_PATH, JSON.stringify(data, null, 2));
}

export function createContactsPlugin(): PluginDefinition {
  return {
    id: "tatya-contacts",
    name: "Contacts",

    async activate(ctx: PluginContext) {
      ctx.registerTool(
        "add_contact",
        "Add a new contact to the address book.",
        {
          type: "object",
          properties: {
            firstName: { type: "string", description: "First name" },
            lastName: { type: "string", description: "Last name" },
            nickname: { type: "string", description: "Nickname" },
            email: { type: "string", description: "Email address" },
            phone: { type: "string", description: "Phone number" },
            address: { type: "string", description: "Physical address" },
            company: { type: "string", description: "Company name" },
            birthday: { type: "string", description: "Birthday (YYYY-MM-DD)" },
            notes: { type: "string", description: "Notes about the contact" },
            tags: { type: "string", description: "Comma-separated tags" },
          },
          required: ["firstName"],
        },
        async (args) => {
          const data = loadData();
          const now = new Date().toISOString();
          const contact: Contact = {
            id: `con-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            firstName: String(args.firstName),
            lastName: args.lastName ? String(args.lastName) : undefined,
            nickname: args.nickname ? String(args.nickname) : undefined,
            email: args.email ? String(args.email) : undefined,
            phone: args.phone ? String(args.phone) : undefined,
            address: args.address ? String(args.address) : undefined,
            company: args.company ? String(args.company) : undefined,
            birthday: args.birthday ? String(args.birthday) : undefined,
            notes: args.notes ? String(args.notes) : undefined,
            tags: args.tags ? String(args.tags).split(",").map((t) => t.trim()) : undefined,
            createdAt: now,
            updatedAt: now,
          };
          data.contacts.push(contact);
          saveData(data);
          return JSON.stringify({ added: contact });
        },
      );

      ctx.registerTool(
        "search_contacts",
        "Search contacts by name, email, phone, company, or tag.",
        {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query (matches name, email, phone, company, tags)" },
          },
          required: ["query"],
        },
        async (args) => {
          const data = loadData();
          const q = String(args.query).toLowerCase();
          const results = data.contacts.filter((c) => {
            const fields = [
              c.firstName, c.lastName, c.nickname, c.email, c.phone,
              c.company, c.notes, ...(c.tags ?? []),
            ].filter(Boolean).map((f) => f!.toLowerCase());
            return fields.some((f) => f.includes(q));
          });
          return JSON.stringify({ count: results.length, contacts: results });
        },
      );

      ctx.registerTool(
        "update_contact",
        "Update an existing contact by ID.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Contact ID to update" },
            firstName: { type: "string", description: "New first name" },
            lastName: { type: "string", description: "New last name" },
            nickname: { type: "string", description: "New nickname" },
            email: { type: "string", description: "New email" },
            phone: { type: "string", description: "New phone" },
            address: { type: "string", description: "New address" },
            company: { type: "string", description: "New company" },
            birthday: { type: "string", description: "New birthday (YYYY-MM-DD)" },
            notes: { type: "string", description: "New notes" },
            tags: { type: "string", description: "New comma-separated tags" },
          },
          required: ["id"],
        },
        async (args) => {
          const data = loadData();
          const id = String(args.id);
          const contact = data.contacts.find((c) => c.id === id);
          if (!contact) return JSON.stringify({ error: `Contact not found: ${id}` });

          if (args.firstName) contact.firstName = String(args.firstName);
          if (args.lastName !== undefined) contact.lastName = args.lastName ? String(args.lastName) : undefined;
          if (args.nickname !== undefined) contact.nickname = args.nickname ? String(args.nickname) : undefined;
          if (args.email !== undefined) contact.email = args.email ? String(args.email) : undefined;
          if (args.phone !== undefined) contact.phone = args.phone ? String(args.phone) : undefined;
          if (args.address !== undefined) contact.address = args.address ? String(args.address) : undefined;
          if (args.company !== undefined) contact.company = args.company ? String(args.company) : undefined;
          if (args.birthday !== undefined) contact.birthday = args.birthday ? String(args.birthday) : undefined;
          if (args.notes !== undefined) contact.notes = args.notes ? String(args.notes) : undefined;
          if (args.tags !== undefined) contact.tags = args.tags ? String(args.tags).split(",").map((t) => t.trim()) : undefined;
          contact.updatedAt = new Date().toISOString();

          saveData(data);
          return JSON.stringify({ updated: contact });
        },
      );

      ctx.registerTool(
        "delete_contact",
        "Delete a contact by ID.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Contact ID to delete" },
          },
          required: ["id"],
        },
        async (args) => {
          const data = loadData();
          const id = String(args.id);
          const idx = data.contacts.findIndex((c) => c.id === id);
          if (idx === -1) return JSON.stringify({ error: `Contact not found: ${id}` });
          const removed = data.contacts.splice(idx, 1)[0];
          saveData(data);
          return JSON.stringify({ deleted: removed });
        },
      );

      ctx.registerTool(
        "list_contacts",
        "List all contacts, optionally filtered by tag.",
        {
          type: "object",
          properties: {
            tag: { type: "string", description: "Filter by tag" },
            limit: { type: "number", description: "Max contacts to return" },
          },
        },
        async (args) => {
          const data = loadData();
          let results = data.contacts;
          if (args.tag) {
            const tag = String(args.tag).toLowerCase();
            results = results.filter((c) => c.tags?.some((t) => t.toLowerCase() === tag));
          }
          results.sort((a, b) => a.firstName.localeCompare(b.firstName));
          if (args.limit) results = results.slice(0, Number(args.limit));
          return JSON.stringify({ count: results.length, contacts: results });
        },
      );

      ctx.logger.info("Contacts plugin activated (5 tools)");
    },
  };
}
