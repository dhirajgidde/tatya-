import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { resolve, basename } from "node:path";
import type { PluginDefinition, PluginContext, TatyaConfig } from "@tatya/core";

export interface DownloadManagerOptions {
  config: TatyaConfig;
  downloadDir?: string;
}

interface Download {
  id: string;
  url: string;
  filename: string | null;
  status: "downloading" | "completed" | "failed" | "cancelled";
  tool: "yt-dlp" | "wget" | "curl";
  pid: number;
  startedAt: number;
  endedAt?: number;
  output: RingBuffer;
  error: RingBuffer;
  proc: ChildProcess;
}

/** Simple ring buffer that keeps the last `maxBytes` of text. */
class RingBuffer {
  private chunks: string[] = [];
  private totalSize = 0;
  private readonly maxBytes: number;

  constructor(maxBytes = 32 * 1024) {
    this.maxBytes = maxBytes;
  }

  append(data: string): void {
    this.chunks.push(data);
    this.totalSize += data.length;
    while (this.totalSize > this.maxBytes && this.chunks.length > 1) {
      const removed = this.chunks.shift()!;
      this.totalSize -= removed.length;
    }
  }

  toString(): string {
    return this.chunks.join("");
  }

  lastNLines(n: number): string {
    const all = this.toString();
    const lines = all.split("\n").filter((l) => l.trim());
    return lines.slice(-n).join("\n");
  }
}

/** Extract progress info from yt-dlp or wget output */
function extractProgress(tool: string, output: string): string | null {
  const lines = output.split("\n").filter((l) => l.trim());
  if (tool === "yt-dlp") {
    // yt-dlp shows: [download]  45.2% of 120.50MiB at 5.23MiB/s ETA 00:12
    for (let i = lines.length - 1; i >= 0; i--) {
      const match = lines[i].match(/\[download\]\s+([\d.]+%.*)/);
      if (match) return match[1];
    }
  } else if (tool === "wget") {
    // wget shows: 45% [=====>      ] 52,428,800  5.23MB/s  eta 12s
    for (let i = lines.length - 1; i >= 0; i--) {
      const match = lines[i].match(/(\d+%\s*\[.*\].*)/);
      if (match) return match[1];
    }
  }
  return lines.length > 0 ? lines[lines.length - 1].slice(0, 200) : null;
}

/** Detect which tool to use based on URL */
function pickTool(url: string, preferredTool?: string): "yt-dlp" | "wget" | "curl" {
  if (preferredTool === "yt-dlp" || preferredTool === "wget" || preferredTool === "curl") {
    return preferredTool;
  }
  // Video/audio sites → yt-dlp
  const videoHosts = [
    "youtube.com", "youtu.be", "vimeo.com", "dailymotion.com",
    "tiktok.com", "instagram.com", "twitter.com", "x.com",
    "reddit.com", "twitch.tv", "facebook.com", "soundcloud.com",
    "bandcamp.com", "bilibili.com",
  ];
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (videoHosts.some((h) => host.includes(h))) return "yt-dlp";
  } catch { /* not a valid URL, try wget */ }
  return "wget";
}

/** Build download command */
function buildCommand(
  tool: "yt-dlp" | "wget" | "curl",
  url: string,
  downloadDir: string,
  filename?: string,
  format?: string,
): string[] {
  switch (tool) {
    case "yt-dlp": {
      const args = [
        "yt-dlp",
        "--no-playlist",
        "--progress",
        "-P", downloadDir,
      ];
      if (filename) args.push("-o", filename);
      if (format) args.push("-f", format);
      args.push(url);
      return args;
    }
    case "wget": {
      const args = [
        "wget",
        "--progress=bar:force:noscroll",
        "-c",  // resume support
        "-P", downloadDir,
      ];
      if (filename) args.push("-O", resolve(downloadDir, filename));
      args.push(url);
      return args;
    }
    case "curl": {
      const args = [
        "curl",
        "-L",  // follow redirects
        "-#",  // progress bar
        "-C", "-",  // resume support
      ];
      const outFile = filename ?? (basename(new URL(url).pathname) || "download");
      args.push("-o", resolve(downloadDir, outFile));
      args.push(url);
      return args;
    }
  }
}

export function createDownloadManagerPlugin(options: DownloadManagerOptions): PluginDefinition {
  const downloads = new Map<string, Download>();
  const downloadDir = resolve(options.downloadDir ?? "./downloads");
  let cleanupInterval: ReturnType<typeof setInterval> | undefined;

  return {
    id: "tatya-download-manager",
    name: "Download Manager",

    async activate(ctx: PluginContext) {
      // Ensure download directory exists
      if (!existsSync(downloadDir)) {
        mkdirSync(downloadDir, { recursive: true });
      }

      // download_file
      ctx.registerTool(
        "download_file",
        "Download a file from a URL. Automatically picks yt-dlp for video sites (YouTube, Instagram, TikTok, etc.) or wget for direct file downloads. Runs in background — use download_status to check progress.",
        {
          type: "object",
          properties: {
            url: { type: "string", description: "URL to download from (REQUIRED)" },
            filename: { type: "string", description: "Custom output filename (optional)" },
            tool: { type: "string", description: "Force a specific tool: yt-dlp, wget, or curl (optional — auto-detected by default)" },
            format: { type: "string", description: "yt-dlp format selector e.g. 'best', 'bestaudio', '720p' (optional, yt-dlp only)" },
          },
          required: ["url"],
        },
        async (args) => {
          const url = String(args.url).trim();
          if (!url) throw new Error("URL cannot be empty");

          const tool = pickTool(url, args.tool as string | undefined);
          const filename = args.filename ? String(args.filename) : undefined;
          const format = args.format ? String(args.format) : undefined;

          const cmdArgs = buildCommand(tool, url, downloadDir, filename, format);
          const id = randomUUID().slice(0, 8);

          const proc = spawn(cmdArgs[0], cmdArgs.slice(1), {
            stdio: ["ignore", "pipe", "pipe"],
            detached: false,
          });

          const entry: Download = {
            id,
            url,
            filename: filename ?? null,
            status: "downloading",
            tool,
            pid: proc.pid!,
            startedAt: Date.now(),
            output: new RingBuffer(),
            error: new RingBuffer(),
            proc,
          };

          proc.stdout?.on("data", (chunk: Buffer) => {
            entry.output.append(chunk.toString());
          });
          proc.stderr?.on("data", (chunk: Buffer) => {
            // yt-dlp and wget write progress to stderr
            entry.error.append(chunk.toString());
          });

          proc.on("close", (code) => {
            entry.endedAt = Date.now();
            entry.status = code === 0 ? "completed" : "failed";
          });

          proc.on("error", (err) => {
            entry.endedAt = Date.now();
            entry.status = "failed";
            entry.error.append(`Process error: ${err.message}`);
          });

          downloads.set(id, entry);
          ctx.logger.info({ id, tool, url: url.slice(0, 100) }, "Download started");

          return JSON.stringify({
            id,
            tool,
            status: "downloading",
            url: url.slice(0, 200),
            downloadDir,
            message: `Download started. Use download_status with id "${id}" to check progress.`,
          });
        },
      );

      // download_status
      ctx.registerTool(
        "download_status",
        "Check status and progress of a download, or get status of all active downloads if no ID is provided.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Download ID (optional — omit to see all active downloads)" },
          },
        },
        async (args) => {
          const id = args.id ? String(args.id) : undefined;

          if (id) {
            const entry = downloads.get(id);
            if (!entry) return JSON.stringify({ error: `Download not found: ${id}` });

            const combined = entry.output.toString() + entry.error.toString();
            const progress = extractProgress(entry.tool, combined);

            return JSON.stringify({
              id: entry.id,
              url: entry.url.slice(0, 200),
              tool: entry.tool,
              status: entry.status,
              progress,
              startedAt: new Date(entry.startedAt).toISOString(),
              endedAt: entry.endedAt ? new Date(entry.endedAt).toISOString() : null,
              runtimeMs: (entry.endedAt ?? Date.now()) - entry.startedAt,
              lastOutput: entry.error.lastNLines(5) || entry.output.lastNLines(5),
            });
          }

          // List all downloads
          if (downloads.size === 0) return "No downloads.";

          const list = Array.from(downloads.values()).map((d) => {
            const combined = d.output.toString() + d.error.toString();
            return {
              id: d.id,
              url: d.url.slice(0, 100),
              tool: d.tool,
              status: d.status,
              progress: extractProgress(d.tool, combined),
              startedAt: new Date(d.startedAt).toISOString(),
              runtimeMs: (d.endedAt ?? Date.now()) - d.startedAt,
            };
          });

          return JSON.stringify(list, null, 2);
        },
      );

      // cancel_download
      ctx.registerTool(
        "cancel_download",
        "Cancel an in-progress download.",
        {
          type: "object",
          properties: {
            id: { type: "string", description: "Download ID to cancel (REQUIRED)" },
          },
          required: ["id"],
        },
        async (args) => {
          const id = String(args.id);
          const entry = downloads.get(id);
          if (!entry) return JSON.stringify({ error: `Download not found: ${id}` });

          if (entry.status !== "downloading") {
            return JSON.stringify({
              id,
              status: entry.status,
              message: "Download is not active",
            });
          }

          try {
            entry.proc.kill("SIGTERM");
            entry.status = "cancelled";
            entry.endedAt = Date.now();
            ctx.logger.info({ id }, "Download cancelled");
            return JSON.stringify({ id, status: "cancelled", message: "Download cancelled." });
          } catch (err) {
            return JSON.stringify({ id, error: (err as Error).message });
          }
        },
      );

      // Cleanup service — remove completed/failed entries older than 2 hours
      ctx.registerService(
        "download-manager-cleanup",
        async () => {
          cleanupInterval = setInterval(() => {
            const cutoff = Date.now() - 2 * 60 * 60 * 1000;
            for (const [id, entry] of downloads) {
              if (entry.status !== "downloading" && (entry.endedAt ?? 0) < cutoff) {
                downloads.delete(id);
              }
            }
          }, 15 * 60 * 1000);
        },
        async () => {
          if (cleanupInterval) clearInterval(cleanupInterval);
          for (const entry of downloads.values()) {
            if (entry.status === "downloading") {
              try { entry.proc.kill("SIGTERM"); } catch { /* ignore */ }
            }
          }
        },
      );

      ctx.logger.info({ downloadDir }, "3 download manager tools registered");
    },
  };
}
