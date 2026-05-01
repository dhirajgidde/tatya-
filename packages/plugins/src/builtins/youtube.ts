import type { PluginDefinition, PluginContext } from "@tatya/core";

export interface YouTubeOptions {
  apiKey?: string;
}

export function createYouTubePlugin(options?: YouTubeOptions): PluginDefinition {
  return {
    id: "tatya-youtube",
    name: "YouTube",

    async activate(ctx: PluginContext) {
      ctx.registerTool(
        "youtube_search",
        "Search YouTube for videos and return titles, URLs, channels, and view counts.",
        {
          type: "object",
          properties: {
            query: { type: "string", description: "Search query" },
            limit: { type: "number", description: "Max results (default 5)" },
          },
          required: ["query"],
        },
        async (args) => {
          const query = String(args.query);
          const limit = args.limit ? Number(args.limit) : 5;

          // If API key provided, use official YouTube Data API
          if (options?.apiKey) {
            const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&q=${encodeURIComponent(query)}&maxResults=${limit}&key=${options.apiKey}`;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 10000);
            try {
              const res = await fetch(url, { signal: controller.signal });
              clearTimeout(timeoutId);
              if (!res.ok) return JSON.stringify({ error: `YouTube API returned ${res.status}` });
              const data = await res.json() as { items?: Array<{ id: { videoId: string }; snippet: { title: string; channelTitle: string; publishedAt: string; description: string } }> };
              const results = (data.items ?? []).map((item) => ({
                videoId: item.id.videoId,
                title: item.snippet.title,
                channel: item.snippet.channelTitle,
                publishedAt: item.snippet.publishedAt,
                description: item.snippet.description?.slice(0, 200),
                url: `https://www.youtube.com/watch?v=${item.id.videoId}`,
              }));
              return JSON.stringify({ query, results });
            } catch (err) {
              clearTimeout(timeoutId);
              return JSON.stringify({ error: `YouTube API failed: ${(err as Error).message}` });
            }
          }

          // Scrape YouTube search results
          const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 15000);
          try {
            const res = await fetch(url, {
              signal: controller.signal,
              headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" },
            });
            clearTimeout(timeoutId);
            const html = await res.text();

            // Extract ytInitialData JSON
            const dataMatch = html.match(/var ytInitialData\s*=\s*({[\s\S]*?});\s*<\/script>/);
            if (!dataMatch) return JSON.stringify({ error: "Could not parse YouTube results" });

            let ytData: Record<string, unknown>;
            try {
              ytData = JSON.parse(dataMatch[1]);
            } catch {
              return JSON.stringify({ error: "Could not parse YouTube JSON data" });
            }

            // Navigate to video results
            const contents = (ytData.contents as Record<string, unknown>)?.twoColumnSearchResultsRenderer as Record<string, unknown>;
            const primaryContents = (contents?.primaryContents as Record<string, unknown>)?.sectionListRenderer as Record<string, unknown>;
            const sectionContents = (primaryContents?.contents as Array<Record<string, unknown>>)?.[0];
            const itemSection = (sectionContents?.itemSectionRenderer as Record<string, unknown>)?.contents as Array<Record<string, unknown>> | undefined;

            if (!itemSection) return JSON.stringify({ query, results: [] });

            const results: Array<{ videoId: string; title: string; channel: string; viewCount: string; url: string }> = [];
            for (const item of itemSection) {
              if (results.length >= limit) break;
              const renderer = item.videoRenderer as Record<string, unknown> | undefined;
              if (!renderer) continue;
              const videoId = renderer.videoId as string;
              const title = ((renderer.title as Record<string, unknown>)?.runs as Array<{ text: string }>)?.[0]?.text ?? "";
              const channel = ((renderer.ownerText as Record<string, unknown>)?.runs as Array<{ text: string }>)?.[0]?.text ?? "";
              const viewCount = ((renderer.viewCountText as Record<string, unknown>)?.simpleText as string) ?? "";
              results.push({
                videoId,
                title,
                channel,
                viewCount,
                url: `https://www.youtube.com/watch?v=${videoId}`,
              });
            }

            return JSON.stringify({ query, results });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `YouTube search failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "youtube_info",
        "Get detailed info about a YouTube video (title, description, channel, duration, views).",
        {
          type: "object",
          properties: {
            videoId: { type: "string", description: "YouTube video ID (e.g. 'dQw4w9WgXcQ')" },
          },
          required: ["videoId"],
        },
        async (args) => {
          const videoId = String(args.videoId);
          const url = `https://www.youtube.com/watch?v=${videoId}`;
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 15000);
          try {
            const res = await fetch(url, {
              signal: controller.signal,
              headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" },
            });
            clearTimeout(timeoutId);
            const html = await res.text();

            const playerMatch = html.match(/var ytInitialPlayerResponse\s*=\s*({[\s\S]*?});\s*(?:var|<\/script>)/);
            if (!playerMatch) return JSON.stringify({ error: "Could not parse video info" });

            let playerData: Record<string, unknown>;
            try {
              playerData = JSON.parse(playerMatch[1]);
            } catch {
              return JSON.stringify({ error: "Could not parse player JSON" });
            }

            const videoDetails = playerData.videoDetails as Record<string, unknown> | undefined;
            if (!videoDetails) return JSON.stringify({ error: "No video details found" });

            return JSON.stringify({
              videoId,
              title: videoDetails.title,
              author: videoDetails.author,
              channelId: videoDetails.channelId,
              lengthSeconds: Number(videoDetails.lengthSeconds),
              viewCount: Number(videoDetails.viewCount),
              description: (videoDetails.shortDescription as string)?.slice(0, 500),
              keywords: (videoDetails.keywords as string[])?.slice(0, 10),
              isLive: videoDetails.isLiveContent,
              url,
            });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `Video info failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "youtube_transcript",
        "Get the transcript/captions for a YouTube video.",
        {
          type: "object",
          properties: {
            videoId: { type: "string", description: "YouTube video ID" },
            language: { type: "string", description: "Caption language code (default: en)" },
          },
          required: ["videoId"],
        },
        async (args) => {
          const videoId = String(args.videoId);
          const lang = args.language ? String(args.language) : "en";
          const url = `https://www.youtube.com/watch?v=${videoId}`;
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 15000);
          try {
            const res = await fetch(url, {
              signal: controller.signal,
              headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" },
            });
            clearTimeout(timeoutId);
            const html = await res.text();

            const playerMatch = html.match(/var ytInitialPlayerResponse\s*=\s*({[\s\S]*?});\s*(?:var|<\/script>)/);
            if (!playerMatch) return JSON.stringify({ error: "Could not parse player response" });

            let playerData: Record<string, unknown>;
            try {
              playerData = JSON.parse(playerMatch[1]);
            } catch {
              return JSON.stringify({ error: "Could not parse player JSON" });
            }

            const captions = playerData.captions as Record<string, unknown> | undefined;
            const renderer = (captions?.playerCaptionsTracklistRenderer as Record<string, unknown>)?.captionTracks as Array<{ baseUrl: string; languageCode: string; name: { simpleText: string } }> | undefined;
            if (!renderer?.length) return JSON.stringify({ error: "No captions available for this video" });

            // Find requested language or fall back to first available
            const track = renderer.find((t) => t.languageCode === lang) ?? renderer[0];
            const captionUrl = track.baseUrl;

            const captionController = new AbortController();
            const captionTimeout = setTimeout(() => captionController.abort(), 10000);
            const captionRes = await fetch(captionUrl, { signal: captionController.signal });
            clearTimeout(captionTimeout);
            const xml = await captionRes.text();

            // Parse timedtext XML
            const segments: Array<{ start: number; duration: number; text: string }> = [];
            const segRegex = /<text start="([^"]*)" dur="([^"]*)"[^>]*>([\s\S]*?)<\/text>/gi;
            let match;
            while ((match = segRegex.exec(xml)) !== null) {
              segments.push({
                start: Number(match[1]),
                duration: Number(match[2]),
                text: match[3]
                  .replace(/&amp;/g, "&")
                  .replace(/&lt;/g, "<")
                  .replace(/&gt;/g, ">")
                  .replace(/&quot;/g, '"')
                  .replace(/&#39;/g, "'")
                  .replace(/<[^>]+>/g, "")
                  .trim(),
              });
            }

            const fullText = segments.map((s) => s.text).join(" ");

            return JSON.stringify({
              videoId,
              language: track.languageCode,
              languageName: track.name?.simpleText,
              segmentCount: segments.length,
              transcript: fullText.slice(0, 8000),
              availableLanguages: renderer.map((t) => ({ code: t.languageCode, name: t.name?.simpleText })),
            });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `Transcript fetch failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.logger.info("YouTube plugin activated (3 tools)");
    },
  };
}
