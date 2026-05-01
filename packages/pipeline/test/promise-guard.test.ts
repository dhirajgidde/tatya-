import { describe, it, expect } from "vitest";
import { detectUnfulfilledPromises } from "../src/promise-guard.js";

describe("detectUnfulfilledPromises", () => {
  it("returns violated: false when no promise phrase", () => {
    const result = detectUnfulfilledPromises("Here is the weather.", []);
    expect(result.violated).toBe(false);
    expect(result.phrases).toHaveLength(0);
  });

  it("returns violated: false when promise phrase + action tool called", () => {
    const result = detectUnfulfilledPromises("Let me check that for you.", [
      { name: "web_search", isError: false },
    ]);
    expect(result.violated).toBe(false);
  });

  it("detects English promise with no tools", () => {
    const result = detectUnfulfilledPromises("I'm checking that now.", []);
    expect(result.violated).toBe(true);
    expect(result.phrases.length).toBeGreaterThan(0);
  });

  it("detects 'Let me check' variant", () => {
    const result = detectUnfulfilledPromises("Let me check that for you. I'll get back shortly.", []);
    expect(result.violated).toBe(true);
    expect(result.phrases).toContain("Let me check");
  });

  it("detects 'I'll search' variant", () => {
    const result = detectUnfulfilledPromises("I'll search that for you right away.", []);
    expect(result.violated).toBe(true);
  });

  it("detects Marathi promise with no tools", () => {
    const result = detectUnfulfilledPromises("बघतो हं, थांब जरा.", []);
    expect(result.violated).toBe(true);
    expect(result.phrases).toContain("बघतो");
  });

  it("detects चेक करतो Marathi variant", () => {
    const result = detectUnfulfilledPromises("चेक करतो ते.", []);
    expect(result.violated).toBe(true);
  });

  it("does not false-positive on past tense", () => {
    const result = detectUnfulfilledPromises("I checked earlier and found the answer.", []);
    expect(result.violated).toBe(false);
  });

  it("does not false-positive on 'I'm looking at your code'", () => {
    // "looking at" is not in the regex — only "looking into" is
    const result = detectUnfulfilledPromises("I'm looking at your code now.", []);
    expect(result.violated).toBe(false);
  });

  it("strips promise sentence, keeps the rest", () => {
    const result = detectUnfulfilledPromises("I'm checking that now. The answer is 42.", []);
    expect(result.violated).toBe(true);
    expect(result.strippedContent).toBe("The answer is 42.");
  });

  it("strips promise sentence from multi-sentence content", () => {
    const result = detectUnfulfilledPromises(
      "Sure! Let me look into that. Based on what I know, the capital of France is Paris.",
      [],
    );
    expect(result.violated).toBe(true);
    expect(result.strippedContent).toContain("Paris");
    expect(result.strippedContent).not.toContain("Let me look into");
  });

  it("returns violated: false when only passive tools called", () => {
    const result = detectUnfulfilledPromises("I'm checking that now.", [
      { name: "clarify", isError: false },
    ]);
    // clarify is passive — promise is still unfulfilled
    expect(result.violated).toBe(true);
  });

  it("returns violated: false when action + passive tools called", () => {
    const result = detectUnfulfilledPromises("I'm checking that now.", [
      { name: "clarify", isError: false },
      { name: "web_search", isError: false },
    ]);
    expect(result.violated).toBe(false);
  });

  it("handles content with only promise phrases (everything stripped)", () => {
    const result = detectUnfulfilledPromises("I'm checking that for you.", []);
    expect(result.violated).toBe(true);
    expect(result.strippedContent).toBe("");
  });

  it("handles ellipsis without false splitting", () => {
    const result = detectUnfulfilledPromises("I'm searching for that... The result is 7.", []);
    expect(result.violated).toBe(true);
    // The promise sentence with ellipsis should be stripped, keeping "The result is 7."
    expect(result.strippedContent).toContain("7");
  });
});
