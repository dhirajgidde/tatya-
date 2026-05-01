import { join } from "node:path";
import { mkdirSync, existsSync } from "node:fs";
import { createLogger } from "@tatya/core";

const log = createLogger("browser:downloads");

type Page = import("playwright").Page;

export interface DownloadResult {
  suggestedFilename: string;
  savedPath: string;
  url: string;
}

export async function waitForDownload(
  page: Page,
  triggerAction: () => Promise<void>,
  downloadDir = "./data/downloads",
): Promise<DownloadResult> {
  if (!existsSync(downloadDir)) {
    mkdirSync(downloadDir, { recursive: true });
  }

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    triggerAction(),
  ]);

  const suggestedFilename = download.suggestedFilename();
  const savedPath = join(downloadDir, suggestedFilename);
  await download.saveAs(savedPath);

  const result: DownloadResult = {
    suggestedFilename,
    savedPath,
    url: download.url(),
  };

  log.info({ filename: suggestedFilename, path: savedPath }, "Download completed");
  return result;
}

export async function setupDownloadDir(
  page: Page,
  downloadDir = "./data/downloads",
): Promise<void> {
  if (!existsSync(downloadDir)) {
    mkdirSync(downloadDir, { recursive: true });
  }

  const context = page.context();
  // Playwright handles downloads via the context — no additional setup needed
  // Downloads will be captured via page.waitForEvent("download")
  log.info({ downloadDir }, "Download directory configured");
}
