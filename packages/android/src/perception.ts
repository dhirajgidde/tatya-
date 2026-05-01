import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AdbClient } from "./adb.js";
import type { UiElement } from "./types.js";

/**
 * Capture a screenshot from the device, pull it locally, and return the local path.
 */
export async function takeScreenshot(adb: AdbClient): Promise<string> {
  const remotePath = "/sdcard/tatya_screenshot.png";
  const localPath = join(tmpdir(), `tatya_screenshot_${Date.now()}.png`);

  await adb.shell(`screencap -p ${remotePath}`);
  await adb.pull(remotePath, localPath);
  await adb.shell(`rm ${remotePath}`);

  return localPath;
}

/**
 * Dump the UI hierarchy via uiautomator and return parsed elements.
 */
export async function getUiTree(adb: AdbClient): Promise<UiElement[]> {
  const remotePath = "/sdcard/tatya_uidump.xml";

  await adb.shell(`uiautomator dump ${remotePath}`);
  const xml = await adb.shell(`cat ${remotePath}`);
  await adb.shell(`rm ${remotePath}`);

  return parseUiAutomatorXml(xml);
}

/**
 * Parse uiautomator XML dump into structured UiElement array.
 */
export function parseUiAutomatorXml(xml: string): UiElement[] {
  const elements: UiElement[] = [];
  // Match each <node ...> or <node ... /> tag
  const nodeRegex = /<node\s([^>]+)\/?>/g;
  let match: RegExpExecArray | null;

  while ((match = nodeRegex.exec(xml)) !== null) {
    const attrs = match[1];
    const el = parseNodeAttributes(attrs);
    if (el) elements.push(el);
  }

  return elements;
}

function getAttr(attrs: string, name: string): string {
  const regex = new RegExp(`${name}="([^"]*)"`, "i");
  const m = attrs.match(regex);
  return m ? m[1] : "";
}

function parseBounds(boundsStr: string): UiElement["bounds"] | null {
  // Format: [left,top][right,bottom]
  const m = boundsStr.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  if (!m) return null;

  const left = parseInt(m[1], 10);
  const top = parseInt(m[2], 10);
  const right = parseInt(m[3], 10);
  const bottom = parseInt(m[4], 10);

  return {
    left,
    top,
    right,
    bottom,
    centerX: Math.round((left + right) / 2),
    centerY: Math.round((top + bottom) / 2),
  };
}

function parseNodeAttributes(attrs: string): UiElement | null {
  const bounds = parseBounds(getAttr(attrs, "bounds"));
  if (!bounds) return null;

  return {
    index: parseInt(getAttr(attrs, "index") || "0", 10),
    text: getAttr(attrs, "text"),
    resourceId: getAttr(attrs, "resource-id"),
    className: getAttr(attrs, "class"),
    packageName: getAttr(attrs, "package"),
    contentDesc: getAttr(attrs, "content-desc"),
    checkable: getAttr(attrs, "checkable") === "true",
    checked: getAttr(attrs, "checked") === "true",
    clickable: getAttr(attrs, "clickable") === "true",
    enabled: getAttr(attrs, "enabled") === "true",
    focusable: getAttr(attrs, "focusable") === "true",
    focused: getAttr(attrs, "focused") === "true",
    scrollable: getAttr(attrs, "scrollable") === "true",
    longClickable: getAttr(attrs, "long-clickable") === "true",
    password: getAttr(attrs, "password") === "true",
    selected: getAttr(attrs, "selected") === "true",
    bounds,
  };
}

/**
 * Format parsed UI elements into a human-readable text representation.
 */
export function formatUiTree(elements: UiElement[]): string {
  const lines: string[] = [];

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    const parts: string[] = [];

    // Element identifier
    parts.push(`[${i}]`);

    // Class name (short form)
    const shortClass = el.className.split(".").pop() ?? el.className;
    parts.push(shortClass);

    // Text content
    if (el.text) parts.push(`"${el.text}"`);

    // Content description
    if (el.contentDesc) parts.push(`desc="${el.contentDesc}"`);

    // Resource ID (short form)
    if (el.resourceId) {
      const shortId = el.resourceId.split("/").pop() ?? el.resourceId;
      parts.push(`id=${shortId}`);
    }

    // Interaction flags
    const flags: string[] = [];
    if (el.clickable) flags.push("clickable");
    if (el.longClickable) flags.push("long-clickable");
    if (el.scrollable) flags.push("scrollable");
    if (el.checkable) flags.push(el.checked ? "checked" : "unchecked");
    if (el.focused) flags.push("focused");
    if (flags.length > 0) parts.push(`[${flags.join(",")}]`);

    // Center coordinates for tapping
    parts.push(`(${el.bounds.centerX},${el.bounds.centerY})`);

    lines.push(parts.join(" "));
  }

  return lines.join("\n");
}

/**
 * Get the current foreground activity.
 */
export async function getCurrentActivity(adb: AdbClient): Promise<string> {
  const output = await adb.shell("dumpsys activity activities | grep -E 'mResumedActivity|mCurrentFocus'");
  return output.trim();
}
