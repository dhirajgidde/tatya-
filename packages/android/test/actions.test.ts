import { describe, it, expect } from "vitest";
import { escapeForAdbInput, KeyCodes } from "../src/actions.js";

describe("escapeForAdbInput", () => {
  it("escapes spaces", () => {
    expect(escapeForAdbInput("hello world")).toBe("hello\\ world");
  });

  it("escapes single quotes", () => {
    expect(escapeForAdbInput("it's")).toBe("it\\'s");
  });

  it("escapes double quotes", () => {
    expect(escapeForAdbInput('say "hi"')).toBe('say\\ \\"hi\\"');
  });

  it("escapes parentheses", () => {
    expect(escapeForAdbInput("(test)")).toBe("\\(test\\)");
  });

  it("escapes ampersand", () => {
    expect(escapeForAdbInput("a&b")).toBe("a\\&b");
  });

  it("escapes pipe", () => {
    expect(escapeForAdbInput("a|b")).toBe("a\\|b");
  });

  it("escapes semicolons", () => {
    expect(escapeForAdbInput("a;b")).toBe("a\\;b");
  });

  it("escapes dollar sign", () => {
    expect(escapeForAdbInput("$HOME")).toBe("\\$HOME");
  });

  it("escapes backslash", () => {
    expect(escapeForAdbInput("a\\b")).toBe("a\\\\b");
  });

  it("escapes backticks", () => {
    expect(escapeForAdbInput("`cmd`")).toBe("\\`cmd\\`");
  });

  it("escapes angle brackets", () => {
    expect(escapeForAdbInput("<tag>")).toBe("\\<tag\\>");
  });

  it("escapes exclamation mark", () => {
    expect(escapeForAdbInput("hello!")).toBe("hello\\!");
  });

  it("escapes hash", () => {
    expect(escapeForAdbInput("#comment")).toBe("\\#comment");
  });

  it("escapes asterisk and question mark", () => {
    expect(escapeForAdbInput("*.txt")).toBe("\\*.txt");
    expect(escapeForAdbInput("file?")).toBe("file\\?");
  });

  it("escapes tilde", () => {
    expect(escapeForAdbInput("~user")).toBe("\\~user");
  });

  it("escapes curly braces", () => {
    expect(escapeForAdbInput("{a,b}")).toBe("\\{a,b\\}");
  });

  it("does not escape alphanumeric characters", () => {
    expect(escapeForAdbInput("abc123")).toBe("abc123");
  });

  it("does not escape dots or commas", () => {
    expect(escapeForAdbInput("hello.world,test")).toBe("hello.world,test");
  });

  it("handles empty string", () => {
    expect(escapeForAdbInput("")).toBe("");
  });

  it("handles complex real-world text", () => {
    const input = "Hello World! How's it going?";
    const escaped = escapeForAdbInput(input);
    expect(escaped).toBe("Hello\\ World\\!\\ How\\'s\\ it\\ going\\?");
  });
});

describe("KeyCodes", () => {
  it("has HOME = 3", () => {
    expect(KeyCodes.HOME).toBe(3);
  });

  it("has BACK = 4", () => {
    expect(KeyCodes.BACK).toBe(4);
  });

  it("has ENTER = 66", () => {
    expect(KeyCodes.ENTER).toBe(66);
  });

  it("has POWER = 26", () => {
    expect(KeyCodes.POWER).toBe(26);
  });

  it("has DEL = 67", () => {
    expect(KeyCodes.DEL).toBe(67);
  });

  it("has APP_SWITCH = 187", () => {
    expect(KeyCodes.APP_SWITCH).toBe(187);
  });
});
