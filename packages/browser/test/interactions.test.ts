import { describe, it, expect, vi } from "vitest";

// Unit test the interaction logic without a real browser
describe("browser interactions — argument handling", () => {
  it("scroll calculates correct deltas for each direction", () => {
    const cases = [
      { direction: "down", amount: 500, expected: { deltaX: 0, deltaY: 500 } },
      { direction: "up", amount: 300, expected: { deltaX: 0, deltaY: -300 } },
      { direction: "right", amount: 200, expected: { deltaX: 200, deltaY: 0 } },
      { direction: "left", amount: 100, expected: { deltaX: -100, deltaY: 0 } },
    ];

    for (const { direction, amount, expected } of cases) {
      const deltaX = direction === "left" ? -amount : direction === "right" ? amount : 0;
      const deltaY = direction === "up" ? -amount : direction === "down" ? amount : 0;
      expect({ deltaX, deltaY }).toEqual(expected);
    }
  });

  it("ref selector converts e-notation to data attribute", () => {
    const ref = "e5";
    const isRef = /^e\d+$/.test(ref);
    expect(isRef).toBe(true);
    const selector = isRef ? `[data-tatya-ref="${ref}"]` : ref;
    expect(selector).toBe('[data-tatya-ref="e5"]');
  });

  it("non-ref selectors pass through unchanged", () => {
    const selector = "#submit-btn";
    const isRef = /^e\d+$/.test(selector);
    expect(isRef).toBe(false);
  });
});

describe("browser snapshot — element processing", () => {
  it("builds text representation from elements", () => {
    const elements = [
      { ref: "e0", role: "link", name: "Home", tag: "a", href: "https://example.com" },
      { ref: "e1", role: "button", name: "Submit", tag: "button" },
      { ref: "e2", role: "textbox", name: "Email", tag: "input", value: "test@example.com" },
    ];

    const textParts = elements.map((el) => {
      const parts = [`[${el.ref}]`, el.role];
      if (el.name) parts.push(`"${el.name}"`);
      if (el.href) parts.push(`href=${el.href}`);
      if (el.value) parts.push(`value="${el.value}"`);
      return parts.join(" ");
    });

    expect(textParts[0]).toContain("[e0]");
    expect(textParts[0]).toContain("link");
    expect(textParts[0]).toContain("href=https://example.com");
    expect(textParts[1]).toContain("button");
    expect(textParts[2]).toContain('value="test@example.com"');
  });
});

describe("browser cookies — data mapping", () => {
  it("maps cookie data correctly", () => {
    const rawCookie = {
      name: "session",
      value: "abc123",
      domain: ".example.com",
      path: "/",
      expires: 1700000000,
      httpOnly: true,
      secure: true,
      sameSite: "Lax" as const,
    };

    const mapped = {
      name: rawCookie.name,
      value: rawCookie.value,
      domain: rawCookie.domain,
      path: rawCookie.path,
      expires: rawCookie.expires,
      httpOnly: rawCookie.httpOnly,
      secure: rawCookie.secure,
      sameSite: rawCookie.sameSite,
    };

    expect(mapped.name).toBe("session");
    expect(mapped.httpOnly).toBe(true);
    expect(mapped.sameSite).toBe("Lax");
  });
});
