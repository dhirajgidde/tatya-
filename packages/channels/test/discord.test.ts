import { describe, it, expect } from "vitest";
import { DiscordChannel } from "../src/discord/index.js";

describe("DiscordChannel", () => {
  it("has correct id", () => {
    const channel = new DiscordChannel();
    expect(channel.id).toBe("discord");
  });

  it("starts disconnected", () => {
    const channel = new DiscordChannel();
    expect(channel.status()).toBe("disconnected");
  });

  it("requires botToken to start", async () => {
    const channel = new DiscordChannel();
    await expect(channel.start({}, () => {})).rejects.toThrow("botToken");
  });
});
