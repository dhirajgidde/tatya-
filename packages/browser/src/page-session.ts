import { createLogger } from "@tatya/core";

const log = createLogger("browser:session");

export interface PageSessionOptions {
  headless?: boolean;
  viewport?: { width: number; height: number };
  userAgent?: string;
  timeout?: number;
}

export class PageSession {
  private browser: import("playwright").Browser | null = null;
  private context: import("playwright").BrowserContext | null = null;
  private _page: import("playwright").Page | null = null;
  private options: PageSessionOptions;

  constructor(options: PageSessionOptions = {}) {
    this.options = {
      headless: true,
      viewport: { width: 1280, height: 720 },
      timeout: 30000,
      ...options,
    };
  }

  get page(): import("playwright").Page {
    if (!this._page) throw new Error("Page session not started. Call start() first.");
    return this._page;
  }

  get isActive(): boolean {
    return this._page !== null;
  }

  async start(): Promise<import("playwright").Page> {
    if (this._page) return this._page;

    const { chromium } = await import("playwright");
    this.browser = await chromium.launch({ headless: this.options.headless });
    this.context = await this.browser.newContext({
      viewport: this.options.viewport,
      userAgent: this.options.userAgent,
    });
    this._page = await this.context.newPage();
    this._page.setDefaultTimeout(this.options.timeout!);

    log.info({ viewport: this.options.viewport }, "Page session started");
    return this._page;
  }

  async navigate(url: string, options?: { waitUntil?: "load" | "domcontentloaded" | "networkidle" }): Promise<void> {
    const page = this.page;
    const waitUntil = options?.waitUntil ?? "networkidle";
    await page.goto(url, { waitUntil, timeout: this.options.timeout });
    log.info({ url, title: await page.title() }, "Navigated");
  }

  async close(): Promise<void> {
    if (this._page) {
      await this._page.close();
      this._page = null;
    }
    if (this.context) {
      await this.context.close();
      this.context = null;
    }
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }
    log.info("Page session closed");
  }
}
