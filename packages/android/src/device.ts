import type { AdbClient } from "./adb.js";
import type { DeviceInfo } from "./types.js";

/** Get detailed device information. */
export async function getDeviceInfo(adb: AdbClient): Promise<DeviceInfo> {
  const props = await adb.shell("getprop");

  const getProp = (key: string): string => {
    const regex = new RegExp(`\\[${key}\\]:\\s*\\[([^\\]]*)\\]`);
    const m = props.match(regex);
    return m ? m[1] : "unknown";
  };

  // Get resolution
  const wmSize = await adb.shell("wm size").catch(() => "unknown");
  const resolution = wmSize.replace("Physical size:", "").trim();

  // Get density
  const wmDensity = await adb.shell("wm density").catch(() => "unknown");
  const density = wmDensity.replace("Physical density:", "").trim();

  // Get battery info
  const battery = await adb.shell("dumpsys battery").catch(() => "");
  const batteryLevel = battery.match(/level:\s*(\d+)/)?.[1] ?? "unknown";
  const batteryStatus = battery.match(/status:\s*(\d+)/)?.[1] ?? "unknown";

  const statusMap: Record<string, string> = {
    "1": "unknown",
    "2": "charging",
    "3": "discharging",
    "4": "not charging",
    "5": "full",
  };

  return {
    model: getProp("ro.product.model"),
    manufacturer: getProp("ro.product.manufacturer"),
    brand: getProp("ro.product.brand"),
    androidVersion: getProp("ro.build.version.release"),
    sdkVersion: getProp("ro.build.version.sdk"),
    serialNumber: getProp("ro.serialno"),
    resolution,
    density,
    batteryLevel: `${batteryLevel}%`,
    batteryStatus: statusMap[batteryStatus] ?? batteryStatus,
  };
}

/** List installed packages. */
export async function listPackages(adb: AdbClient, filter?: string): Promise<string[]> {
  const cmd = filter
    ? `pm list packages | grep -i ${filter}`
    : "pm list packages";
  const output = await adb.shell(cmd);
  return output
    .trim()
    .split("\n")
    .filter((l) => l.startsWith("package:"))
    .map((l) => l.replace("package:", "").trim());
}

/** Read device notifications via dumpsys. */
export async function getNotifications(adb: AdbClient): Promise<string> {
  const output = await adb.shell("dumpsys notification --noredact");
  // Extract the NotificationRecord sections with key info
  const lines = output.split("\n");
  const notifications: string[] = [];
  let current: string[] = [];
  let inRecord = false;

  for (const line of lines) {
    if (line.includes("NotificationRecord")) {
      if (current.length > 0) {
        notifications.push(current.join("\n"));
      }
      current = [line.trim()];
      inRecord = true;
    } else if (inRecord) {
      const trimmed = line.trim();
      // Capture key fields
      if (
        trimmed.startsWith("pkg=") ||
        trimmed.startsWith("channelId=") ||
        trimmed.startsWith("tickerText=") ||
        trimmed.includes("android.title=") ||
        trimmed.includes("android.text=") ||
        trimmed.includes("android.bigText=")
      ) {
        current.push(trimmed);
      }
      // End of record section (blank line or new section)
      if (trimmed === "" && current.length > 1) {
        notifications.push(current.join("\n"));
        current = [];
        inRecord = false;
      }
    }
  }

  if (current.length > 0) {
    notifications.push(current.join("\n"));
  }

  return notifications.length > 0
    ? notifications.join("\n---\n")
    : "No notifications found";
}

/** Push a file to the device. */
export async function pushFile(adb: AdbClient, local: string, remote: string): Promise<string> {
  return adb.push(local, remote);
}

/** Pull a file from the device. */
export async function pullFile(adb: AdbClient, remote: string, local: string): Promise<string> {
  return adb.pull(remote, local);
}
