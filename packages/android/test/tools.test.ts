import { describe, it, expect } from "vitest";
import { createAndroidTools } from "../src/tools.js";
import { AdbClient } from "../src/adb.js";

describe("Android tools — registration", () => {
  // Create tools with a default AdbClient (no actual ADB calls in these tests)
  const adb = new AdbClient();
  const tools = createAndroidTools(adb);

  const EXPECTED_TOOL_NAMES = [
    "android_connect",
    "android_disconnect",
    "android_devices",
    "android_screenshot",
    "android_ui_tree",
    "android_get_activity",
    "android_tap",
    "android_long_press",
    "android_swipe",
    "android_type",
    "android_keyevent",
    "android_open_app",
    "android_shell",
    "android_notifications",
    "android_packages",
    "android_file_push",
    "android_file_pull",
    "android_device_info",
  ];

  it("creates exactly 18 tools", () => {
    expect(tools).toHaveLength(18);
  });

  it("all expected tool names are present", () => {
    const names = tools.map((t) => t.name);
    for (const expected of EXPECTED_TOOL_NAMES) {
      expect(names).toContain(expected);
    }
  });

  it("all tools have unique names", () => {
    const names = tools.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("all tools have a non-empty description", () => {
    for (const tool of tools) {
      expect(tool.description.length).toBeGreaterThan(0);
    }
  });

  it("all tools have schema type: object", () => {
    for (const tool of tools) {
      expect(tool.schema.type).toBe("object");
    }
  });

  it("all tools have a handler function", () => {
    for (const tool of tools) {
      expect(typeof tool.handler).toBe("function");
    }
  });

  it("android_connect requires 'host'", () => {
    const tool = tools.find((t) => t.name === "android_connect")!;
    expect(tool.schema.required).toContain("host");
  });

  it("android_tap requires 'x' and 'y'", () => {
    const tool = tools.find((t) => t.name === "android_tap")!;
    expect(tool.schema.required).toContain("x");
    expect(tool.schema.required).toContain("y");
  });

  it("android_swipe requires x1,y1,x2,y2", () => {
    const tool = tools.find((t) => t.name === "android_swipe")!;
    expect(tool.schema.required).toContain("x1");
    expect(tool.schema.required).toContain("y1");
    expect(tool.schema.required).toContain("x2");
    expect(tool.schema.required).toContain("y2");
  });

  it("android_type requires 'text'", () => {
    const tool = tools.find((t) => t.name === "android_type")!;
    expect(tool.schema.required).toContain("text");
  });

  it("android_keyevent requires 'keycode'", () => {
    const tool = tools.find((t) => t.name === "android_keyevent")!;
    expect(tool.schema.required).toContain("keycode");
  });

  it("android_open_app requires 'package'", () => {
    const tool = tools.find((t) => t.name === "android_open_app")!;
    expect(tool.schema.required).toContain("package");
  });

  it("android_shell requires 'command'", () => {
    const tool = tools.find((t) => t.name === "android_shell")!;
    expect(tool.schema.required).toContain("command");
  });

  it("android_file_push requires 'local' and 'remote'", () => {
    const tool = tools.find((t) => t.name === "android_file_push")!;
    expect(tool.schema.required).toContain("local");
    expect(tool.schema.required).toContain("remote");
  });

  it("android_file_pull requires 'remote' and 'local'", () => {
    const tool = tools.find((t) => t.name === "android_file_pull")!;
    expect(tool.schema.required).toContain("remote");
    expect(tool.schema.required).toContain("local");
  });

  it("tools without required args have no required field or empty", () => {
    const noRequiredTools = ["android_disconnect", "android_devices", "android_screenshot",
      "android_ui_tree", "android_get_activity", "android_notifications",
      "android_packages", "android_device_info"];

    for (const name of noRequiredTools) {
      const tool = tools.find((t) => t.name === name)!;
      expect(!tool.schema.required || tool.schema.required.length === 0).toBe(true);
    }
  });
});
