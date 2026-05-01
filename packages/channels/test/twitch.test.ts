import { describe, it, expect } from "vitest";
import { TwitchChannel } from "../src/twitch/index.js";

describe("TwitchChannel", () => {
  it("has correct id", () => {
    const channel = new TwitchChannel();
    expect(channel.id).toBe("twitch");
  });

  it("starts disconnected", () => {
    const channel = new TwitchChannel();
    expect(channel.status()).toBe("disconnected");
  });

  it("requires username, oauthToken, channels", async () => {
    const channel = new TwitchChannel();
    await expect(channel.start({}, () => {})).rejects.toThrow("username");
  });
});
