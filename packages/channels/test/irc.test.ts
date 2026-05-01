import { describe, it, expect } from "vitest";
import { IRCChannel } from "../src/irc/index.js";

describe("IRCChannel", () => {
  it("has correct id", () => {
    const channel = new IRCChannel();
    expect(channel.id).toBe("irc");
  });

  it("starts disconnected", () => {
    const channel = new IRCChannel();
    expect(channel.status()).toBe("disconnected");
  });

  it("requires server, nick, and channels", async () => {
    const channel = new IRCChannel();
    await expect(channel.start({}, () => {})).rejects.toThrow("server");
    await expect(channel.start({ server: "irc.test" }, () => {})).rejects.toThrow("nick");
    await expect(channel.start({ server: "irc.test", nick: "bot" }, () => {})).rejects.toThrow("channels");
  });
});
