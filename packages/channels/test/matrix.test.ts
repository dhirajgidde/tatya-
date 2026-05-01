import { describe, it, expect } from "vitest";
import { MatrixChannel } from "../src/matrix/index.js";

describe("MatrixChannel", () => {
  it("has correct id", () => {
    const channel = new MatrixChannel();
    expect(channel.id).toBe("matrix");
  });

  it("starts disconnected", () => {
    const channel = new MatrixChannel();
    expect(channel.status()).toBe("disconnected");
  });

  it("requires homeserverUrl, accessToken, userId", async () => {
    const channel = new MatrixChannel();
    await expect(channel.start({}, () => {})).rejects.toThrow("homeserverUrl");
  });
});
