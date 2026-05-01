import { describe, it, expect } from "vitest";
import { formatForMessaging, channelSupportsMarkdown } from "../src/format.js";

describe("channelSupportsMarkdown", () => {
  it("returns true for markdown-capable channels", () => {
    expect(channelSupportsMarkdown("webchat")).toBe(true);
    expect(channelSupportsMarkdown("discord")).toBe(true);
    expect(channelSupportsMarkdown("slack")).toBe(true);
    expect(channelSupportsMarkdown("matrix")).toBe(true);
  });

  it("returns false for plain-text channels", () => {
    expect(channelSupportsMarkdown("telegram")).toBe(false);
    expect(channelSupportsMarkdown("whatsapp")).toBe(false);
    expect(channelSupportsMarkdown("signal")).toBe(false);
    expect(channelSupportsMarkdown("irc")).toBe(false);
  });
});

describe("formatForMessaging", () => {
  it("strips bold markers (**text**)", () => {
    expect(formatForMessaging("This is **bold** text")).toBe("This is bold text");
  });

  it("strips bold markers (__text__)", () => {
    expect(formatForMessaging("This is __bold__ text")).toBe("This is bold text");
  });

  it("strips italic markers (*text*)", () => {
    expect(formatForMessaging("This is *italic* text")).toBe("This is italic text");
  });

  it("strips italic markers (_text_)", () => {
    expect(formatForMessaging("This is _italic_ text")).toBe("This is italic text");
  });

  it("does not break contractions with underscores", () => {
    expect(formatForMessaging("don't break_this_variable")).toBe("don't break_this_variable");
  });

  it("strips strikethrough markers (~~text~~)", () => {
    expect(formatForMessaging("This is ~~removed~~ text")).toBe("This is removed text");
  });

  it("converts headers to uppercase", () => {
    const result = formatForMessaging("### My Header\nSome content");
    expect(result).toContain("MY HEADER");
    expect(result).toContain("Some content");
    expect(result).not.toContain("###");
  });

  it("converts multi-level headers", () => {
    expect(formatForMessaging("# Title")).toContain("TITLE");
    expect(formatForMessaging("## Subtitle")).toContain("SUBTITLE");
    expect(formatForMessaging("###### Small")).toContain("SMALL");
  });

  it("removes inline backticks", () => {
    expect(formatForMessaging("Use the `loadConfig` function")).toBe("Use the loadConfig function");
  });

  it("converts fenced code blocks to indented text", () => {
    const input = "Here is code:\n```js\nconst x = 1;\nconsole.log(x);\n```\nDone.";
    const result = formatForMessaging(input);
    expect(result).toContain("  const x = 1;");
    expect(result).toContain("  console.log(x);");
    expect(result).not.toContain("```");
  });

  it("normalizes smart/curly quotes", () => {
    expect(formatForMessaging("He said \u201Chello\u201D")).toBe('He said "hello"');
    expect(formatForMessaging("It\u2019s fine")).toBe("It's fine");
  });

  it("removes excessive repeated quotes", () => {
    expect(formatForMessaging('He said ""hello""')).toBe('He said "hello"');
    expect(formatForMessaging("It''s fine")).toBe("It's fine");
  });

  it("removes excessive commas", () => {
    expect(formatForMessaging("a,,, b")).toBe("a, b");
  });

  it("limits excessive dots to ellipsis", () => {
    expect(formatForMessaging("wait......")).toBe("wait...");
  });

  it("converts markdown links to plain text", () => {
    expect(formatForMessaging("Visit [Google](https://google.com) now")).toBe(
      "Visit Google (https://google.com) now"
    );
  });

  it("cleans horizontal rules", () => {
    expect(formatForMessaging("above\n*****\nbelow")).toBe("above\n---\nbelow");
  });

  it("collapses excessive blank lines", () => {
    const result = formatForMessaging("a\n\n\n\n\n\nb");
    const blankLines = result.split("\n").filter((l) => l === "").length;
    expect(blankLines).toBeLessThanOrEqual(2);
  });

  it("handles combined markdown in a realistic response", () => {
    const input = [
      "### Getting Started",
      "",
      "Here's how to **configure** your `tatya.config.yaml`:",
      "",
      "1. Create the *config file*",
      "2. Set your `API_KEY`",
      "",
      "```yaml",
      "llm:",
      '  defaultProvider: "anthropic"',
      "```",
      "",
      "That's it!",
    ].join("\n");

    const result = formatForMessaging(input);

    // No markdown artifacts
    expect(result).not.toContain("**");
    expect(result).not.toContain("```");
    expect(result).not.toContain("`");
    expect(result).not.toContain("###");

    // Content preserved
    expect(result).toContain("GETTING STARTED");
    expect(result).toContain("configure");
    expect(result).toContain("tatya.config.yaml");
    expect(result).toContain("API_KEY");
    expect(result).toContain("That's it!");
  });
});
