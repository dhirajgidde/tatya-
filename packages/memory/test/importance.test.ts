import { describe, it, expect } from "vitest";
import { scoreImportance } from "../src/importance.js";

describe("scoreImportance", () => {
  it("returns base score for average message", () => {
    const score = scoreImportance({
      userText: "Tell me about the weather forecast",
      assistantText: "The weather today is partly cloudy with a high of 72F.",
      hadToolCalls: false,
      messageLength: 80,
    });
    expect(score).toBeGreaterThanOrEqual(0);
    expect(score).toBeLessThanOrEqual(1);
    expect(score).toBeCloseTo(0.3, 1);
  });

  it("scores greetings low", () => {
    const score = scoreImportance({
      userText: "hi",
      assistantText: "Hello! How can I help you?",
      hadToolCalls: false,
      messageLength: 2,
    });
    // Short message (-0.15) + greeting (-0.15) from base 0.3 = 0.0
    expect(score).toBeLessThanOrEqual(0.15);
  });

  it("scores 'thanks' as trivial", () => {
    const score = scoreImportance({
      userText: "thanks",
      assistantText: "You're welcome!",
      hadToolCalls: false,
      messageLength: 6,
    });
    expect(score).toBeLessThanOrEqual(0.15);
  });

  it("scores decisions/preferences high", () => {
    const score = scoreImportance({
      userText: "I prefer dark mode for all my interfaces",
      assistantText: "Noted, I'll remember your preference for dark mode.",
      hadToolCalls: false,
      messageLength: 80,
    });
    // base 0.3 + decisions 0.2 = 0.5
    expect(score).toBeGreaterThanOrEqual(0.5);
  });

  it("scores explicit 'remember' requests highest", () => {
    const score = scoreImportance({
      userText: "Remember that my birthday is March 15th",
      assistantText: "I'll remember that your birthday is March 15th.",
      hadToolCalls: false,
      messageLength: 80,
    });
    // base 0.3 + remember 0.35 + personal_facts 0.25 = 0.9
    expect(score).toBeGreaterThanOrEqual(0.8);
  });

  it("boosts score for tool calls", () => {
    const withoutTools = scoreImportance({
      userText: "Check the status of my project",
      assistantText: "Your project is on track.",
      hadToolCalls: false,
      messageLength: 60,
    });
    const withTools = scoreImportance({
      userText: "Check the status of my project",
      assistantText: "Your project is on track.",
      hadToolCalls: true,
      messageLength: 60,
    });
    expect(withTools).toBeGreaterThan(withoutTools);
    expect(withTools - withoutTools).toBeCloseTo(0.15, 2);
  });

  it("boosts long messages", () => {
    const longText = "This is a really long message about an important topic. ".repeat(5);
    const score = scoreImportance({
      userText: longText,
      assistantText: "Acknowledged.",
      hadToolCalls: false,
      messageLength: longText.length,
    });
    // base 0.3 + long 0.1 = 0.4
    expect(score).toBeGreaterThanOrEqual(0.4);
  });

  it("penalizes short messages", () => {
    const score = scoreImportance({
      userText: "ok",
      assistantText: "Alright!",
      hadToolCalls: false,
      messageLength: 2,
    });
    // base 0.3 - short 0.15 - greeting(ok) 0.15 = 0.0
    expect(score).toBeLessThanOrEqual(0.15);
  });

  it("clamps score to [0.0, 1.0]", () => {
    // Stack everything positive
    const high = scoreImportance({
      userText: "Remember that my email address is test@example.com and I prefer this",
      assistantText: "I'll remember your email preference.",
      hadToolCalls: true,
      messageLength: 250,
    });
    expect(high).toBeLessThanOrEqual(1.0);
    expect(high).toBeGreaterThanOrEqual(0.0);

    // Stack everything negative
    const low = scoreImportance({
      userText: "ok",
      assistantText: "k",
      hadToolCalls: false,
      messageLength: 2,
    });
    expect(low).toBeGreaterThanOrEqual(0.0);
    expect(low).toBeLessThanOrEqual(1.0);
  });

  it("detects personal facts in assistant text", () => {
    const score = scoreImportance({
      userText: "What's stored about me?",
      assistantText: "Your email is test@example.com and your phone is 555-1234.",
      hadToolCalls: false,
      messageLength: 80,
    });
    // Should get personal facts boost from assistant text
    expect(score).toBeGreaterThanOrEqual(0.5);
  });
});
