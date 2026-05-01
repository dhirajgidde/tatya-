import { describe, it, expect } from "vitest";
import { renderTable } from "../src/table.js";

describe("Table", () => {
  it("renders a basic table", () => {
    const result = renderTable(
      [{ header: "Name" }, { header: "Value" }],
      [["foo", "bar"], ["baz", "qux"]],
    );
    expect(result).toContain("Name");
    expect(result).toContain("Value");
    expect(result).toContain("foo");
    expect(result).toContain("bar");
  });

  it("handles empty rows", () => {
    const result = renderTable(
      [{ header: "A" }, { header: "B" }],
      [],
    );
    expect(result).toContain("A");
    expect(result).toContain("B");
  });

  it("auto-calculates column widths", () => {
    const result = renderTable(
      [{ header: "X" }],
      [["longvalue"]],
    );
    // The column should be wide enough for "longvalue"
    const lines = result.split("\n");
    // Top border should be wider than just header "X"
    expect(lines[0].length).toBeGreaterThan(5);
  });

  it("supports right alignment", () => {
    const result = renderTable(
      [{ header: "Num", align: "right" }],
      [["42"]],
    );
    expect(result).toContain("42");
  });

  it("handles ANSI-colored content in width calculation", () => {
    const colored = "\x1b[31mred\x1b[0m";
    const result = renderTable(
      [{ header: "Color" }],
      [[colored]],
    );
    // Should render without crashing and contain the content
    expect(result).toContain("red");
  });
});
