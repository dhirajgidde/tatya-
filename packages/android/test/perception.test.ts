import { describe, it, expect } from "vitest";
import { parseUiAutomatorXml, formatUiTree } from "../src/perception.js";

const SAMPLE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.example" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Hello World" resource-id="com.example:id/title" class="android.widget.TextView" package="com.example" content-desc="Title text" checkable="false" checked="false" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[100,200][500,300]" />
    <node index="1" text="" resource-id="com.example:id/button" class="android.widget.Button" package="com.example" content-desc="Submit" checkable="false" checked="false" clickable="true" enabled="true" focusable="true" focused="true" scrollable="false" long-clickable="true" password="false" selected="false" bounds="[200,400][800,500]" />
    <node index="2" text="Check me" resource-id="com.example:id/checkbox" class="android.widget.CheckBox" package="com.example" content-desc="" checkable="true" checked="true" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="[100,600][300,700]" />
  </node>
</hierarchy>`;

describe("parseUiAutomatorXml", () => {
  it("parses all node elements from XML", () => {
    const elements = parseUiAutomatorXml(SAMPLE_XML);
    // 4 nodes total: 1 parent FrameLayout + 3 children
    expect(elements.length).toBe(4);
  });

  it("extracts text content", () => {
    const elements = parseUiAutomatorXml(SAMPLE_XML);
    const textView = elements.find((e) => e.text === "Hello World");
    expect(textView).toBeDefined();
    expect(textView!.className).toBe("android.widget.TextView");
  });

  it("extracts resource-id", () => {
    const elements = parseUiAutomatorXml(SAMPLE_XML);
    const button = elements.find((e) => e.resourceId === "com.example:id/button");
    expect(button).toBeDefined();
    expect(button!.contentDesc).toBe("Submit");
  });

  it("parses bounds correctly", () => {
    const elements = parseUiAutomatorXml(SAMPLE_XML);
    const textView = elements.find((e) => e.text === "Hello World")!;
    expect(textView.bounds.left).toBe(100);
    expect(textView.bounds.top).toBe(200);
    expect(textView.bounds.right).toBe(500);
    expect(textView.bounds.bottom).toBe(300);
  });

  it("calculates center coordinates", () => {
    const elements = parseUiAutomatorXml(SAMPLE_XML);
    const textView = elements.find((e) => e.text === "Hello World")!;
    expect(textView.bounds.centerX).toBe(300);
    expect(textView.bounds.centerY).toBe(250);
  });

  it("parses boolean attributes", () => {
    const elements = parseUiAutomatorXml(SAMPLE_XML);
    const button = elements.find((e) => e.resourceId === "com.example:id/button")!;
    expect(button.clickable).toBe(true);
    expect(button.longClickable).toBe(true);
    expect(button.focused).toBe(true);
    expect(button.scrollable).toBe(false);

    const checkbox = elements.find((e) => e.text === "Check me")!;
    expect(checkbox.checkable).toBe(true);
    expect(checkbox.checked).toBe(true);
  });

  it("returns empty array for invalid XML", () => {
    expect(parseUiAutomatorXml("not xml")).toEqual([]);
    expect(parseUiAutomatorXml("")).toEqual([]);
  });
});

describe("formatUiTree", () => {
  it("formats elements with text, coordinates, and flags", () => {
    const elements = parseUiAutomatorXml(SAMPLE_XML);
    const output = formatUiTree(elements);
    const lines = output.split("\n");

    expect(lines.length).toBe(4);
  });

  it("includes clickable flag for interactive elements", () => {
    const elements = parseUiAutomatorXml(SAMPLE_XML);
    const output = formatUiTree(elements);

    expect(output).toContain("clickable");
  });

  it("includes text content in quotes", () => {
    const elements = parseUiAutomatorXml(SAMPLE_XML);
    const output = formatUiTree(elements);

    expect(output).toContain('"Hello World"');
  });

  it("includes center coordinates", () => {
    const elements = parseUiAutomatorXml(SAMPLE_XML);
    const output = formatUiTree(elements);

    // centerX=300, centerY=250 for the Hello World element
    expect(output).toContain("(300,250)");
  });

  it("includes content-desc as desc=", () => {
    const elements = parseUiAutomatorXml(SAMPLE_XML);
    const output = formatUiTree(elements);

    expect(output).toContain('desc="Submit"');
  });

  it("includes short resource-id", () => {
    const elements = parseUiAutomatorXml(SAMPLE_XML);
    const output = formatUiTree(elements);

    expect(output).toContain("id=title");
    expect(output).toContain("id=button");
  });

  it("shows checked state for checkable elements", () => {
    const elements = parseUiAutomatorXml(SAMPLE_XML);
    const output = formatUiTree(elements);

    expect(output).toContain("checked");
  });

  it("returns empty string for empty array", () => {
    expect(formatUiTree([])).toBe("");
  });
});
