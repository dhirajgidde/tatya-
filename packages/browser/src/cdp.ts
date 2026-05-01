import { createLogger } from "@tatya/core";

const log = createLogger("browser:cdp");

export interface CDPSession {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  on(event: string, handler: (params: unknown) => void): void;
  detach(): Promise<void>;
}

export interface ScreenshotOptions {
  format?: "png" | "jpeg";
  quality?: number;
  fullPage?: boolean;
  clip?: { x: number; y: number; width: number; height: number };
}

export async function connectCDP(page: import("playwright").Page): Promise<CDPSession> {
  const context = page.context();
  const cdpSession = await context.newCDPSession(page);
  log.info("CDP session connected");
  return cdpSession as unknown as CDPSession;
}

export async function captureScreenshot(
  page: import("playwright").Page,
  options: ScreenshotOptions = {},
): Promise<Buffer> {
  const { format = "png", quality, fullPage = false, clip } = options;

  const screenshotOpts: Record<string, unknown> = {
    type: format,
    fullPage,
  };

  if (quality !== undefined && format === "jpeg") {
    screenshotOpts.quality = quality;
  }

  if (clip) {
    screenshotOpts.clip = clip;
  }

  const buffer = await page.screenshot(screenshotOpts) as Buffer;
  log.info({ format, fullPage, size: buffer.length }, "Screenshot captured");
  return buffer;
}

export async function captureScreenshotCDP(
  cdpSession: CDPSession,
  options: ScreenshotOptions = {},
): Promise<Buffer> {
  const { format = "png", quality, fullPage = false, clip } = options;

  const params: Record<string, unknown> = {
    format,
    fromSurface: true,
  };

  if (quality !== undefined) {
    params.quality = quality;
  }

  if (fullPage) {
    const metrics = await cdpSession.send("Page.getLayoutMetrics") as {
      contentSize: { width: number; height: number };
    };
    params.clip = {
      x: 0,
      y: 0,
      width: metrics.contentSize.width,
      height: metrics.contentSize.height,
      scale: 1,
    };
  } else if (clip) {
    params.clip = { ...clip, scale: 1 };
  }

  const result = await cdpSession.send("Page.captureScreenshot", params) as { data: string };
  const buffer = Buffer.from(result.data, "base64");
  log.info({ format, size: buffer.length }, "CDP screenshot captured");
  return buffer;
}
