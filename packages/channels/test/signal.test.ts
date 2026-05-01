import { describe, it, expect } from "vitest";
import { SignalChannel } from "../src/signal/index.js";

describe("SignalChannel", () => {
  it("has correct id", () => {
    const channel = new SignalChannel();
    expect(channel.id).toBe("signal");
  });

  it("starts disconnected", () => {
    const channel = new SignalChannel();
    expect(channel.status()).toBe("disconnected");
  });

  it("requires signalCliUrl and number", async () => {
    const channel = new SignalChannel();
    await expect(channel.start({}, () => {})).rejects.toThrow("signalCliUrl");
  });
});
