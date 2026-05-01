import { describe, it, expect } from "vitest";
import { checkProfanity, detectPII, redactPII } from "../src/builtins/moderation.js";

describe("moderation", () => {
  describe("checkProfanity", () => {
    it("returns empty array when no profanity found", () => {
      const result = checkProfanity("Hello, how are you?", ["badword"]);
      expect(result).toEqual([]);
    });

    it("detects profanity words (case-insensitive)", () => {
      const result = checkProfanity("This contains BADWORD here", ["badword", "other"]);
      expect(result).toEqual(["badword"]);
    });

    it("detects multiple profanity words", () => {
      const result = checkProfanity("bad1 and bad2 in text", ["bad1", "bad2", "bad3"]);
      expect(result).toEqual(["bad1", "bad2"]);
    });

    it("returns empty array with empty word list", () => {
      const result = checkProfanity("any text", []);
      expect(result).toEqual([]);
    });
  });

  describe("detectPII", () => {
    it("detects email addresses", () => {
      const result = detectPII("Contact me at user@example.com please");
      expect(result).toHaveLength(1);
      expect(result[0].type).toBe("email");
      expect(result[0].match).toBe("user@example.com");
    });

    it("detects phone numbers", () => {
      const result = detectPII("Call me at 555-123-4567");
      expect(result).toHaveLength(1);
      expect(result[0].type).toBe("phone");
    });

    it("detects SSN patterns", () => {
      const result = detectPII("My SSN is 123-45-6789");
      expect(result.some((r) => r.type === "ssn")).toBe(true);
    });

    it("detects credit card numbers", () => {
      const result = detectPII("Card: 4111-1111-1111-1111");
      expect(result.some((r) => r.type === "creditCard")).toBe(true);
    });

    it("detects multiple PII types", () => {
      const result = detectPII("Email: a@b.com, Phone: 555-123-4567");
      expect(result.length).toBeGreaterThanOrEqual(2);
      const types = result.map((r) => r.type);
      expect(types).toContain("email");
      expect(types).toContain("phone");
    });

    it("returns empty array for clean text", () => {
      const result = detectPII("Just a normal message with no personal info.");
      expect(result).toHaveLength(0);
    });
  });

  describe("redactPII", () => {
    it("redacts email addresses", () => {
      const result = redactPII("Contact user@example.com");
      expect(result).toBe("Contact [REDACTED]");
    });

    it("redacts phone numbers", () => {
      const result = redactPII("Call 555-123-4567");
      expect(result).toBe("Call [REDACTED]");
    });

    it("redacts multiple PII instances", () => {
      const result = redactPII("Email: a@b.com, Phone: 555-123-4567");
      expect(result).not.toContain("a@b.com");
      expect(result).not.toContain("555-123-4567");
      expect(result.match(/\[REDACTED\]/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it("leaves clean text unchanged", () => {
      const text = "Nothing to redact here.";
      expect(redactPII(text)).toBe(text);
    });
  });
});
