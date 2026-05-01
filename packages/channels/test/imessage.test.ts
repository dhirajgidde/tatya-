import { describe, it, expect } from "vitest";
import { IMessageChannel } from "../src/imessage/index.js";

describe("IMessageChannel", () => {
  it("has correct id", () => {
    const channel = new IMessageChannel();
    expect(channel.id).toBe("imessage");
  });

  it("starts disconnected", () => {
    const channel = new IMessageChannel();
    expect(channel.status()).toBe("disconnected");
  });

  // Platform-dependent test — only run on non-macOS
  it.skipIf(process.platform === "darwin")("rejects on non-macOS", async () => {
    const channel = new IMessageChannel();
    await expect(channel.start({}, () => {})).rejects.toThrow("macOS");
  });
});
