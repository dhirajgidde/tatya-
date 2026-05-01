import { Bot, InputFile } from "grammy";
import {
  type Channel,
  type ChannelStatus,
  type InboundMessage,
  type OutboundMessage,
  type Attachment,
  generateId,
  chunkText,
  createLogger,
} from "@tatya/core";
import { writeFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

const log = createLogger("telegram");

export class TelegramChannel implements Channel {
  id = "telegram";
  private bot: Bot | null = null;
  private _status: ChannelStatus = "disconnected";
  private pendingConfirms = new Map<string, (approved: boolean) => void>();
  private _config: Record<string, unknown> | null = null;
  private _onMessage: ((msg: InboundMessage) => void) | null = null;
  private _reconnectAttempt = 0;
  private _reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private _maxReconnectDelay = 60_000; // cap at 60s

  status(): ChannelStatus {
    return this._status;
  }

  async start(
    config: Record<string, unknown>,
    onMessage: (msg: InboundMessage) => void,
  ): Promise<void> {
    this._config = config;
    this._onMessage = onMessage;
    this._reconnectAttempt = 0;

    const token = config.botToken as string;
    if (!token) throw new Error("Telegram botToken is required");

    this.bot = new Bot(token);
    this._status = "connecting";

    // Helper to download a Telegram file to local disk
    const downloadTelegramFile = async (fileId: string, ext: string): Promise<string> => {
      const file = await this.bot!.api.getFile(fileId);
      const filePath = file.file_path;
      if (!filePath) throw new Error("No file_path from Telegram");
      const url = `https://api.telegram.org/file/bot${token}/${filePath}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Failed to download: HTTP ${response.status}`);
      const buffer = Buffer.from(await response.arrayBuffer());
      const dir = resolve("./data/media/telegram");
      await mkdir(dir, { recursive: true });
      const localPath = resolve(dir, `${fileId}${ext}`);
      await writeFile(localPath, buffer);
      return localPath;
    };

    this.bot.on("message:text", (ctx) => {
      const msg: InboundMessage = {
        id: generateId(),
        channelId: this.id,
        from: String(ctx.from.id),
        fromName: ctx.from.first_name,
        text: ctx.message.text,
        timestamp: ctx.message.date * 1000,
        metadata: { chatId: ctx.chat.id },
      };
      onMessage(msg);
    });

    // Handle photo messages
    this.bot.on("message:photo", async (ctx) => {
      try {
        const photos = ctx.message.photo;
        const largest = photos[photos.length - 1];
        const localPath = await downloadTelegramFile(largest.file_id, ".jpg");
        const attachment: Attachment = {
          type: "image",
          filePath: localPath,
          mimeType: "image/jpeg",
          fileName: `photo_${largest.file_id}.jpg`,
        };
        const msg: InboundMessage = {
          id: generateId(),
          channelId: this.id,
          from: String(ctx.from.id),
          fromName: ctx.from.first_name,
          text: ctx.message.caption ?? "[Sent a photo]",
          timestamp: ctx.message.date * 1000,
          metadata: { chatId: ctx.chat.id },
          attachments: [attachment],
        };
        onMessage(msg);
      } catch (err) {
        log.warn({ err }, "Failed to process Telegram photo");
      }
    });

    // Handle voice messages
    this.bot.on("message:voice", async (ctx) => {
      try {
        const voice = ctx.message.voice;
        const localPath = await downloadTelegramFile(voice.file_id, ".ogg");
        const attachment: Attachment = {
          type: "audio",
          filePath: localPath,
          mimeType: voice.mime_type ?? "audio/ogg",
          fileName: `voice_${voice.file_id}.ogg`,
        };
        const msg: InboundMessage = {
          id: generateId(),
          channelId: this.id,
          from: String(ctx.from.id),
          fromName: ctx.from.first_name,
          text: "[Sent a voice message]",
          timestamp: ctx.message.date * 1000,
          metadata: { chatId: ctx.chat.id },
          attachments: [attachment],
        };
        onMessage(msg);
      } catch (err) {
        log.warn({ err }, "Failed to process Telegram voice");
      }
    });

    // Handle document messages
    this.bot.on("message:document", async (ctx) => {
      try {
        const doc = ctx.message.document;
        const ext = doc.file_name ? `.${doc.file_name.split(".").pop()}` : "";
        const localPath = await downloadTelegramFile(doc.file_id, ext);
        const attachment: Attachment = {
          type: "document",
          filePath: localPath,
          mimeType: doc.mime_type ?? "application/octet-stream",
          fileName: doc.file_name ?? `doc_${doc.file_id}`,
        };
        const msg: InboundMessage = {
          id: generateId(),
          channelId: this.id,
          from: String(ctx.from.id),
          fromName: ctx.from.first_name,
          text: ctx.message.caption ?? `[Sent a document: ${doc.file_name ?? "file"}]`,
          timestamp: ctx.message.date * 1000,
          metadata: { chatId: ctx.chat.id },
          attachments: [attachment],
        };
        onMessage(msg);
      } catch (err) {
        log.warn({ err }, "Failed to process Telegram document");
      }
    });

    // Handle inline keyboard button presses (for coding mode confirmations)
    this.bot.on("callback_query:data", async (ctx) => {
      const data = ctx.callbackQuery.data; // "confirm:<id>:yes" or "confirm:<id>:no"
      const parts = data.split(":");
      if (parts[0] === "confirm" && parts.length === 3) {
        const [, id, action] = parts;
        const resolver = this.pendingConfirms.get(id);
        if (resolver) {
          resolver(action === "yes");
          this.pendingConfirms.delete(id);
          await ctx.answerCallbackQuery({ text: action === "yes" ? "Approved" : "Denied" });
          // Remove the inline keyboard buttons after decision
          try {
            await ctx.editMessageReplyMarkup({ reply_markup: undefined });
          } catch { /* message may already be edited */ }
        } else {
          await ctx.answerCallbackQuery({ text: "Expired or already handled" });
        }
      }
    });

    this.bot.catch((err) => {
      log.error({ err: err.error }, "Telegram bot error");
      this._status = "error";
    });

    this.bot.start({
      onStart: () => {
        this._status = "connected";
        this._reconnectAttempt = 0; // reset on successful connect
        log.info("Telegram bot started (polling)");
      },
    }).catch((err) => {
      log.error({ err }, "Telegram polling stopped");
      this._status = "error";
      this.scheduleReconnect();
    });
  }

  private scheduleReconnect(): void {
    if (this._reconnectTimer) return; // already scheduled
    if (!this._config || !this._onMessage) return;

    const delay = Math.min(1000 * Math.pow(2, this._reconnectAttempt), this._maxReconnectDelay);
    this._reconnectAttempt++;
    this._status = "connecting";
    log.info({ delay, attempt: this._reconnectAttempt }, "Telegram scheduling reconnect");

    this._reconnectTimer = setTimeout(async () => {
      this._reconnectTimer = null;
      try {
        // Clean up old bot instance
        if (this.bot) {
          try { await this.bot.stop(); } catch { /* ignore */ }
          this.bot = null;
        }
        await this.start(this._config!, this._onMessage!);
      } catch (err) {
        log.error({ err }, "Telegram reconnect failed");
        this.scheduleReconnect();
      }
    }, delay);
  }

  async send(msg: OutboundMessage): Promise<void> {
    if (!this.bot) throw new Error("Telegram bot not started");
    if (!msg.text) return;
    const chatId = (msg.metadata?.chatId as number) ?? msg.to;

    // Send document file if documentPath is present
    const documentPath = msg.metadata?.documentPath as string | undefined;
    if (documentPath) {
      try {
        await this.bot.api.sendDocument(chatId, new InputFile(documentPath), {
          caption: msg.text.slice(0, 1024),
        });
        return;
      } catch (err) {
        log.warn({ err }, "Failed to send document, falling back to text");
      }
    }

    // Send generated image as a photo if imagePath is present
    const imagePath = msg.metadata?.imagePath as string | undefined;
    if (imagePath) {
      try {
        await this.bot.api.sendPhoto(chatId, new InputFile(imagePath), {
          caption: msg.text.slice(0, 1024),
        });
        return;
      } catch (err) {
        log.warn({ err }, "Failed to send photo, falling back to text");
      }
    }

    const chunks = chunkText(msg.text, 4000);
    for (const chunk of chunks) {
      if (!chunk) continue;
      await this.bot.api.sendMessage(chatId, chunk);
    }
  }

  async sendTyping(to: string): Promise<void> {
    if (!this.bot) return;
    // Extract real Telegram chat ID — spawned agents use "agent:name:chatId" format
    const parts = to.split(":");
    const chatId = parts[parts.length - 1];
    try {
      await this.bot.api.sendChatAction(chatId, "typing");
    } catch {
      // Non-fatal — typing indicator failure shouldn't crash the process
    }
  }

  /**
   * Send a confirmation message with inline keyboard and wait for the user's response.
   * Returns true if approved, false if rejected or timed out (5 min).
   */
  async sendConfirmation(chatId: number | string, text: string): Promise<boolean> {
    if (!this.bot) throw new Error("Telegram bot not started");
    const id = generateId().slice(0, 8);
    return new Promise((resolve) => {
      this.pendingConfirms.set(id, resolve);
      this.bot!.api.sendMessage(chatId, text, {
        parse_mode: "Markdown",
        reply_markup: {
          inline_keyboard: [[
            { text: "\u2705 Approve", callback_data: `confirm:${id}:yes` },
            { text: "\u274C Reject", callback_data: `confirm:${id}:no` },
          ]],
        },
      }).catch((err) => {
        log.warn({ err }, "Failed to send confirmation message");
        this.pendingConfirms.delete(id);
        resolve(false);
      });
      // Auto-reject after 5 minutes
      setTimeout(() => {
        if (this.pendingConfirms.has(id)) {
          this.pendingConfirms.delete(id);
          resolve(false);
        }
      }, 5 * 60 * 1000);
    });
  }

  /**
   * Get the underlying Bot API for direct message sending (used by telegram-bridge).
   */
  getBotApi() {
    return this.bot?.api ?? null;
  }

  async stop(): Promise<void> {
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    if (this.bot) {
      await this.bot.stop();
      this._status = "disconnected";
      log.info("Telegram bot stopped");
    }
  }
}
