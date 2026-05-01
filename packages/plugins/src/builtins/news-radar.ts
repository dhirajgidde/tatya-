import type { PluginDefinition, PluginContext } from "@tatya/core";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";

export interface NewsRadarOptions {
  channelSender?: (channelId: string, to: string, message: string) => Promise<void>;
  memoryStore?: {
    add(content: string, source?: string, sessionKey?: string, metadata?: Record<string, unknown>, options?: { tags?: string[]; importance?: number; pinned?: boolean }): Promise<string>;
    search(query: string, options?: { limit?: number; tags?: string[] }): Promise<Array<{ entry: { content: string; tags: string[] }; chunkText: string; score: number }>>;
  };
}

interface TrackedTopic {
  id: string;
  name: string;
  keywords: string[];
  sources: string[];          // RSS feed URLs or "web" for web search
  schedule?: string;          // cron-like: "daily", "weekly", "hourly"
  channelId?: string;
  to?: string;
  createdAt: string;
  lastDigestAt?: string;
}

interface SeenArticle {
  hash: string;
  title: string;
  url: string;
  topic: string;
  seenAt: string;
}

interface RadarData {
  topics: TrackedTopic[];
  seen: SeenArticle[];
}

const DATA_PATH = "./data/news-radar.json";
const MAX_SEEN = 5000;

function loadData(): RadarData {
  if (!existsSync(DATA_PATH)) return { topics: [], seen: [] };
  try {
    return JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return { topics: [], seen: [] };
  }
}

function saveData(data: RadarData): void {
  mkdirSync(dirname(DATA_PATH), { recursive: true });
  writeFileSync(DATA_PATH, JSON.stringify(data, null, 2));
}

function hashString(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

interface ParsedArticle {
  title: string;
  link: string;
  description: string;
  pubDate: string;
}

function parseRssItems(xml: string): ParsedArticle[] {
  const items: ParsedArticle[] = [];

  // RSS <item>
  const itemRegex = /<item[\s>]([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const title = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim() ?? "";
    const link = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i)?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim() ?? "";
    const desc = block.match(/<description[^>]*>([\s\S]*?)<\/description>/i)?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, "").trim() ?? "";
    const pubDate = block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1]?.trim() ?? "";
    items.push({ title, link, description: desc.slice(0, 500), pubDate });
  }

  // Atom <entry>
  if (items.length === 0) {
    const entryRegex = /<entry[\s>]([\s\S]*?)<\/entry>/gi;
    while ((match = entryRegex.exec(xml)) !== null) {
      const block = match[1];
      const title = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim() ?? "";
      const link = block.match(/<link[^>]*href="([^"]*)"[^>]*\/?>/i)?.[1]?.trim() ?? "";
      const desc = block.match(/<(?:summary|content)[^>]*>([\s\S]*?)<\/(?:summary|content)>/i)?.[1]?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, "").trim() ?? "";
      const pubDate = block.match(/<(?:published|updated)[^>]*>([\s\S]*?)<\/(?:published|updated)>/i)?.[1]?.trim() ?? "";
      items.push({ title, link, description: desc.slice(0, 500), pubDate });
    }
  }

  return items;
}

async function fetchWithTimeout(url: string, timeoutMs = 15000): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "Tatya/1.0 (News Radar)" },
    });
    clearTimeout(timeoutId);
    return res;
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

async function searchDDG(query: string, maxResults = 8): Promise<Array<{ title: string; url: string; snippet: string }>> {
  const url = "https://html.duckduckgo.com/html/";
  const body = `q=${encodeURIComponent(query)}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    const html = await res.text();
    const results: Array<{ title: string; url: string; snippet: string }> = [];
    const resultRegex = /<a[^>]+class="result__a"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
    let match;
    while ((match = resultRegex.exec(html)) !== null && results.length < maxResults) {
      const rawUrl = match[1];
      const title = match[2].replace(/<[^>]+>/g, "").trim();
      const snippet = match[3].replace(/<[^>]+>/g, "").trim();
      const uddg = new URL(rawUrl, "https://duckduckgo.com").searchParams.get("uddg");
      results.push({ title, url: uddg ?? rawUrl, snippet });
    }
    return results;
  } catch {
    return [];
  }
}

function matchesKeywords(text: string, keywords: string[]): boolean {
  const lower = text.toLowerCase();
  return keywords.some((kw) => lower.includes(kw.toLowerCase()));
}

function analyzeSentiment(text: string): { label: string; score: number } {
  const lower = text.toLowerCase();
  const positiveWords = ["breakthrough", "success", "growth", "improve", "launch", "innovation", "milestone", "achieve", "gain", "advance", "boost", "rise", "surge", "record", "win", "profit", "benefit", "opportunity", "progress", "upgrade"];
  const negativeWords = ["crash", "fail", "decline", "loss", "risk", "threat", "crisis", "drop", "fall", "cut", "layoff", "shutdown", "breach", "hack", "scandal", "bankrupt", "lawsuit", "fraud", "controversy", "warning"];

  let posScore = 0;
  let negScore = 0;
  for (const w of positiveWords) { if (lower.includes(w)) posScore++; }
  for (const w of negativeWords) { if (lower.includes(w)) negScore++; }

  const total = posScore + negScore;
  if (total === 0) return { label: "neutral", score: 0 };
  const score = (posScore - negScore) / total;
  if (score > 0.2) return { label: "positive", score };
  if (score < -0.2) return { label: "negative", score };
  return { label: "mixed", score };
}

export function createNewsRadarPlugin(options?: NewsRadarOptions): PluginDefinition {
  let checkerInterval: ReturnType<typeof setInterval> | undefined;

  return {
    id: "tatya-news-radar",
    name: "News & Topic Radar",

    async activate(ctx: PluginContext) {
      // Tool 1: track_topic - Add a topic to monitor
      ctx.registerTool(
        "track_topic",
        "Start tracking a topic for news monitoring. Define keywords, RSS sources, and optional delivery schedule.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Topic name (e.g. 'AI Research', 'Crypto Markets')" },
            keywords: { type: "string", description: "Comma-separated keywords to match (e.g. 'artificial intelligence,LLM,GPT,Claude')" },
            sources: { type: "string", description: "Comma-separated RSS feed URLs, or 'web' for DuckDuckGo search. Mix allowed." },
            schedule: { type: "string", description: "Delivery schedule: 'hourly', 'daily', 'weekly' (default: none, on-demand only)" },
            channelId: { type: "string", description: "Channel ID for scheduled delivery (e.g. 'telegram')" },
            to: { type: "string", description: "Recipient ID for scheduled delivery" },
          },
          required: ["name", "keywords"],
        },
        async (args) => {
          const data = loadData();
          const name = String(args.name);
          const keywords = String(args.keywords).split(",").map((k) => k.trim()).filter(Boolean);
          const sources = args.sources ? String(args.sources).split(",").map((s) => s.trim()).filter(Boolean) : ["web"];

          // Check for duplicate topic name
          if (data.topics.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
            return JSON.stringify({ error: `Topic '${name}' already exists. Use update_topic or remove it first.` });
          }

          const topic: TrackedTopic = {
            id: `topic-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            name,
            keywords,
            sources,
            schedule: args.schedule ? String(args.schedule) : undefined,
            channelId: args.channelId ? String(args.channelId) : undefined,
            to: args.to ? String(args.to) : undefined,
            createdAt: new Date().toISOString(),
          };

          data.topics.push(topic);
          saveData(data);
          return JSON.stringify({ tracked: topic });
        },
      );

      // Tool 2: untrack_topic - Remove a tracked topic
      ctx.registerTool(
        "untrack_topic",
        "Stop tracking a topic and remove it from the radar.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Topic name to remove" },
          },
          required: ["name"],
        },
        async (args) => {
          const data = loadData();
          const name = String(args.name).toLowerCase();
          const idx = data.topics.findIndex((t) => t.name.toLowerCase() === name);
          if (idx === -1) return JSON.stringify({ error: `Topic not found: ${args.name}` });
          const removed = data.topics.splice(idx, 1)[0];
          saveData(data);
          return JSON.stringify({ removed });
        },
      );

      // Tool 3: list_topics - Show all tracked topics
      ctx.registerTool(
        "list_topics",
        "List all tracked topics with their keywords, sources, and schedules.",
        {
          type: "object",
          properties: {},
        },
        async () => {
          const data = loadData();
          return JSON.stringify({ count: data.topics.length, topics: data.topics });
        },
      );

      // Tool 4: update_topic - Modify a tracked topic
      ctx.registerTool(
        "update_topic",
        "Update keywords, sources, or schedule for an existing tracked topic.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Topic name to update" },
            keywords: { type: "string", description: "New comma-separated keywords (replaces existing)" },
            sources: { type: "string", description: "New comma-separated sources (replaces existing)" },
            schedule: { type: "string", description: "New schedule: 'hourly', 'daily', 'weekly', or 'none' to disable" },
            channelId: { type: "string", description: "Channel ID for delivery" },
            to: { type: "string", description: "Recipient ID for delivery" },
          },
          required: ["name"],
        },
        async (args) => {
          const data = loadData();
          const name = String(args.name).toLowerCase();
          const topic = data.topics.find((t) => t.name.toLowerCase() === name);
          if (!topic) return JSON.stringify({ error: `Topic not found: ${args.name}` });

          if (args.keywords) topic.keywords = String(args.keywords).split(",").map((k) => k.trim()).filter(Boolean);
          if (args.sources) topic.sources = String(args.sources).split(",").map((s) => s.trim()).filter(Boolean);
          if (args.schedule) topic.schedule = String(args.schedule) === "none" ? undefined : String(args.schedule);
          if (args.channelId) topic.channelId = String(args.channelId);
          if (args.to) topic.to = String(args.to);

          saveData(data);
          return JSON.stringify({ updated: topic });
        },
      );

      // Tool 5: fetch_topic_news - Get news for a specific topic NOW
      ctx.registerTool(
        "fetch_topic_news",
        "Fetch latest news for a tracked topic (or ad-hoc keywords). Searches RSS feeds and/or web, deduplicates results, and includes sentiment analysis.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Tracked topic name to fetch news for" },
            keywords: { type: "string", description: "Ad-hoc keywords (if no topic name provided)" },
            sources: { type: "string", description: "Ad-hoc sources (if no topic name provided)" },
            limit: { type: "number", description: "Max articles to return (default: 15)" },
            include_sentiment: { type: "string", description: "Include sentiment analysis per article (true/false, default: true)" },
          },
        },
        async (args) => {
          const data = loadData();
          const limit = args.limit ? Number(args.limit) : 15;
          const includeSentiment = args.include_sentiment !== "false";

          let keywords: string[];
          let sources: string[];

          if (args.name) {
            const topic = data.topics.find((t) => t.name.toLowerCase() === String(args.name).toLowerCase());
            if (!topic) return JSON.stringify({ error: `Topic not found: ${args.name}` });
            keywords = topic.keywords;
            sources = topic.sources;
          } else if (args.keywords) {
            keywords = String(args.keywords).split(",").map((k) => k.trim()).filter(Boolean);
            sources = args.sources ? String(args.sources).split(",").map((s) => s.trim()).filter(Boolean) : ["web"];
          } else {
            return JSON.stringify({ error: "Provide either a topic name or keywords" });
          }

          const seenHashes = new Set(data.seen.map((s) => s.hash));
          const articles: Array<{
            title: string;
            url: string;
            description: string;
            source: string;
            pubDate?: string;
            sentiment?: { label: string; score: number };
          }> = [];

          // Fetch from RSS sources
          for (const src of sources) {
            if (src.toLowerCase() === "web") continue; // handled separately

            try {
              const res = await fetchWithTimeout(src);
              if (!res.ok) continue;
              const xml = await res.text();
              const items = parseRssItems(xml);

              for (const item of items) {
                const combined = `${item.title} ${item.description}`;
                if (!matchesKeywords(combined, keywords)) continue;

                const artHash = hashString(`${item.title}${item.link}`);
                if (seenHashes.has(artHash)) continue;
                seenHashes.add(artHash);

                const article: typeof articles[number] = {
                  title: item.title,
                  url: item.link,
                  description: item.description,
                  source: src,
                  pubDate: item.pubDate || undefined,
                };
                if (includeSentiment) {
                  article.sentiment = analyzeSentiment(combined);
                }
                articles.push(article);

                // Track as seen
                data.seen.push({ hash: artHash, title: item.title, url: item.link, topic: keywords[0], seenAt: new Date().toISOString() });
              }
            } catch {
              // Skip failed feeds
            }
          }

          // Fetch from web search
          if (sources.some((s) => s.toLowerCase() === "web")) {
            const searchQuery = keywords.join(" ") + " news";
            const webResults = await searchDDG(searchQuery, limit);

            for (const result of webResults) {
              const artHash = hashString(`${result.title}${result.url}`);
              if (seenHashes.has(artHash)) continue;
              seenHashes.add(artHash);

              const article: typeof articles[number] = {
                title: result.title,
                url: result.url,
                description: result.snippet,
                source: "web-search",
              };
              if (includeSentiment) {
                article.sentiment = analyzeSentiment(`${result.title} ${result.snippet}`);
              }
              articles.push(article);

              data.seen.push({ hash: artHash, title: result.title, url: result.url, topic: keywords[0], seenAt: new Date().toISOString() });
            }
          }

          // Trim seen list to prevent unbounded growth
          if (data.seen.length > MAX_SEEN) {
            data.seen = data.seen.slice(-MAX_SEEN);
          }
          saveData(data);

          // Store digest in memory if available
          if (options?.memoryStore && articles.length > 0) {
            const topicName = args.name ? String(args.name) : keywords.join(", ");
            const summary = articles.slice(0, 5).map((a) => `- ${a.title}`).join("\n");
            await options.memoryStore.add(
              `News digest for "${topicName}" (${new Date().toISOString().slice(0, 10)}):\n${summary}\n(${articles.length} articles total)`,
              "news-radar",
              undefined,
              undefined,
              { tags: ["news", "digest", topicName.toLowerCase().replace(/\s+/g, "-")], importance: 0.4 },
            );
          }

          const sliced = articles.slice(0, limit);

          // Aggregate sentiment
          let overallSentiment;
          if (includeSentiment && sliced.length > 0) {
            const sentiments = sliced.filter((a) => a.sentiment).map((a) => a.sentiment!);
            const avgScore = sentiments.reduce((sum, s) => sum + s.score, 0) / sentiments.length;
            const posCount = sentiments.filter((s) => s.label === "positive").length;
            const negCount = sentiments.filter((s) => s.label === "negative").length;
            overallSentiment = {
              averageScore: Math.round(avgScore * 100) / 100,
              positive: posCount,
              negative: negCount,
              neutral: sentiments.length - posCount - negCount,
              summary: avgScore > 0.2 ? "mostly positive" : avgScore < -0.2 ? "mostly negative" : "mixed/neutral",
            };
          }

          return JSON.stringify({
            keywords,
            count: sliced.length,
            totalFound: articles.length,
            overallSentiment,
            articles: sliced,
          });
        },
      );

      // Tool 6: get_topic_digest - Generate a formatted digest for a topic
      ctx.registerTool(
        "get_topic_digest",
        "Generate a formatted news digest for a tracked topic, suitable for sending as a message. Fetches fresh news and formats it nicely.",
        {
          type: "object",
          properties: {
            name: { type: "string", description: "Tracked topic name" },
            limit: { type: "number", description: "Max articles in digest (default: 10)" },
          },
          required: ["name"],
        },
        async (args) => {
          const data = loadData();
          const name = String(args.name);
          const topic = data.topics.find((t) => t.name.toLowerCase() === name.toLowerCase());
          if (!topic) return JSON.stringify({ error: `Topic not found: ${name}` });

          const limit = args.limit ? Number(args.limit) : 10;

          // Reuse fetch logic
          const seenHashes = new Set(data.seen.map((s) => s.hash));
          const articles: Array<{ title: string; url: string; description: string; sentiment: { label: string; score: number } }> = [];

          for (const src of topic.sources) {
            if (src.toLowerCase() === "web") continue;
            try {
              const res = await fetchWithTimeout(src);
              if (!res.ok) continue;
              const xml = await res.text();
              const items = parseRssItems(xml);
              for (const item of items) {
                const combined = `${item.title} ${item.description}`;
                if (!matchesKeywords(combined, topic.keywords)) continue;
                const artHash = hashString(`${item.title}${item.link}`);
                if (seenHashes.has(artHash)) continue;
                seenHashes.add(artHash);
                articles.push({
                  title: item.title,
                  url: item.link,
                  description: item.description,
                  sentiment: analyzeSentiment(combined),
                });
                data.seen.push({ hash: artHash, title: item.title, url: item.link, topic: topic.name, seenAt: new Date().toISOString() });
              }
            } catch { /* skip */ }
          }

          if (topic.sources.some((s) => s.toLowerCase() === "web")) {
            const webResults = await searchDDG(topic.keywords.join(" ") + " news", limit);
            for (const r of webResults) {
              const artHash = hashString(`${r.title}${r.url}`);
              if (seenHashes.has(artHash)) continue;
              seenHashes.add(artHash);
              articles.push({
                title: r.title,
                url: r.url,
                description: r.snippet,
                sentiment: analyzeSentiment(`${r.title} ${r.snippet}`),
              });
              data.seen.push({ hash: artHash, title: r.title, url: r.url, topic: topic.name, seenAt: new Date().toISOString() });
            }
          }

          if (data.seen.length > MAX_SEEN) data.seen = data.seen.slice(-MAX_SEEN);
          saveData(data);

          // Update last digest time
          topic.lastDigestAt = new Date().toISOString();
          saveData(data);

          const sliced = articles.slice(0, limit);
          if (sliced.length === 0) {
            return JSON.stringify({ digest: `📡 No new articles found for "${topic.name}".` });
          }

          // Build formatted digest
          const lines: string[] = [];
          lines.push(`📡 News Radar: ${topic.name}`);
          lines.push(`📅 ${new Date().toLocaleDateString("en-IN", { dateStyle: "medium" })}`);
          lines.push(`🔑 Keywords: ${topic.keywords.join(", ")}`);
          lines.push("");

          for (let i = 0; i < sliced.length; i++) {
            const a = sliced[i];
            const sentIcon = a.sentiment.label === "positive" ? "🟢" : a.sentiment.label === "negative" ? "🔴" : "⚪";
            lines.push(`${i + 1}. ${sentIcon} ${a.title}`);
            if (a.description) lines.push(`   ${a.description.slice(0, 150)}`);
            lines.push(`   🔗 ${a.url}`);
            lines.push("");
          }

          const posCount = sliced.filter((a) => a.sentiment.label === "positive").length;
          const negCount = sliced.filter((a) => a.sentiment.label === "negative").length;
          lines.push(`📊 Sentiment: ${posCount} positive, ${negCount} negative, ${sliced.length - posCount - negCount} neutral`);

          return JSON.stringify({ digest: lines.join("\n"), articleCount: sliced.length });
        },
      );

      // Tool 7: news_history - Check what we've already seen/delivered
      ctx.registerTool(
        "news_history",
        "View recently seen/delivered articles, optionally filtered by topic.",
        {
          type: "object",
          properties: {
            topic: { type: "string", description: "Filter by topic name" },
            limit: { type: "number", description: "Max results (default: 20)" },
          },
        },
        async (args) => {
          const data = loadData();
          let seen = data.seen;
          if (args.topic) {
            const t = String(args.topic).toLowerCase();
            seen = seen.filter((s) => s.topic.toLowerCase().includes(t));
          }
          const limit = args.limit ? Number(args.limit) : 20;
          const recent = seen.slice(-limit).reverse();
          return JSON.stringify({ count: recent.length, totalTracked: data.seen.length, articles: recent });
        },
      );

      // Tool 8: clear_seen - Reset deduplication cache
      ctx.registerTool(
        "clear_seen",
        "Clear the seen articles cache so previously delivered articles can appear again.",
        {
          type: "object",
          properties: {
            topic: { type: "string", description: "Clear only articles for this topic (or all if omitted)" },
          },
        },
        async (args) => {
          const data = loadData();
          if (args.topic) {
            const t = String(args.topic).toLowerCase();
            const before = data.seen.length;
            data.seen = data.seen.filter((s) => !s.topic.toLowerCase().includes(t));
            saveData(data);
            return JSON.stringify({ cleared: before - data.seen.length, remaining: data.seen.length });
          }
          const count = data.seen.length;
          data.seen = [];
          saveData(data);
          return JSON.stringify({ cleared: count });
        },
      );

      // SERVICE: Background checker for scheduled topics
      ctx.registerService(
        "news-radar-scheduler",
        async () => {
          checkerInterval = setInterval(async () => {
            const data = loadData();
            const now = new Date();

            for (const topic of data.topics) {
              if (!topic.schedule || !topic.channelId || !topic.to) continue;
              if (!options?.channelSender) continue;

              const lastDigest = topic.lastDigestAt ? new Date(topic.lastDigestAt) : new Date(0);
              const hoursSince = (now.getTime() - lastDigest.getTime()) / (1000 * 60 * 60);

              let shouldSend = false;
              if (topic.schedule === "hourly" && hoursSince >= 1) shouldSend = true;
              if (topic.schedule === "daily" && hoursSince >= 24) shouldSend = true;
              if (topic.schedule === "weekly" && hoursSince >= 168) shouldSend = true;

              if (!shouldSend) continue;

              try {
                // Fetch articles
                const seenHashes = new Set(data.seen.map((s) => s.hash));
                const articles: Array<{ title: string; url: string }> = [];

                for (const src of topic.sources) {
                  if (src.toLowerCase() === "web") {
                    const webResults = await searchDDG(topic.keywords.join(" ") + " news", 5);
                    for (const r of webResults) {
                      const h = hashString(`${r.title}${r.url}`);
                      if (seenHashes.has(h)) continue;
                      seenHashes.add(h);
                      articles.push({ title: r.title, url: r.url });
                      data.seen.push({ hash: h, title: r.title, url: r.url, topic: topic.name, seenAt: now.toISOString() });
                    }
                  } else {
                    try {
                      const res = await fetchWithTimeout(src, 10000);
                      if (!res.ok) continue;
                      const xml = await res.text();
                      for (const item of parseRssItems(xml)) {
                        if (!matchesKeywords(`${item.title} ${item.description}`, topic.keywords)) continue;
                        const h = hashString(`${item.title}${item.link}`);
                        if (seenHashes.has(h)) continue;
                        seenHashes.add(h);
                        articles.push({ title: item.title, url: item.link });
                        data.seen.push({ hash: h, title: item.title, url: item.link, topic: topic.name, seenAt: now.toISOString() });
                      }
                    } catch { /* skip */ }
                  }
                }

                if (articles.length > 0) {
                  const msg = `📡 ${topic.name} Update\n\n` +
                    articles.slice(0, 8).map((a, i) => `${i + 1}. ${a.title}\n   ${a.url}`).join("\n\n");
                  await options.channelSender(topic.channelId, topic.to, msg);
                }

                topic.lastDigestAt = now.toISOString();
                if (data.seen.length > MAX_SEEN) data.seen = data.seen.slice(-MAX_SEEN);
                saveData(data);
                ctx.logger.info({ topic: topic.name, articles: articles.length }, "Scheduled news digest sent");
              } catch (err) {
                ctx.logger.error({ err, topic: topic.name }, "Failed to send scheduled digest");
              }
            }
          }, 5 * 60_000); // Check every 5 minutes
        },
        async () => {
          if (checkerInterval) {
            clearInterval(checkerInterval);
            checkerInterval = undefined;
          }
        },
      );

      ctx.logger.info("News & Topic Radar plugin activated (8 tools, 1 service)");
    },
  };
}
