import type { PluginDefinition, PluginContext } from "@tatya/core";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname } from "node:path";
import { createHmac, randomBytes } from "node:crypto";

export interface SocialPosterOptions {
  twitter?: {
    apiKey: string;
    apiSecret: string;
    accessToken: string;
    accessTokenSecret: string;
  };
  bluesky?: {
    identifier: string;
    password: string;
  };
}

interface SocialPost {
  id: string;
  platform: string;
  text: string;
  postId?: string;
  postUrl?: string;
  createdAt: string;
}

interface SocialData {
  posts: SocialPost[];
}

const DATA_PATH = "./data/social-posts.json";

function loadData(): SocialData {
  if (!existsSync(DATA_PATH)) return { posts: [] };
  try {
    return JSON.parse(readFileSync(DATA_PATH, "utf-8"));
  } catch {
    return { posts: [] };
  }
}

function saveData(data: SocialData): void {
  mkdirSync(dirname(DATA_PATH), { recursive: true });
  writeFileSync(DATA_PATH, JSON.stringify(data, null, 2));
}

// OAuth 1.0a signing for Twitter API v2
function signTwitterRequest(
  method: string,
  url: string,
  params: Record<string, string>,
  consumerKey: string,
  consumerSecret: string,
  token: string,
  tokenSecret: string,
): string {
  const nonce = randomBytes(16).toString("hex");
  const timestamp = Math.floor(Date.now() / 1000).toString();

  const oauthParams: Record<string, string> = {
    oauth_consumer_key: consumerKey,
    oauth_nonce: nonce,
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: timestamp,
    oauth_token: token,
    oauth_version: "1.0",
    ...params,
  };

  const sortedKeys = Object.keys(oauthParams).sort();
  const paramString = sortedKeys
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(oauthParams[k])}`)
    .join("&");

  const baseString = `${method.toUpperCase()}&${encodeURIComponent(url)}&${encodeURIComponent(paramString)}`;
  const signingKey = `${encodeURIComponent(consumerSecret)}&${encodeURIComponent(tokenSecret)}`;
  const signature = createHmac("sha1", signingKey).update(baseString).digest("base64");

  const authParams = [
    `oauth_consumer_key="${encodeURIComponent(consumerKey)}"`,
    `oauth_nonce="${encodeURIComponent(nonce)}"`,
    `oauth_signature="${encodeURIComponent(signature)}"`,
    `oauth_signature_method="HMAC-SHA1"`,
    `oauth_timestamp="${timestamp}"`,
    `oauth_token="${encodeURIComponent(token)}"`,
    `oauth_version="1.0"`,
  ];

  return `OAuth ${authParams.join(", ")}`;
}

export function createSocialPosterPlugin(options: SocialPosterOptions): PluginDefinition {
  return {
    id: "tatya-social-poster",
    name: "Social Media Poster",

    async activate(ctx: PluginContext) {
      ctx.registerTool(
        "post_to_twitter",
        "Post a tweet to Twitter/X using the API v2.",
        {
          type: "object",
          properties: {
            text: { type: "string", description: "Tweet text (max 280 characters)" },
          },
          required: ["text"],
        },
        async (args) => {
          if (!options.twitter) return JSON.stringify({ error: "Twitter credentials not configured" });

          const text = String(args.text);
          if (text.length > 280) return JSON.stringify({ error: `Tweet too long: ${text.length}/280 characters` });

          const url = "https://api.twitter.com/2/tweets";
          const authHeader = signTwitterRequest(
            "POST", url, {},
            options.twitter.apiKey, options.twitter.apiSecret,
            options.twitter.accessToken, options.twitter.accessTokenSecret,
          );

          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 15000);
          try {
            const res = await fetch(url, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Authorization": authHeader,
              },
              body: JSON.stringify({ text }),
              signal: controller.signal,
            });
            clearTimeout(timeoutId);
            if (!res.ok) {
              const errBody = await res.text();
              return JSON.stringify({ error: `Twitter API returned ${res.status}: ${errBody}` });
            }
            const result = await res.json() as { data?: { id: string; text: string } };
            const tweetId = result.data?.id;

            const data = loadData();
            const post: SocialPost = {
              id: `sp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              platform: "twitter",
              text,
              postId: tweetId,
              postUrl: tweetId ? `https://twitter.com/i/web/status/${tweetId}` : undefined,
              createdAt: new Date().toISOString(),
            };
            data.posts.push(post);
            saveData(data);

            return JSON.stringify({ posted: post });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `Twitter post failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "post_to_bluesky",
        "Post to Bluesky using the AT Protocol.",
        {
          type: "object",
          properties: {
            text: { type: "string", description: "Post text (max 300 characters)" },
          },
          required: ["text"],
        },
        async (args) => {
          if (!options.bluesky) return JSON.stringify({ error: "Bluesky credentials not configured" });

          const text = String(args.text);
          if (text.length > 300) return JSON.stringify({ error: `Post too long: ${text.length}/300 characters` });

          // Create session
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 15000);
          try {
            const sessionRes = await fetch("https://bsky.social/xrpc/com.atproto.server.createSession", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                identifier: options.bluesky.identifier,
                password: options.bluesky.password,
              }),
              signal: controller.signal,
            });
            if (!sessionRes.ok) {
              clearTimeout(timeoutId);
              return JSON.stringify({ error: `Bluesky auth failed: ${sessionRes.status}` });
            }
            const session = await sessionRes.json() as { did: string; accessJwt: string; handle: string };

            // Create post
            const now = new Date().toISOString();
            const postRes = await fetch("https://bsky.social/xrpc/com.atproto.repo.createRecord", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${session.accessJwt}`,
              },
              body: JSON.stringify({
                repo: session.did,
                collection: "app.bsky.feed.post",
                record: {
                  $type: "app.bsky.feed.post",
                  text,
                  createdAt: now,
                },
              }),
              signal: controller.signal,
            });
            clearTimeout(timeoutId);
            if (!postRes.ok) {
              const errBody = await postRes.text();
              return JSON.stringify({ error: `Bluesky post failed: ${postRes.status}: ${errBody}` });
            }
            const postResult = await postRes.json() as { uri: string; cid: string };

            const data = loadData();
            const post: SocialPost = {
              id: `sp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              platform: "bluesky",
              text,
              postId: postResult.uri,
              postUrl: `https://bsky.app/profile/${session.handle}/post/${postResult.uri.split("/").pop()}`,
              createdAt: now,
            };
            data.posts.push(post);
            saveData(data);

            return JSON.stringify({ posted: post });
          } catch (err) {
            clearTimeout(timeoutId);
            return JSON.stringify({ error: `Bluesky post failed: ${(err as Error).message}` });
          }
        },
      );

      ctx.registerTool(
        "list_social_posts",
        "List previously posted social media posts.",
        {
          type: "object",
          properties: {
            platform: { type: "string", description: "Filter by platform (twitter, bluesky)", enum: ["twitter", "bluesky"] },
            limit: { type: "number", description: "Max posts to return (default 10)" },
          },
        },
        async (args) => {
          const data = loadData();
          let posts = data.posts;
          if (args.platform) {
            posts = posts.filter((p) => p.platform === String(args.platform));
          }
          const limit = args.limit ? Number(args.limit) : 10;
          posts = posts.slice(-limit).reverse();
          return JSON.stringify({ count: posts.length, posts });
        },
      );

      ctx.logger.info("Social poster plugin activated (3 tools)");
    },
  };
}
