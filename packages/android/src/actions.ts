import type { AdbClient } from "./adb.js";

/** Common Android key codes. */
export const KeyCodes = {
  HOME: 3,
  BACK: 4,
  CALL: 5,
  END_CALL: 6,
  VOLUME_UP: 24,
  VOLUME_DOWN: 25,
  POWER: 26,
  CAMERA: 27,
  DEL: 67,
  ENTER: 66,
  TAB: 61,
  SPACE: 62,
  MENU: 82,
  SEARCH: 84,
  MEDIA_PLAY_PAUSE: 85,
  MEDIA_NEXT: 87,
  MEDIA_PREVIOUS: 88,
  MOVE_HOME: 122,
  MOVE_END: 123,
  APP_SWITCH: 187,
  BRIGHTNESS_DOWN: 220,
  BRIGHTNESS_UP: 221,
} as const;

/** Tap at coordinates. */
export async function tap(adb: AdbClient, x: number, y: number): Promise<string> {
  await adb.shell(`input tap ${Math.round(x)} ${Math.round(y)}`);
  return `Tapped at (${x}, ${y})`;
}

/** Long press at coordinates. Duration in milliseconds (default 1000). */
export async function longPress(adb: AdbClient, x: number, y: number, durationMs: number = 1000): Promise<string> {
  const rx = Math.round(x);
  const ry = Math.round(y);
  await adb.shell(`input swipe ${rx} ${ry} ${rx} ${ry} ${durationMs}`);
  return `Long pressed at (${x}, ${y}) for ${durationMs}ms`;
}

/** Swipe from (x1,y1) to (x2,y2). Duration in milliseconds (default 300). */
export async function swipe(
  adb: AdbClient,
  x1: number, y1: number,
  x2: number, y2: number,
  durationMs: number = 300,
): Promise<string> {
  await adb.shell(`input swipe ${Math.round(x1)} ${Math.round(y1)} ${Math.round(x2)} ${Math.round(y2)} ${durationMs}`);
  return `Swiped from (${x1},${y1}) to (${x2},${y2})`;
}

/**
 * Type text on the device.
 * Special characters are escaped for adb shell input text.
 */
export async function typeText(adb: AdbClient, text: string): Promise<string> {
  const escaped = escapeForAdbInput(text);
  await adb.shell(`input text ${escaped}`);
  return `Typed: "${text}"`;
}

/** Send a key event by keycode number. */
export async function keyEvent(adb: AdbClient, keycode: number): Promise<string> {
  await adb.shell(`input keyevent ${keycode}`);
  return `Key event sent: ${keycode}`;
}

/** Launch an app by package name. */
export async function openApp(adb: AdbClient, packageName: string): Promise<string> {
  const output = await adb.shell(
    `monkey -p ${packageName} -c android.intent.category.LAUNCHER 1`,
  );
  if (output.includes("No activities found")) {
    throw new Error(`App not found: ${packageName}`);
  }
  return `Opened: ${packageName}`;
}

/** Send an Android intent. */
export async function sendIntent(adb: AdbClient, action: string, extras?: string): Promise<string> {
  const cmd = extras
    ? `am start -a ${action} ${extras}`
    : `am start -a ${action}`;
  const output = await adb.shell(cmd);
  return output.trim();
}

/**
 * Escape text for `adb shell input text`.
 * ADB input text treats spaces as argument separators and special shell characters
 * need escaping. We escape spaces, parentheses, quotes, and other shell metacharacters.
 */
export function escapeForAdbInput(text: string): string {
  // Replace each character that could cause issues
  let escaped = "";
  for (const ch of text) {
    if (
      ch === " " || ch === "'" || ch === '"' || ch === "\\" ||
      ch === "(" || ch === ")" || ch === "&" || ch === "|" ||
      ch === ";" || ch === "<" || ch === ">" || ch === "`" ||
      ch === "{" || ch === "}" || ch === "$" || ch === "!" ||
      ch === "~" || ch === "#" || ch === "*" || ch === "?"
    ) {
      escaped += `\\${ch}`;
    } else {
      escaped += ch;
    }
  }
  return escaped;
}
