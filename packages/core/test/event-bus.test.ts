import { describe, it, expect, vi } from "vitest";
import { EventBus } from "../src/event-bus.js";

describe("EventBus", () => {
  it("emits events to registered handlers", () => {
    const bus = new EventBus();
    const handler = vi.fn();
    bus.on("message:received", handler);

    bus.emit("message:received", { channelId: "test", from: "user1", text: "hello" });

    expect(handler).toHaveBeenCalledOnce();
    expect(handler).toHaveBeenCalledWith({ channelId: "test", from: "user1", text: "hello" });
  });

  it("supports multiple listeners for the same event", () => {
    const bus = new EventBus();
    const handler1 = vi.fn();
    const handler2 = vi.fn();
    bus.on("llm:start", handler1);
    bus.on("llm:start", handler2);

    bus.emit("llm:start", { model: "test-model", messageCount: 5 });

    expect(handler1).toHaveBeenCalledOnce();
    expect(handler2).toHaveBeenCalledOnce();
  });

  it("removes handlers with off()", () => {
    const bus = new EventBus();
    const handler = vi.fn();
    bus.on("llm:complete", handler);
    bus.off("llm:complete", handler);

    bus.emit("llm:complete", { model: "test", inputTokens: 10, outputTokens: 5 });

    expect(handler).not.toHaveBeenCalled();
  });

  it("does not call handlers for other events", () => {
    const bus = new EventBus();
    const handler = vi.fn();
    bus.on("message:received", handler);

    bus.emit("message:sent", { channelId: "test", to: "user1", text: "hi" });

    expect(handler).not.toHaveBeenCalled();
  });

  it("handles emit with no listeners gracefully", () => {
    const bus = new EventBus();
    expect(() => {
      bus.emit("llm:error", { model: "test", error: "fail" });
    }).not.toThrow();
  });

  it("handles listener errors without breaking other listeners", () => {
    const bus = new EventBus();
    const badHandler = vi.fn(() => { throw new Error("oops"); });
    const goodHandler = vi.fn();
    bus.on("tool:call", badHandler);
    bus.on("tool:call", goodHandler);

    bus.emit("tool:call", { name: "test_tool", arguments: {} });

    expect(badHandler).toHaveBeenCalledOnce();
    expect(goodHandler).toHaveBeenCalledOnce();
  });

  it("supports typed events", () => {
    const bus = new EventBus();
    const handler = vi.fn();
    bus.on("session:created", handler);

    bus.emit("session:created", { sessionKey: "test:user1", channelId: "test", from: "user1" });

    expect(handler).toHaveBeenCalledWith({
      sessionKey: "test:user1",
      channelId: "test",
      from: "user1",
    });
  });

  it("removeAllListeners clears everything", () => {
    const bus = new EventBus();
    const h1 = vi.fn();
    const h2 = vi.fn();
    bus.on("message:received", h1);
    bus.on("llm:start", h2);
    bus.removeAllListeners();

    bus.emit("message:received", { channelId: "test", from: "user1", text: "hello" });
    bus.emit("llm:start", { model: "test", messageCount: 1 });

    expect(h1).not.toHaveBeenCalled();
    expect(h2).not.toHaveBeenCalled();
  });
});
