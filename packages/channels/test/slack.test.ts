import { describe, it, expect } from "vitest";
import { SlackChannel } from "../src/slack/index.js";

describe("SlackChannel", () => {
  it("has correct id", () => {
    const channel = new SlackChannel();
    expect(channel.id).toBe("slack");
  });

  it("starts disconnected", () => {
    const channel = new SlackChannel();
    expect(channel.status()).toBe("disconnected");
  });

  it("requires botToken, appToken, signingSecret", async () => {
    const channel = new SlackChannel();
    await expect(channel.start({}, () => {})).rejects.toThrow("botToken");
    await expect(channel.start({ botToken: "x" }, () => {})).rejects.toThrow("appToken");
    await expect(channel.start({ botToken: "x", appToken: "y" }, () => {})).rejects.toThrow("signingSecret");
  });
});
