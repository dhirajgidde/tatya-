import { describe, it, expect } from "vitest";
import { GoogleChatChannel } from "../src/googlechat/index.js";

describe("GoogleChatChannel", () => {
  it("has correct id", () => {
    const channel = new GoogleChatChannel();
    expect(channel.id).toBe("googlechat");
  });

  it("starts disconnected", () => {
    const channel = new GoogleChatChannel();
    expect(channel.status()).toBe("disconnected");
  });

  it("requires serviceAccountKey and spaceId", async () => {
    const channel = new GoogleChatChannel();
    await expect(channel.start({}, () => {})).rejects.toThrow("serviceAccountKey");
  });
});
