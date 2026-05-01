/**
 * Inbound Media Pipeline — handles photos, voice notes, and documents from channels.
 *
 * - Images → base64 encoded for LLM vision
 * - Audio → STT transcription appended to message text
 * - Documents → text extraction appended as context
 */

import { readFile, mkdir, stat, unlink } from "node:fs/promises";
import { resolve, extname, basename } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createLogger, type InboundMessage, type TatyaConfig } from "@tatya/core";
import type { Attachment } from "@tatya/core";

const log = createLogger("media");
const execFileAsync = promisify(execFile);

const DEFAULT_DOWNLOAD_DIR = "./data/media";
const DEFAULT_MAX_FILE_SIZE_MB = 20;

/**
 * Ensure the media download directory exists.
 */
async function ensureDownloadDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

/**
 * Encode a local file as base64.
 */
async function fileToBase64(filePath: string): Promise<string> {
  const buffer = await readFile(filePath);
  return buffer.toString("base64");
}

/**
 * Check file size against limit.
 */
async function checkFileSize(filePath: string, maxMB: number): Promise<boolean> {
  try {
    const stats = await stat(filePath);
    return stats.size <= maxMB * 1024 * 1024;
  } catch {
    return false;
  }
}

/**
 * Extract text from a document file based on its extension.
 */
export async function extractDocumentText(filePath: string): Promise<string> {
  const ext = extname(filePath).toLowerCase();
  const name = basename(filePath);

  try {
    switch (ext) {
      case ".txt":
      case ".md":
      case ".csv":
      case ".json":
      case ".yaml":
      case ".yml":
      case ".xml":
      case ".html":
      case ".htm":
      case ".log":
      case ".ini":
      case ".cfg":
      case ".conf":
      case ".env":
      case ".sh":
      case ".ts":
      case ".js":
      case ".py":
      case ".rs":
      case ".go":
      case ".java":
      case ".c":
      case ".cpp":
      case ".h": {
        const content = await readFile(filePath, "utf-8");
        return content;
      }

      case ".pdf": {
        try {
          const { stdout } = await execFileAsync("pdftotext", [filePath, "-"], { timeout: 15000, maxBuffer: 5 * 1024 * 1024 });
          return stdout;
        } catch {
          log.warn({ filePath }, "pdftotext not available, skipping PDF extraction");
          return `[PDF document: ${name} — pdftotext not installed]`;
        }
      }

      case ".docx": {
        // Try pandoc for docx conversion
        try {
          const { stdout } = await execFileAsync("pandoc", [filePath, "-t", "plain"], { timeout: 15000, maxBuffer: 5 * 1024 * 1024 });
          return stdout;
        } catch {
          log.warn({ filePath }, "pandoc not available for docx extraction");
          return `[DOCX document: ${name} — pandoc not installed]`;
        }
      }

      default:
        return `[Unsupported document type: ${ext}, file: ${name}]`;
    }
  } catch (err) {
    log.warn({ err, filePath }, "Document text extraction failed");
    return `[Failed to extract text from ${name}: ${(err as Error).message}]`;
  }
}

/**
 * Transcribe audio using STT (currently shells out to whisper CLI or OpenAI API).
 * Falls back to a placeholder if no STT available.
 */
async function transcribeAudio(filePath: string): Promise<string> {
  // Try whisper CLI first (faster, local)
  try {
    const { stdout } = await execFileAsync("whisper", [filePath, "--output_format", "txt", "--output_dir", "/tmp"], {
      timeout: 60000,
      maxBuffer: 1024 * 1024,
    });
    // whisper outputs to a .txt file
    const txtBaseName = basename(filePath).replace(/\.[^.]+$/, ".txt");
    const txtPath = resolve("/tmp", txtBaseName);
    try {
      const text = await readFile(txtPath, "utf-8");
      // Clean up the temp txt file
      await unlink(txtPath).catch(() => {});
      return text.trim();
    } catch {
      return stdout.trim() || "[Audio transcription produced no text]";
    }
  } catch {
    // whisper CLI not available
  }

  // Try ffmpeg + local whisper.cpp
  const wavPath = `/tmp/tatya-audio-${Date.now()}.wav`;
  try {
    // Convert to wav first
    await execFileAsync("ffmpeg", ["-i", filePath, "-ar", "16000", "-ac", "1", "-y", wavPath], {
      timeout: 30000,
    });
    // Try whisper.cpp
    const { stdout } = await execFileAsync("whisper-cpp", ["--model", "base", "--file", wavPath], {
      timeout: 60000,
      maxBuffer: 1024 * 1024,
    });
    return stdout.trim() || "[Audio transcription produced no text]";
  } catch {
    // No local STT available
  } finally {
    // Clean up temp wav file
    await unlink(wavPath).catch(() => {});
  }

  log.warn({ filePath }, "No STT engine available for audio transcription");
  return "[Voice message received — no STT engine configured for transcription]";
}

/**
 * Encode an image file for LLM vision (base64).
 */
export async function encodeImageForLLM(filePath: string): Promise<{ base64: string; mediaType: string }> {
  const ext = extname(filePath).toLowerCase();
  const mimeMap: Record<string, string> = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".bmp": "image/bmp",
  };
  const mediaType = mimeMap[ext] ?? "image/png";
  const base64 = await fileToBase64(filePath);
  return { base64, mediaType };
}

/**
 * Download media from a URL to the local download directory.
 */
export async function downloadMedia(
  url: string,
  downloadDir: string,
  fileName?: string,
): Promise<string> {
  await ensureDownloadDir(downloadDir);
  const name = fileName ?? `media-${Date.now()}`;
  const filePath = resolve(downloadDir, name);

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to download media: HTTP ${response.status}`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  const { writeFile: writeFileAsync } = await import("node:fs/promises");
  await writeFileAsync(filePath, buffer);

  return filePath;
}

/**
 * Process all attachments on an inbound message.
 *
 * - Images: encode as base64, populate attachment.base64
 * - Audio: transcribe, append text to msg.text
 * - Documents: extract text, append as context to msg.text
 *
 * Mutates the message in place.
 */
export async function processAttachments(
  msg: InboundMessage,
  config?: TatyaConfig,
): Promise<void> {
  const attachments = msg.attachments;
  if (!attachments || attachments.length === 0) return;

  const mediaConfig = (config as Record<string, unknown> | undefined)?.media as
    | { enabled?: boolean; downloadDir?: string; maxFileSizeMB?: number }
    | undefined;

  if (mediaConfig?.enabled === false) return;

  const downloadDir = mediaConfig?.downloadDir ?? DEFAULT_DOWNLOAD_DIR;
  const maxFileSizeMB = mediaConfig?.maxFileSizeMB ?? DEFAULT_MAX_FILE_SIZE_MB;

  const audioTranscripts: string[] = [];
  const documentContexts: string[] = [];

  for (const attachment of attachments) {
    try {
      // Ensure we have a file path
      if (!attachment.filePath) continue;

      // Check file size
      const sizeOk = await checkFileSize(attachment.filePath, maxFileSizeMB);
      if (!sizeOk) {
        log.warn({ filePath: attachment.filePath, maxFileSizeMB }, "Attachment exceeds max file size, skipping");
        continue;
      }

      switch (attachment.type) {
        case "image": {
          const { base64, mediaType } = await encodeImageForLLM(attachment.filePath);
          attachment.base64 = base64;
          attachment.mimeType = mediaType;
          log.info({ filePath: attachment.filePath, mediaType }, "Image encoded for LLM vision");
          break;
        }

        case "audio": {
          const transcript = await transcribeAudio(attachment.filePath);
          audioTranscripts.push(transcript);
          log.info({ filePath: attachment.filePath }, "Audio transcribed");
          break;
        }

        case "document": {
          const docText = await extractDocumentText(attachment.filePath);
          if (docText && !docText.startsWith("[Unsupported") && !docText.startsWith("[Failed")) {
            const fileName = attachment.fileName ?? basename(attachment.filePath);
            documentContexts.push(`<attached_document name="${fileName}">\n${docText}\n</attached_document>`);
          }
          log.info({ filePath: attachment.filePath }, "Document text extracted");
          break;
        }

        case "video": {
          // Video: just note it was received, don't process
          log.info({ filePath: attachment.filePath }, "Video attachment received (not processed)");
          break;
        }
      }
    } catch (err) {
      log.warn({ err, filePath: attachment.filePath, type: attachment.type }, "Failed to process attachment");
    }
  }

  // Append audio transcripts to message text
  if (audioTranscripts.length > 0) {
    const transcriptText = audioTranscripts.join("\n");
    msg.text = msg.text
      ? `${msg.text}\n\n[Voice message transcription]: ${transcriptText}`
      : `[Voice message transcription]: ${transcriptText}`;
  }

  // Append document contexts to message text
  if (documentContexts.length > 0) {
    msg.text = msg.text
      ? `${msg.text}\n\n${documentContexts.join("\n\n")}`
      : documentContexts.join("\n\n");
  }
}
