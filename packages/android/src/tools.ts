import type { ToolSchema } from "@tatya/core";
import type { AdbClient } from "./adb.js";
import { takeScreenshot, getUiTree, formatUiTree, getCurrentActivity } from "./perception.js";
import { tap, longPress, swipe, typeText, keyEvent, openApp } from "./actions.js";
import { getDeviceInfo, listPackages, getNotifications, pushFile, pullFile } from "./device.js";

interface AndroidTool {
  name: string;
  description: string;
  schema: ToolSchema;
  handler: (args: Record<string, unknown>) => Promise<string>;
}

/**
 * Create all 17 Android tool definitions bound to an AdbClient instance.
 */
export function createAndroidTools(adb: AdbClient): AndroidTool[] {
  return [
    // --- Connection ---
    {
      name: "android_connect",
      description: "Connect to an Android device via ADB over WiFi/TCP",
      schema: {
        type: "object",
        properties: {
          host: { type: "string", description: "Device IP address" },
          port: { type: "string", description: "ADB port (default 5555)" },
        },
        required: ["host"],
      },
      handler: async (args) => {
        const host = args.host as string;
        const port = args.port ? parseInt(args.port as string, 10) : 5555;
        return adb.connect(host, port);
      },
    },
    {
      name: "android_disconnect",
      description: "Disconnect from Android device(s)",
      schema: {
        type: "object",
        properties: {
          target: { type: "string", description: "Specific device to disconnect (ip:port). Omit to disconnect all." },
        },
      },
      handler: async (args) => {
        return adb.disconnect(args.target as string | undefined);
      },
    },
    {
      name: "android_devices",
      description: "List connected Android devices",
      schema: {
        type: "object",
        properties: {},
      },
      handler: async () => {
        const devices = await adb.devices();
        if (devices.length === 0) return "No devices connected";
        return JSON.stringify(devices, null, 2);
      },
    },

    // --- Perception ---
    {
      name: "android_screenshot",
      description: "Capture the device screen as a PNG screenshot and save locally",
      schema: {
        type: "object",
        properties: {},
      },
      handler: async () => {
        const path = await takeScreenshot(adb);
        return `Screenshot saved: ${path}`;
      },
    },
    {
      name: "android_ui_tree",
      description: "Dump the UI hierarchy and return a formatted text representation with element coordinates for tapping",
      schema: {
        type: "object",
        properties: {},
      },
      handler: async () => {
        const elements = await getUiTree(adb);
        if (elements.length === 0) return "No UI elements found";
        return formatUiTree(elements);
      },
    },
    {
      name: "android_get_activity",
      description: "Get the current foreground app and activity name",
      schema: {
        type: "object",
        properties: {},
      },
      handler: async () => {
        return getCurrentActivity(adb);
      },
    },

    // --- Actions ---
    {
      name: "android_tap",
      description: "Tap at screen coordinates (x, y)",
      schema: {
        type: "object",
        properties: {
          x: { type: "string", description: "X coordinate" },
          y: { type: "string", description: "Y coordinate" },
        },
        required: ["x", "y"],
      },
      handler: async (args) => {
        const x = parseInt(args.x as string, 10);
        const y = parseInt(args.y as string, 10);
        return tap(adb, x, y);
      },
    },
    {
      name: "android_long_press",
      description: "Long press at screen coordinates (x, y)",
      schema: {
        type: "object",
        properties: {
          x: { type: "string", description: "X coordinate" },
          y: { type: "string", description: "Y coordinate" },
          duration: { type: "string", description: "Duration in milliseconds (default 1000)" },
        },
        required: ["x", "y"],
      },
      handler: async (args) => {
        const x = parseInt(args.x as string, 10);
        const y = parseInt(args.y as string, 10);
        const duration = args.duration ? parseInt(args.duration as string, 10) : undefined;
        return longPress(adb, x, y, duration);
      },
    },
    {
      name: "android_swipe",
      description: "Swipe from (x1,y1) to (x2,y2) on the screen",
      schema: {
        type: "object",
        properties: {
          x1: { type: "string", description: "Start X coordinate" },
          y1: { type: "string", description: "Start Y coordinate" },
          x2: { type: "string", description: "End X coordinate" },
          y2: { type: "string", description: "End Y coordinate" },
          duration: { type: "string", description: "Duration in milliseconds (default 300)" },
        },
        required: ["x1", "y1", "x2", "y2"],
      },
      handler: async (args) => {
        const x1 = parseInt(args.x1 as string, 10);
        const y1 = parseInt(args.y1 as string, 10);
        const x2 = parseInt(args.x2 as string, 10);
        const y2 = parseInt(args.y2 as string, 10);
        const duration = args.duration ? parseInt(args.duration as string, 10) : undefined;
        return swipe(adb, x1, y1, x2, y2, duration);
      },
    },
    {
      name: "android_type",
      description: "Type text on the device (with proper escaping for special characters)",
      schema: {
        type: "object",
        properties: {
          text: { type: "string", description: "Text to type" },
        },
        required: ["text"],
      },
      handler: async (args) => {
        return typeText(adb, args.text as string);
      },
    },
    {
      name: "android_keyevent",
      description: "Send a key event (Home=3, Back=4, Enter=66, Tab=61, Delete=67, Power=26, AppSwitch=187)",
      schema: {
        type: "object",
        properties: {
          keycode: { type: "string", description: "Android keycode number" },
        },
        required: ["keycode"],
      },
      handler: async (args) => {
        return keyEvent(adb, parseInt(args.keycode as string, 10));
      },
    },
    {
      name: "android_open_app",
      description: "Launch an app by its package name",
      schema: {
        type: "object",
        properties: {
          package: { type: "string", description: "Package name (e.g. com.whatsapp)" },
        },
        required: ["package"],
      },
      handler: async (args) => {
        return openApp(adb, args.package as string);
      },
    },

    // --- System ---
    {
      name: "android_shell",
      description: "Run a shell command on the Android device (dangerous commands are blocked)",
      schema: {
        type: "object",
        properties: {
          command: { type: "string", description: "Shell command to execute" },
        },
        required: ["command"],
      },
      handler: async (args) => {
        return adb.shell(args.command as string);
      },
    },
    {
      name: "android_notifications",
      description: "Read the device's current notifications",
      schema: {
        type: "object",
        properties: {},
      },
      handler: async () => {
        return getNotifications(adb);
      },
    },
    {
      name: "android_packages",
      description: "List installed apps on the device",
      schema: {
        type: "object",
        properties: {
          filter: { type: "string", description: "Optional filter string to search package names" },
        },
      },
      handler: async (args) => {
        const packages = await listPackages(adb, args.filter as string | undefined);
        if (packages.length === 0) return "No packages found";
        return packages.join("\n");
      },
    },
    {
      name: "android_file_push",
      description: "Push a local file to the Android device",
      schema: {
        type: "object",
        properties: {
          local: { type: "string", description: "Local file path" },
          remote: { type: "string", description: "Remote path on device (e.g. /sdcard/file.txt)" },
        },
        required: ["local", "remote"],
      },
      handler: async (args) => {
        return pushFile(adb, args.local as string, args.remote as string);
      },
    },
    {
      name: "android_file_pull",
      description: "Pull a file from the Android device to local machine",
      schema: {
        type: "object",
        properties: {
          remote: { type: "string", description: "Remote path on device" },
          local: { type: "string", description: "Local destination path" },
        },
        required: ["remote", "local"],
      },
      handler: async (args) => {
        return pullFile(adb, args.remote as string, args.local as string);
      },
    },
    {
      name: "android_device_info",
      description: "Get device model, OS version, battery level, screen resolution, and other info",
      schema: {
        type: "object",
        properties: {},
      },
      handler: async () => {
        const info = await getDeviceInfo(adb);
        return JSON.stringify(info, null, 2);
      },
    },
  ];
}

/**
 * Register all Android tools with a plugin context's registerTool function.
 */
export function registerAndroidTools(
  adb: AdbClient,
  registerTool: (name: string, description: string, schema: ToolSchema, handler: (args: Record<string, unknown>) => Promise<string>) => void,
): void {
  const tools = createAndroidTools(adb);
  for (const tool of tools) {
    registerTool(tool.name, tool.description, tool.schema, tool.handler);
  }
}
