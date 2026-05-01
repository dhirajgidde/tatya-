import type { LLMProvider } from "@tatya/core";
import { createLogger } from "@tatya/core";
import { CodingAgent } from "./agent.js";
import type { ConfirmFn } from "./types.js";

const log = createLogger("code:telegram");

/** Strip ANSI escape codes from a string. */
function stripAnsi(str: string): string {
  return str.replace(/\x1b\[[0-9;]*m/g, "");
}

/** Truncate text to fit Telegram's 4096-char message limit with room for formatting. */
function truncateForTelegram(text: string, maxLen = 3800): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen) + "\n\n(truncated)";
}

interface CodingSession {
  agent: CodingAgent;
  chatId: number | string;
}

interface TelegramSendFn {
  (chatId: number | string, text: string): Promise<void>;
}

interface TelegramConfirmFn {
  (chatId: number | string, text: string): Promise<boolean>;
}

interface TelegramTypingFn {
  (chatId: number | string): Promise<void>;
}

/**
 * Bridges CodingAgent ↔ Telegram.
 * Manages per-user coding sessions with confirmations via inline keyboards.
 */
export class TelegramCodingBridge {
  private sessions = new Map<string, CodingSession>();

  /**
   * Start a coding session for a Telegram user.
   */
  async startSession(
    userId: string,
    chatId: number | string,
    projectDir: string,
    provider: LLMProvider,
    model: string,
    sendMessage: TelegramSendFn,
    sendConfirmation: TelegramConfirmFn,
  ): Promise<string> {
    // End existing session if any
    this.sessions.delete(userId);

    const confirmFn: ConfirmFn = async (toolName, description) => {
      const cleanDesc = truncateForTelegram(stripAnsi(description));
      const text = `🔧 *${toolName}*\n\`\`\`\n${cleanDesc}\n\`\`\`\nApprove this action?`;
      return sendConfirmation(chatId, text);
    };

    const agent = new CodingAgent({
      provider,
      model,
      projectDir,
      confirmFn,
    });

    const projectInfo = await agent.init();
    this.sessions.set(userId, { agent, chatId });

    const parts = [projectInfo.language];
    if (projectInfo.packageManager) parts.push(projectInfo.packageManager);
    if (projectInfo.framework) parts.push(projectInfo.framework);
    if (projectInfo.hasGit) parts.push(`git:${projectInfo.gitBranch ?? "unknown"}`);

    log.info({ userId, projectDir }, "Coding session started");
    return `Coding mode active for \`${projectDir}\`\n${parts.join(", ")} — ${agent.getToolCount()} tools available`;
  }

  /**
   * Process a message from a user who is in coding mode.
   */
  async processMessage(
    userId: string,
    text: string,
    sendMessage: TelegramSendFn,
    sendTyping: TelegramTypingFn,
  ): Promise<void> {
    const session = this.sessions.get(userId);
    if (!session) return;

    try {
      await sendTyping(session.chatId);
      const result = await session.agent.process(text);

      // Strip any ANSI codes that leaked through
      const clean = stripAnsi(result.content);
      const reply = truncateForTelegram(clean);

      await sendMessage(session.chatId, reply);
    } catch (err) {
      log.error({ err, userId }, "Coding session error");
      await sendMessage(session.chatId, `Error: ${(err as Error).message}`);
    }
  }

  /** Check if user is in coding mode. */
  isActive(userId: string): boolean {
    return this.sessions.has(userId);
  }

  /** End a user's coding session. */
  endSession(userId: string): void {
    if (this.sessions.delete(userId)) {
      log.info({ userId }, "Coding session ended");
    }
  }
}
