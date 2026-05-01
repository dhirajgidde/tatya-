import { createLogger } from "@tatya/core";

const log = createLogger("browser");

export interface BrowseResult {
  url: string;
  title: string;
  text: string;
  screenshot?: Buffer;
}

export class BrowserService {
  private browser: import("playwright").Browser | null = null;

  async launch(): Promise<void> {
    const { chromium } = await import("playwright");
    this.browser = await chromium.launch({ headless: true });
    log.info("Browser launched");
  }

  async browse(url: string, options?: { screenshot?: boolean; waitFor?: string }): Promise<BrowseResult> {
    if (!this.browser) await this.launch();
    const page = await this.browser!.newPage();
    try {
      await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
      if (options?.waitFor) {
        await page.waitForSelector(options.waitFor, { timeout: 10000 });
      }
      const title = await page.title();
      const text = await page.evaluate("document.body.innerText") as string;
      let screenshot: Buffer | undefined;
      if (options?.screenshot) {
        screenshot = await page.screenshot({ type: "png" }) as Buffer;
      }
      return { url, title, text: text.slice(0, 10000), screenshot };
    } finally {
      await page.close();
    }
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
      log.info("Browser closed");
    }
  }
}

export function createBrowserTool(service: BrowserService) {
  return {
    name: "browse_web",
    description: "Browse a web page and extract its text content",
    handler: async (args: Record<string, unknown>): Promise<string> => {
      const url = args.url as string;
      if (!url) return "Error: url is required";
      try {
        const result = await service.browse(url, {
          screenshot: args.screenshot as boolean,
        });
        return `Title: ${result.title}\n\n${result.text}`;
      } catch (err) {
        return `Error browsing ${url}: ${(err as Error).message}`;
      }
    },
  };
}
