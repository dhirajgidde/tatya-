import type { PluginDefinition, PluginContext } from "@tatya/core";

export interface WebSearchOptions {
  engine?: "duckduckgo" | "searxng";
  searxngUrl?: string;
  maxResults?: number;
}

export function createWebSearchPlugin(options?: WebSearchOptions): PluginDefinition {
  const engine = options?.engine ?? "duckduckgo";
  const maxResults = options?.maxResults ?? 8;

  return {
    id: "tatya-web-search",
    name: "Web Search",

    async activate(ctx: PluginContext) {
      ctx.registerTool(
        "web_search",
        "Search the web using DuckDuckGo or SearXNG and return a list of results with titles, URLs, and snippets.",
        {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query" },
          },
          required: ["query"],
        },
        async (args) => {
          const query = String(args.query);

          if (engine === "searxng" && options?.searxngUrl) {
            const url = `${options.searxngUrl}/search?q=${encodeURIComponent(query)}&format=json&categories=general`;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 15000);
            try {
              const res = await fetch(url, { signal: controller.signal });
              clearTimeout(timeoutId);
              const data = await res.json() as { results?: Array<{ title: string; url: string; content: string }> };
              const results = (data.results ?? []).slice(0, maxResults).map((r) => ({
                title: r.title,
                url: r.url,
                snippet: r.content,
              }));
              return JSON.stringify({ query, engine: "searxng", results });
            } catch (err) {
              clearTimeout(timeoutId);
              return JSON.stringify({ error: `SearXNG request failed: ${(err as Error).message}` });
            }
          }

          // DuckDuckGo HTML search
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

            // Parse results from DDG HTML
            const results: Array<{ title: string; url: string; snippet: string }> = [];
            const resultRegex = /<a[^>]+class="result__a"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;
            let match;
            while ((match = resultRegex.exec(html)) !== null && results.length < maxResults) {
              const rawUrl = match[1];
              const title = match[2].replace(/<[^>]+>/g, "").trim();
              const snippet = match[3].replace(/<[^>]+>/g, "").trim();
              // DDG wraps URLs in a redirect; extract the actual URL
              const uddg = new URL(rawUrl, "https://duckduckgo.com").searchParams.get("uddg");
              results.push({ title, url: uddg ?? rawUrl, snippet });
            }

            return JSON.stringify({ query, engine: "duckduckgo", results });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `DuckDuckGo request failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "web_fetch",
        "Fetch a URL and return its text content with HTML tags stripped. Useful for reading web pages.",
        {
          type: "object",
          properties: {
            url: { type: "string", description: "URL to fetch" },
            maxLength: { type: "number", description: "Max characters to return (default 10000)" },
          },
          required: ["url"],
        },
        async (args) => {
          const url = String(args.url);
          const maxLen = args.maxLength ? Number(args.maxLength) : 10000;
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 15000);
          try {
            const res = await fetch(url, {
              signal: controller.signal,
              headers: { "User-Agent": "Tatya/1.0 (AI Assistant)" },
            });
            clearTimeout(timeoutId);
            const html = await res.text();
            // Strip HTML tags, scripts, styles
            let text = html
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
            if (text.length > maxLen) text = text.slice(0, maxLen) + "... [truncated]";
            return JSON.stringify({ url, length: text.length, content: text });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `Fetch failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.logger.info("Web search plugin activated (2 tools)");
    },
  };
}
