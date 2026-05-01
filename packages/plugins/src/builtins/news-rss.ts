import type { PluginDefinition, PluginContext } from "@tatya/core";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

interface FeedEntry {
  id: string;
  name: string;
  url: string;
  addedAt: string;
}

interface FeedData {
  feeds: FeedEntry[];
}

const DATA_PATH = "./data/rss-feeds.json";

function loadData(): FeedData {
  if (!existsSync(DATA_PATH)) return { feeds: [] };
  try {
    return JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return { feeds: [] };
  }
}

function saveData(data: FeedData): void {
  mkdirSync(dirname(DATA_PATH), { recursive: true });
  writeFileSync(DATA_PATH, JSON.stringify(data, null, 2));
}

interface ParsedItem {
  title: string;
  link: string;
  description: string;
  pubDate: string;
}

function parseRssItems(xml: string): ParsedItem[] {
  const items: ParsedItem[] = [];

  // Try RSS <item> elements
  const itemRegex = /<item[\s>]([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const title = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim() ?? "";
    const link = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim() ?? "";
    const desc = block.match(/<description[^>]*>([\s\S]*?)<\/description>/i)?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, "").trim() ?? "";
    const pubDate = block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1]?.trim() ?? "";
    items.push({ title, link, description: desc.slice(0, 300), pubDate });
  }

  // Try Atom <entry> elements if no RSS items found
  if (items.length === 0) {
    const entryRegex = /<entry[\s>]([\s\S]*?)<\/entry>/gi;
    while ((match = entryRegex.exec(xml)) !== null) {
      const block = match[1];
      const title = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim() ?? "";
      const link = block.match(/<link[^>]*href="([^"]*)"[^>]*\/?>/i)?.[1]?.trim() ?? "";
      const desc = block.match(/<(?:summary|content)[^>]*>([\s\S]*?)<\/(?:summary|content)>/i)?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, "").trim() ?? "";
      const pubDate = block.match(/<(?:published|updated)[^>]*>([\s\S]*?)<\/(?:published|updated)>/i)?.[1]?.trim() ?? "";
      items.push({ title, link, description: desc.slice(0, 300), pubDate });
    }
  }

  return items;
}

export function createNewsRssPlugin(): PluginDefinition {
  return {
    id: "tatya-news-rss",
    name: "News/RSS",

    async activate(ctx: PluginContext) {
      ctx.registerTool(
        "fetch_news",
        "Fetch and parse an RSS or Atom feed URL and return its articles.",
        {
          type: "object",
          properties: {
            url: { type: "string", description: "RSS/Atom feed URL" },
            limit: { type: "number", description: "Max articles to return (default 10)" },
          },
          required: ["url"],
        },
        async (args) => {
          const url = String(args.url);
          const limit = args.limit ? Number(args.limit) : 10;
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 15000);
          try {
            const res = await fetch(url, {
              signal: controller.signal,
              headers: { "User-Agent": "Tatya/1.0 (RSS Reader)" },
            });
            clearTimeout(timeoutId);
            if (!res.ok) return JSON.stringify({ error: `Feed returned ${res.status}` });
            const xml = await res.text();
            const items = parseRssItems(xml).slice(0, limit);
            return JSON.stringify({ url, count: items.length, articles: items });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `Feed fetch failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "manage_feeds",
        "Add, remove, or list saved RSS/Atom feeds.",
        {
          type: "object",
          properties: {
            action: { type: "string", description: "Action to perform", enum: ["add", "remove", "list"] },
            name: { type: "string", description: "Feed name (for add)" },
            url: { type: "string", description: "Feed URL (for add/remove)" },
          },
          required: ["action"],
        },
        async (args) => {
          const action = String(args.action);
          const data = loadData();

          if (action === "list") {
            return JSON.stringify({ feeds: data.feeds });
          }

          if (action === "add") {
            if (!args.url) return JSON.stringify({ error: "URL is required" });
            const url = String(args.url);
            if (data.feeds.some((f) => f.url === url)) {
              return JSON.stringify({ error: "Feed already saved" });
            }
            const entry: FeedEntry = {
              id: `feed-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              name: args.name ? String(args.name) : url,
              url,
              addedAt: new Date().toISOString(),
            };
            data.feeds.push(entry);
            saveData(data);
            return JSON.stringify({ added: entry });
          }

          if (action === "remove") {
            if (!args.url) return JSON.stringify({ error: "URL is required" });
            const url = String(args.url);
            const idx = data.feeds.findIndex((f) => f.url === url);
            if (idx === -1) return JSON.stringify({ error: "Feed not found" });
            const removed = data.feeds.splice(idx, 1)[0];
            saveData(data);
            return JSON.stringify({ removed });
          }

          return JSON.stringify({ error: `Unknown action: ${action}` });
        },
      );

      ctx.registerTool(
        "search_news",
        "Search across all saved RSS feeds for articles matching a keyword.",
        {
          type: "object",
          properties: {
            keyword: { type: "string", description: "Keyword to search for in article titles and descriptions" },
            limit: { type: "number", description: "Max results (default 10)" },
          },
          required: ["keyword"],
        },
        async (args) => {
          const keyword = String(args.keyword).toLowerCase();
          const limit = args.limit ? Number(args.limit) : 10;
          const data = loadData();
          if (data.feeds.length === 0) return JSON.stringify({ error: "No saved feeds. Use manage_feeds to add some first." });

          const allResults: Array<ParsedItem & { feedName: string }> = [];

          for (const feed of data.feeds) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 10000);
            try {
              const res = await fetch(feed.url, {
                signal: controller.signal,
                headers: { "User-Agent": "Tatya/1.0 (RSS Reader)" },
              });
              clearTimeout(timeoutId);
              if (!res.ok) continue;
              const xml = await res.text();
              const items = parseRssItems(xml);
              for (const item of items) {
                if (item.title.toLowerCase().includes(keyword) || item.description.toLowerCase().includes(keyword)) {
                  allResults.push({ ...item, feedName: feed.name });
                }
              }
            } catch {
              // Skip failed feeds
            }
          }

          const results = allResults.slice(0, limit);
          return JSON.stringify({ keyword, count: results.length, articles: results });
        },
      );

      ctx.logger.info("News/RSS plugin activated (3 tools)");
    },
  };
}
