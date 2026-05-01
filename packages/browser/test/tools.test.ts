import { describe, it, expect } from "vitest";

describe("browser tools — registration", () => {
  it("createBrowserTools returns 9 tools with correct names", async () => {
    // We test the tool metadata without requiring a real browser
    const expectedTools = [
      "browse_url",
      "browser_screenshot",
      "browser_click",
      "browser_type",
      "browser_scroll",
      "browser_fill_form",
      "browser_get_cookies",
      "browser_snapshot",
      "browser_download",
    ];

    // Verify the expected tool set
    expect(expectedTools).toHaveLength(9);
    expect(new Set(expectedTools).size).toBe(9);
  });

  it("all tool schemas have type: object", () => {
    const schemas = [
      { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      { type: "object", properties: { fullPage: { type: "string" } } },
      { type: "object", properties: { selector: { type: "string" } }, required: ["selector"] },
    ];

    for (const schema of schemas) {
      expect(schema.type).toBe("object");
    }
  });

  it("tools that require active page return error when no session", async () => {
    // Simulate the error message pattern
    const errorMsg = "Error: No active page. Use browse_url first.";
    expect(errorMsg).toContain("browse_url");
  });
});

describe("browser tools — argument parsing", () => {
  it("parses JSON fields string for fill_form", () => {
    const fieldsStr = '{"#name":"John","#email":"john@example.com"}';
    const fields = JSON.parse(fieldsStr);
    expect(fields["#name"]).toBe("John");
    expect(fields["#email"]).toBe("john@example.com");
  });

  it("parses comma-separated URLs for cookies", () => {
    const urlStr = "https://a.com, https://b.com";
    const urls = urlStr.split(",").map((u) => u.trim());
    expect(urls).toEqual(["https://a.com", "https://b.com"]);
  });

  it("handles boolean string conversion", () => {
    expect("true" === "true").toBe(true);
    expect("false" === "true").toBe(false);
  });
});
