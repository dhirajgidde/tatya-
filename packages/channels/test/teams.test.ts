import { describe, it, expect } from "vitest";
import { TeamsChannel } from "../src/teams/index.js";

describe("TeamsChannel", () => {
  it("has correct id", () => {
    const channel = new TeamsChannel();
    expect(channel.id).toBe("teams");
  });

  it("starts disconnected", () => {
    const channel = new TeamsChannel();
    expect(channel.status()).toBe("disconnected");
  });

  it("requires appId and appPassword", async () => {
    const channel = new TeamsChannel();
    await expect(channel.start({}, () => {})).rejects.toThrow("appId");
  });
});
