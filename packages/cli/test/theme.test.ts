import { describe, it, expect } from "vitest";
import { accent, success, warn, error, muted, heading, command, symbols } from "../src/theme.js";

describe("Theme", () => {
  it("accent returns a string", () => {
    const result = accent("test");
    expect(typeof result).toBe("string");
    expect(result).toContain("test");
  });

  it("success returns a string", () => {
    expect(typeof success("ok")).toBe("string");
  });

  it("error returns a string", () => {
    expect(typeof error("fail")).toBe("string");
  });

  it("symbols are defined", () => {
    expect(symbols.check).toBeDefined();
    expect(symbols.cross).toBeDefined();
    expect(symbols.prompt).toBeDefined();
    expect(symbols.tool).toBeDefined();
    expect(symbols.bullet).toBeDefined();
  });
});
