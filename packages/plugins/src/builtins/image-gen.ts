import type { PluginDefinition, PluginContext } from "@tatya/core";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";

export interface ImageGenOptions {
  provider?: "pollinations" | "openai" | "stability" | "gemini";
  apiKey?: string;
  outputDir?: string;
}

interface ImageEntry {
  id: string;
  prompt: string;
  provider: string;
  filePath: string;
  createdAt: string;
}

interface ImageGenData {
  images: ImageEntry[];
}

function loadData(dataPath: string): ImageGenData {
  if (!existsSync(dataPath)) return { images: [] };
  try {
    return JSON.parse(readFileSync(dataPath, "utf-8"));
  } catch {
    return { images: [] };
  }
}

function saveData(dataPath: string, data: ImageGenData): void {
  mkdirSync(dirname(dataPath), { recursive: true });
  writeFileSync(dataPath, JSON.stringify(data, null, 2));
}

export function createImageGenPlugin(options?: ImageGenOptions): PluginDefinition {
  const provider = options?.provider ?? "pollinations";
  const outputDir = options?.outputDir ?? "./data/images";
  const dataPath = "./data/image-gen.json";

  return {
    id: "tatya-image-gen",
    name: "Image Generation",

    async activate(ctx: PluginContext) {
      ctx.registerTool(
        "generate_image",
        "Generate an image from a text prompt. Returns the file path to the generated image.",
        {
          type: "object",
          properties: {
            prompt: { type: "string", description: "Text prompt describing the image to generate" },
            width: { type: "number", description: "Image width in pixels (default 1024)" },
            height: { type: "number", description: "Image height in pixels (default 1024)" },
          },
          required: ["prompt"],
        },
        async (args) => {
          const prompt = String(args.prompt);
          const width = args.width ? Number(args.width) : 1024;
          const height = args.height ? Number(args.height) : 1024;

          mkdirSync(outputDir, { recursive: true });
          const id = `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          const filePath = join(outputDir, `${id}.png`);

          if (provider === "openai" && options?.apiKey) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 60000);
            try {
              const res = await fetch("https://api.openai.com/v1/images/generations", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "Authorization": `Bearer ${options.apiKey}`,
                },
                body: JSON.stringify({
                  prompt,
                  n: 1,
                  size: `${width}x${height}`,
                  response_format: "b64_json",
                }),
                signal: controller.signal,
              });
              clearTimeout(timeoutId);
              if (!res.ok) {
                const errBody = await res.text();
                return JSON.stringify({ error: `OpenAI returned ${res.status}: ${errBody}` });
              }
              const data = await res.json() as { data?: Array<{ b64_json: string }> };
              const b64 = data.data?.[0]?.b64_json;
              if (!b64) return JSON.stringify({ error: "No image data returned" });
              writeFileSync(filePath, Buffer.from(b64, "base64"));
            } catch (err) {
              clearTimeout(timeoutId);
              return JSON.stringify({ error: `OpenAI image gen failed: ${(err as Error).message}` });
            }
          } else if (provider === "stability" && options?.apiKey) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 60000);
            try {
              const res = await fetch("https://api.stability.ai/v1/generation/stable-diffusion-xl-1024-v1-0/text-to-image", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "Authorization": `Bearer ${options.apiKey}`,
                  "Accept": "application/json",
                },
                body: JSON.stringify({
                  text_prompts: [{ text: prompt }],
                  cfg_scale: 7,
                  width,
                  height,
                  steps: 30,
                  samples: 1,
                }),
                signal: controller.signal,
              });
              clearTimeout(timeoutId);
              if (!res.ok) {
                const errBody = await res.text();
                return JSON.stringify({ error: `Stability AI returned ${res.status}: ${errBody}` });
              }
              const data = await res.json() as { artifacts?: Array<{ base64: string }> };
              const b64 = data.artifacts?.[0]?.base64;
              if (!b64) return JSON.stringify({ error: "No image data returned" });
              writeFileSync(filePath, Buffer.from(b64, "base64"));
            } catch (err) {
              clearTimeout(timeoutId);
              return JSON.stringify({ error: `Stability AI failed: ${(err as Error).message}` });
            }
          } else if (provider === "gemini" && options?.apiKey) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 60000);
            try {
              const res = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-image-generation:generateContent?key=${options.apiKey}`,
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    contents: [{ parts: [{ text: prompt }] }],
                    generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
                  }),
                  signal: controller.signal,
                },
              );
              clearTimeout(timeoutId);
              if (!res.ok) {
                const errBody = await res.text();
                return JSON.stringify({ error: `Gemini returned ${res.status}: ${errBody}` });
              }
              const data = await res.json() as {
                candidates?: Array<{
                  content?: { parts?: Array<{ inlineData?: { mimeType: string; data: string }; text?: string }> };
                }>;
              };
              const parts = data.candidates?.[0]?.content?.parts;
              const imagePart = parts?.find((p) => p.inlineData);
              if (!imagePart?.inlineData) return JSON.stringify({ error: "No image data returned from Gemini" });
              writeFileSync(filePath, Buffer.from(imagePart.inlineData.data, "base64"));
            } catch (err) {
              clearTimeout(timeoutId);
              return JSON.stringify({ error: `Gemini image gen failed: ${(err as Error).message}` });
            }
          } else {
            // Pollinations.ai (free, no key)
            const pollUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${width}&height=${height}&nologo=true`;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 60000);
            try {
              const res = await fetch(pollUrl, { signal: controller.signal });
              clearTimeout(timeoutId);
              if (!res.ok) return JSON.stringify({ error: `Pollinations returned ${res.status}` });
              const buffer = await res.arrayBuffer();
              writeFileSync(filePath, Buffer.from(buffer));
            } catch (err) {
              clearTimeout(timeoutId);
              return JSON.stringify({ error: `Pollinations failed: ${(err as Error).message}` });
            }
          }

          // Save to history
          const data = loadData(dataPath);
          const entry: ImageEntry = { id, prompt, provider, filePath, createdAt: new Date().toISOString() };
          data.images.push(entry);
          saveData(dataPath, data);

          return JSON.stringify({ generated: entry });
        },
      );

      ctx.registerTool(
        "list_generated_images",
        "List previously generated images.",
        {
          type: "object",
          properties: {
            limit: { type: "number", description: "Max images to return (default 10)" },
          },
        },
        async (args) => {
          const limit = args.limit ? Number(args.limit) : 10;
          const data = loadData(dataPath);
          const images = data.images.slice(-limit).reverse();
          return JSON.stringify({ count: images.length, images });
        },
      );

      ctx.logger.info("Image generation plugin activated (2 tools)");
    },
  };
}
