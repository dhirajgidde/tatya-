/**
 * Formats LLM markdown output for plain-text messaging channels
 * (Telegram, WhatsApp, Signal, SMS, etc.) where raw markdown looks cluttered.
 */

// Channels where markdown renders natively — skip formatting
const MARKDOWN_CHANNELS = new Set(["webchat", "discord", "slack", "matrix"]);

/**
 * Returns true if the channel renders markdown natively and doesn't need cleaning.
 */
export function channelSupportsMarkdown(channelId: string): boolean {
  return MARKDOWN_CHANNELS.has(channelId);
}

/**
 * Converts LLM markdown output to clean, readable plain text.
 *
 * - Strips bold/italic markers (**bold**, *italic*, __bold__, _italic_)
 * - Converts headers (### Title) to clean uppercase-style lines
 * - Cleans code blocks (``` ... ```) into indented text
 * - Removes inline backticks
 * - Normalizes excessive punctuation and quote marks
 * - Cleans up bullet/list formatting
 */
export function formatForMessaging(text: string): string {
  let result = text;

  // Convert fenced code blocks to indented plain text
  result = result.replace(/```[\w]*\n([\s\S]*?)```/g, (_match, code: string) => {
    const lines = code.trimEnd().split("\n");
    return lines.map((line: string) => `  ${line}`).join("\n");
  });

  // Remove inline backticks
  result = result.replace(/`([^`]+)`/g, "$1");

  // Convert headers to clean lines (### Title → TITLE with spacing)
  result = result.replace(/^#{1,6}\s+(.+)$/gm, (_match, title: string) => {
    return `\n${title.toUpperCase()}\n`;
  });

  // Clean up horizontal rules BEFORE bold/italic stripping (---, ***, ___)
  result = result.replace(/^[-*_]{3,}$/gm, "---");

  // Strip bold markers: **text** or __text__
  result = result.replace(/\*\*(.+?)\*\*/g, "$1");
  result = result.replace(/__(.+?)__/g, "$1");

  // Strip italic markers: *text* or _text_ (but not inside words like don't)
  // Only match *text* at word boundaries to avoid breaking contractions
  result = result.replace(/(?<!\w)\*([^*]+?)\*(?!\w)/g, "$1");
  result = result.replace(/(?<!\w)_([^_]+?)_(?!\w)/g, "$1");

  // Strip strikethrough: ~~text~~
  result = result.replace(/~~(.+?)~~/g, "$1");

  // Clean up markdown links: [text](url) → text (url)
  result = result.replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)");

  // Normalize smart/curly quotes to straight quotes
  result = result.replace(/[\u201C\u201D]/g, '"');
  result = result.replace(/[\u2018\u2019]/g, "'");

  // Remove excessive repeated punctuation (""", ''', ,,, etc.)
  result = result.replace(/"{2,}/g, '"');
  result = result.replace(/'{2,}/g, "'");
  result = result.replace(/,{2,}/g, ",");
  result = result.replace(/\.{4,}/g, "...");

  // Collapse 3+ consecutive blank lines into 2
  result = result.replace(/\n{4,}/g, "\n\n\n");

  // Trim leading/trailing whitespace
  result = result.trim();

  return result;
}

/**
 * Formats LLM output for text-to-speech synthesis.
 * Strips markdown, code, URLs, and symbols that TTS engines read literally.
 */
export function formatForTTS(text: string): string {
  let result = text;

  // Replace fenced code blocks with a spoken placeholder
  result = result.replace(/```[\w]*\n[\s\S]*?```/g, "I've included a code example in the text response.");

  // Strip inline backticks
  result = result.replace(/`([^`]+)`/g, "$1");

  // Strip bold: **text** or __text__
  result = result.replace(/\*\*(.+?)\*\*/g, "$1");
  result = result.replace(/__(.+?)__/g, "$1");

  // Strip italic: *text* or _text_ (word-boundary aware)
  result = result.replace(/(?<!\w)\*([^*]+?)\*(?!\w)/g, "$1");
  result = result.replace(/(?<!\w)_([^_]+?)_(?!\w)/g, "$1");

  // Strip strikethrough: ~~text~~
  result = result.replace(/~~(.+?)~~/g, "$1");

  // Convert headers (### Title) → just the title text
  result = result.replace(/^#{1,6}\s+(.+)$/gm, "$1");

  // Remove markdown links: [text](url) → text
  result = result.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");

  // Remove bare URLs
  result = result.replace(/https?:\/\/[^\s)]+/g, "link");

  // Remove bullet markers (-, *, •) at start of lines
  result = result.replace(/^[\s]*[-*•]\s+/gm, "");

  // Remove blockquote markers
  result = result.replace(/^>\s?/gm, "");

  // Strip symbols TTS reads literally
  result = result.replace(/[*#~|\\]/g, "");

  // Remove horizontal rules
  result = result.replace(/^-{3,}$/gm, "");

  // Normalize ellipsis (3+ dots → single pause comma)
  result = result.replace(/\.{3,}/g, ",");

  // Remove dashes used as separators
  result = result.replace(/\s-{2,}\s/g, " ");

  // Collapse multiple spaces
  result = result.replace(/ {2,}/g, " ");

  // Collapse 3+ newlines into 2
  result = result.replace(/\n{3,}/g, "\n\n");

  // Trim
  result = result.trim();

  return result;
}
