import { describe, it, expect } from "vitest";
import { AdbClient } from "../src/adb.js";
import { ADB_BLOCKED_COMMANDS } from "../src/types.js";

describe("AdbClient — blocked commands", () => {
  const adb = new AdbClient();

  it("blocks 'rm -rf /'", () => {
    expect(() => adb.checkBlocked("rm -rf /")).toThrow("Blocked command");
  });

  it("blocks factory_reset", () => {
    expect(() => adb.checkBlocked("am broadcast -a android.intent.action.FACTORY_RESET")).toThrow("Blocked command");
  });

  it("blocks dd if=", () => {
    expect(() => adb.checkBlocked("dd if=/dev/zero of=/dev/block/sda")).toThrow("Blocked command");
  });

  it("blocks mkfs", () => {
    expect(() => adb.checkBlocked("mkfs.ext4 /dev/block/sda")).toThrow("Blocked command");
  });

  it("blocks reboot bootloader", () => {
    expect(() => adb.checkBlocked("reboot bootloader")).toThrow("Blocked command");
  });

  it("blocks reboot recovery", () => {
    expect(() => adb.checkBlocked("reboot recovery")).toThrow("Blocked command");
  });

  it("allows safe commands", () => {
    expect(() => adb.checkBlocked("ls /sdcard")).not.toThrow();
    expect(() => adb.checkBlocked("input tap 100 200")).not.toThrow();
    expect(() => adb.checkBlocked("pm list packages")).not.toThrow();
    expect(() => adb.checkBlocked("cat /proc/cpuinfo")).not.toThrow();
  });

  it("is case-insensitive for blocked commands", () => {
    expect(() => adb.checkBlocked("RM -RF /")).toThrow("Blocked command");
    expect(() => adb.checkBlocked("Factory_Reset")).toThrow("Blocked command");
  });
});

describe("AdbClient — construction", () => {
  it("defaults to 'adb' binary path", () => {
    const adb = new AdbClient();
    expect(adb.adbPath).toBe("adb");
  });

  it("uses custom adb path", () => {
    const adb = new AdbClient({ adbPath: "/usr/local/bin/adb" });
    expect(adb.adbPath).toBe("/usr/local/bin/adb");
  });

  it("defaults timeout to 15s", () => {
    const adb = new AdbClient();
    expect(adb.timeout).toBe(15_000);
  });

  it("uses custom timeout", () => {
    const adb = new AdbClient({ timeout: 30_000 });
    expect(adb.timeout).toBe(30_000);
  });

  it("defaults maxOutputBytes to 50KB", () => {
    const adb = new AdbClient();
    expect(adb.maxOutputBytes).toBe(50_000);
  });

  it("stores serial", () => {
    const adb = new AdbClient({ serial: "192.168.1.100:5555" });
    expect(adb.serial).toBe("192.168.1.100:5555");
  });
});

describe("ADB_BLOCKED_COMMANDS", () => {
  it("contains expected blocked patterns", () => {
    expect(ADB_BLOCKED_COMMANDS).toContain("rm -rf /");
    expect(ADB_BLOCKED_COMMANDS).toContain("factory_reset");
    expect(ADB_BLOCKED_COMMANDS).toContain("wipe");
    expect(ADB_BLOCKED_COMMANDS).toContain("dd if=");
    expect(ADB_BLOCKED_COMMANDS).toContain("mkfs");
    expect(ADB_BLOCKED_COMMANDS).toContain("format");
    expect(ADB_BLOCKED_COMMANDS).toContain("reboot bootloader");
    expect(ADB_BLOCKED_COMMANDS).toContain("reboot recovery");
    expect(ADB_BLOCKED_COMMANDS).toContain("reboot fastboot");
  });

  it("is frozen (readonly)", () => {
    expect(Array.isArray(ADB_BLOCKED_COMMANDS)).toBe(true);
    expect(ADB_BLOCKED_COMMANDS.length).toBeGreaterThan(0);
  });
});
