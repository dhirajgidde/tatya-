import { describe, it, expect } from "vitest";
import { NostrChannel } from "../src/nostr/index.js";

describe("NostrChannel", () => {
  it("has correct id", () => {
    const channel = new NostrChannel();
    expect(channel.id).toBe("nostr");
  });

  it("starts disconnected", () => {
    const channel = new NostrChannel();
    expect(channel.status()).toBe("disconnected");
  });

  it("requires privateKey and relays", async () => {
    const channel = new NostrChannel();
    await expect(channel.start({}, () => {})).rejects.toThrow("privateKey");
  });
});
