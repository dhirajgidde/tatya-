import { describe, it, expect, vi } from "vitest";
import { shouldConfirm, requestConfirmation, getToolApprovalMode } from "../src/tool-confirm.js";
import type { ToolCall } from "@tatya/core";

describe("shouldConfirm", () => {
  it("returns false when no confirmTools configured", () => {
    expect(shouldConfirm("any_tool", {})).toBe(false);
  });

  it("returns false for tools not in confirmTools list", () => {
    expect(shouldConfirm("safe_tool", { confirmTools: ["dangerous_tool"] })).toBe(false);
  });

  it("returns true for tools in confirmTools list", () => {
    expect(shouldConfirm("delete_file", { confirmTools: ["delete_file", "send_email"] })).toBe(true);
  });
});

describe("getToolApprovalMode", () => {
  it("returns 'auto' for safe tools", () => {
    expect(getToolApprovalMode("search", { confirmTools: ["delete"] })).toBe("auto");
  });

  it("returns 'confirm' for confirm tools", () => {
    expect(getToolApprovalMode("delete", { confirmTools: ["delete"] })).toBe("confirm");
  });
});

describe("requestConfirmation", () => {
  const mockToolCall: ToolCall = {
    id: "tc-1",
    name: "delete_file",
    arguments: { path: "/tmp/test.txt" },
  };

  it("returns true when user approves with 'yes'", async () => {
    const sendConfirmation = vi.fn().mockResolvedValue(undefined);
    const waitForResponse = vi.fn().mockResolvedValue("yes");

    const result = await requestConfirmation(mockToolCall, sendConfirmation, waitForResponse);

    expect(result).toBe(true);
    expect(sendConfirmation).toHaveBeenCalledOnce();
    expect(sendConfirmation.mock.calls[0][0]).toContain("delete_file");
  });

  it("returns true when user approves with 'y'", async () => {
    const sendConfirmation = vi.fn().mockResolvedValue(undefined);
    const waitForResponse = vi.fn().mockResolvedValue("y");

    const result = await requestConfirmation(mockToolCall, sendConfirmation, waitForResponse);
    expect(result).toBe(true);
  });

  it("returns false when user denies", async () => {
    const sendConfirmation = vi.fn().mockResolvedValue(undefined);
    const waitForResponse = vi.fn().mockResolvedValue("no");

    const result = await requestConfirmation(mockToolCall, sendConfirmation, waitForResponse);
    expect(result).toBe(false);
  });

  it("returns false on timeout", async () => {
    const sendConfirmation = vi.fn().mockResolvedValue(undefined);
    const waitForResponse = vi.fn().mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve("yes"), 5000)),
    );

    const result = await requestConfirmation(
      mockToolCall,
      sendConfirmation,
      waitForResponse,
      { timeoutMs: 50 },
    );

    expect(result).toBe(false);
  });

  it("includes tool details in confirmation message", async () => {
    const sendConfirmation = vi.fn().mockResolvedValue(undefined);
    const waitForResponse = vi.fn().mockResolvedValue("no");

    await requestConfirmation(mockToolCall, sendConfirmation, waitForResponse);

    const message = sendConfirmation.mock.calls[0][0] as string;
    expect(message).toContain("delete_file");
    expect(message).toContain("/tmp/test.txt");
    expect(message).toContain("yes");
  });
});
