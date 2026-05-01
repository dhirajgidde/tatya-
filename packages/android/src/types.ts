/** Result from an ADB command execution. */
export interface AdbExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

/** Represents a connected Android device. */
export interface AndroidDevice {
  serial: string;
  state: "device" | "offline" | "unauthorized" | "no permissions" | string;
  model?: string;
  product?: string;
  transportId?: string;
}

/** Parsed UI element from uiautomator dump. */
export interface UiElement {
  index: number;
  text: string;
  resourceId: string;
  className: string;
  packageName: string;
  contentDesc: string;
  checkable: boolean;
  checked: boolean;
  clickable: boolean;
  enabled: boolean;
  focusable: boolean;
  focused: boolean;
  scrollable: boolean;
  longClickable: boolean;
  password: boolean;
  selected: boolean;
  bounds: {
    left: number;
    top: number;
    right: number;
    bottom: number;
    centerX: number;
    centerY: number;
  };
}

/** Device hardware and software information. */
export interface DeviceInfo {
  model: string;
  manufacturer: string;
  brand: string;
  androidVersion: string;
  sdkVersion: string;
  serialNumber: string;
  resolution: string;
  density: string;
  batteryLevel: string;
  batteryStatus: string;
}

/** Options for AdbClient construction. */
export interface AdbClientOptions {
  /** Path to the adb binary. Defaults to "adb" (must be on PATH). */
  adbPath?: string;
  /** Device serial to target (e.g. "192.168.1.100:5555"). */
  serial?: string;
  /** Default timeout in milliseconds for ADB commands. Defaults to 15000. */
  timeout?: number;
  /** Maximum output size in bytes before truncation. Defaults to 50000. */
  maxOutputBytes?: number;
}

/** Commands that are blocked for safety. */
export const ADB_BLOCKED_COMMANDS: readonly string[] = [
  "rm -rf /",
  "factory_reset",
  "wipe",
  "dd if=",
  "mkfs",
  "format",
  "reboot bootloader",
  "reboot recovery",
  "reboot fastboot",
];
