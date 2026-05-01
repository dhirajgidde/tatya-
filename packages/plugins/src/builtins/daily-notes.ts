import { readFile, writeFile, appendFile, mkdir, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { PluginDefinition, PluginContext } from "@tatya/core";

export interface DailyNotesOptions {
  notesDir?: string;
}

function formatDate(date?: string): { yyyymm: string; yyyymmdd: string } {
  const d = date ? new Date(date.replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3")) : new Date();
  const yyyymm = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}`;
  const yyyymmdd = `${yyyymm}${String(d.getDate()).padStart(2, "0")}`;
  return { yyyymm, yyyymmdd };
}

export function createDailyNotesPlugin(options?: DailyNotesOptions): PluginDefinition {
  const notesDir = options?.notesDir ?? "./data/memory/notes";

  return {
    id: "tatya-daily-notes",
    name: "Daily Notes",

    async activate(ctx: PluginContext) {
      // read_daily_note
      ctx.registerTool(
        "read_daily_note",
        "Read a daily note file. Defaults to today. Date format: YYYYMMDD.",
        {
          type: "object",
          properties: {
            date: { type: "string", description: "Date in YYYYMMDD format (defaults to today)" },
          },
        },
        async (args) => {
          const { yyyymm, yyyymmdd } = formatDate(args.date as string | undefined);
          const filePath = resolve(notesDir, yyyymm, `${yyyymmdd}.md`);
          if (!existsSync(filePath)) {
            return `No daily note found for ${yyyymmdd}.`;
          }
          const content = await readFile(filePath, "utf-8");
          return content;
        },
      );

      // append_daily_note
      ctx.registerTool(
        "append_daily_note",
        "Append a timestamped entry to a daily note. Creates the file if it doesn't exist.",
        {
          type: "object",
          properties: {
            text: { type: "string", description: "Text to append to the daily note" },
            date: { type: "string", description: "Date in YYYYMMDD format (defaults to today)" },
          },
          required: ["text"],
        },
        async (args) => {
          const text = args.text as string;
          const { yyyymm, yyyymmdd } = formatDate(args.date as string | undefined);
          const dirPath = resolve(notesDir, yyyymm);
          const filePath = resolve(dirPath, `${yyyymmdd}.md`);

          await mkdir(dirPath, { recursive: true });

          const timestamp = new Date().toISOString().slice(11, 19);
          const entry = `\n- [${timestamp}] ${text}\n`;

          if (!existsSync(filePath)) {
            await writeFile(filePath, `# Daily Note — ${yyyymmdd}\n${entry}`, "utf-8");
          } else {
            await appendFile(filePath, entry, "utf-8");
          }

          return `Appended to daily note ${yyyymmdd}.`;
        },
      );

      // list_daily_notes
      ctx.registerTool(
        "list_daily_notes",
        "List recent daily note dates. Returns dates that have notes.",
        {
          type: "object",
          properties: {
            limit: { type: "string", description: "Maximum number of dates to return (default: 10)" },
          },
        },
        async (args) => {
          const limit = parseInt(args.limit as string, 10) || 10;
          const dates: string[] = [];

          if (!existsSync(notesDir)) {
            return "No daily notes found.";
          }

          try {
            const months = await readdir(notesDir);
            // Sort descending (most recent first)
            const sortedMonths = months.filter((m) => /^\d{6}$/.test(m)).sort().reverse();

            for (const month of sortedMonths) {
              if (dates.length >= limit) break;
              const monthDir = resolve(notesDir, month);
              const files = await readdir(monthDir);
              const noteFiles = files
                .filter((f) => f.endsWith(".md"))
                .map((f) => f.replace(".md", ""))
                .sort()
                .reverse();
              for (const date of noteFiles) {
                if (dates.length >= limit) break;
                dates.push(date);
              }
            }
          } catch {
            return "Error scanning notes directory.";
          }

          if (dates.length === 0) return "No daily notes found.";
          return JSON.stringify(dates);
        },
      );

      ctx.logger.info("3 daily notes tools registered");
    },
  };
}
