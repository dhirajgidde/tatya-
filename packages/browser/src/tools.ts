import type { ToolSchema } from "@tatya/core";
import { BrowserService } from "./wrapper.js";
import { PageSession } from "./page-session.js";
import { captureScreenshot } from "./cdp.js";
import { click, type as typeText, scroll, fillForm, hover } from "./interactions.js";
import { takeSnapshot } from "./snapshot.js";
import { getCookies } from "./cookies.js";
import { waitForDownload } from "./downloads.js";

interface RegisteredBrowserTool {
  name: string;
  description: string;
  schema: ToolSchema;
  handler: (args: Record<string, unknown>) => Promise<string>;
}

export function createBrowserTools(session: PageSession): RegisteredBrowserTool[] {
  const tools: RegisteredBrowserTool[] = [
    {
      name: "browse_url",
      description: "Navigate to a URL and return page title and text content",
      schema: {
        type: "object",
        properties: {
          url: { type: "string", description: "The URL to navigate to" },
        },
        required: ["url"],
      },
      handler: async (args) => {
        const url = args.url as string;
        if (!url) return "Error: url is required";
        try {
          if (!session.isActive) await session.start();
          await session.navigate(url);
          const page = session.page;
          const title = await page.title();
          const text = await page.evaluate("document.body.innerText") as string;
          return `Title: ${title}\n\n${text.slice(0, 10000)}`;
        } catch (err) {
          return `Error navigating to ${url}: ${(err as Error).message}`;
        }
      },
    },
    {
      name: "browser_screenshot",
      description: "Take a screenshot of the current page",
      schema: {
        type: "object",
        properties: {
          fullPage: { type: "string", description: "Whether to capture full page (true/false)" },
        },
      },
      handler: async (args) => {
        try {
          if (!session.isActive) return "Error: No active page. Use browse_url first.";
          const fullPage = args.fullPage === "true" || args.fullPage === true;
          const buffer = await captureScreenshot(session.page, { fullPage });
          return `Screenshot captured (${buffer.length} bytes, base64): ${buffer.toString("base64").slice(0, 200)}...`;
        } catch (err) {
          return `Error taking screenshot: ${(err as Error).message}`;
        }
      },
    },
    {
      name: "browser_click",
      description: "Click on an element by CSS selector or element ref (e1, e2, etc.)",
      schema: {
        type: "object",
        properties: {
          selector: { type: "string", description: "CSS selector or element ref (e.g. 'e3')" },
        },
        required: ["selector"],
      },
      handler: async (args) => {
        try {
          if (!session.isActive) return "Error: No active page. Use browse_url first.";
          const selector = args.selector as string;
          const actualSelector = /^e\d+$/.test(selector) ? `[data-tatya-ref="${selector}"]` : selector;
          await click(session.page, actualSelector);
          return `Clicked: ${selector}`;
        } catch (err) {
          return `Error clicking ${args.selector}: ${(err as Error).message}`;
        }
      },
    },
    {
      name: "browser_type",
      description: "Type text into an input element",
      schema: {
        type: "object",
        properties: {
          selector: { type: "string", description: "CSS selector or element ref" },
          text: { type: "string", description: "Text to type" },
          clear: { type: "string", description: "Clear field first (true/false)" },
        },
        required: ["selector", "text"],
      },
      handler: async (args) => {
        try {
          if (!session.isActive) return "Error: No active page. Use browse_url first.";
          const selector = args.selector as string;
          const text = args.text as string;
          const clear = args.clear === "true" || args.clear === true;
          const actualSelector = /^e\d+$/.test(selector) ? `[data-tatya-ref="${selector}"]` : selector;
          await typeText(session.page, actualSelector, text, { clear });
          return `Typed "${text}" into ${selector}`;
        } catch (err) {
          return `Error typing: ${(err as Error).message}`;
        }
      },
    },
    {
      name: "browser_scroll",
      description: "Scroll the page in a direction",
      schema: {
        type: "object",
        properties: {
          direction: { type: "string", description: "Scroll direction: up, down, left, right", enum: ["up", "down", "left", "right"] },
          amount: { type: "string", description: "Scroll amount in pixels (default 500)" },
        },
      },
      handler: async (args) => {
        try {
          if (!session.isActive) return "Error: No active page. Use browse_url first.";
          const direction = (args.direction as "up" | "down" | "left" | "right") ?? "down";
          const amount = args.amount ? parseInt(args.amount as string, 10) : 500;
          await scroll(session.page, { direction, amount });
          return `Scrolled ${direction} by ${amount}px`;
        } catch (err) {
          return `Error scrolling: ${(err as Error).message}`;
        }
      },
    },
    {
      name: "browser_fill_form",
      description: "Fill multiple form fields at once",
      schema: {
        type: "object",
        properties: {
          fields: { type: "string", description: 'JSON object of selector:value pairs, e.g. {"#name":"John","#email":"john@example.com"}' },
          submit: { type: "string", description: "Submit the form after filling (true/false)" },
        },
        required: ["fields"],
      },
      handler: async (args) => {
        try {
          if (!session.isActive) return "Error: No active page. Use browse_url first.";
          const fields = typeof args.fields === "string" ? JSON.parse(args.fields) : args.fields;
          const submit = args.submit === "true" || args.submit === true;
          await fillForm(session.page, { fields, submit });
          return `Form filled with ${Object.keys(fields).length} fields${submit ? " and submitted" : ""}`;
        } catch (err) {
          return `Error filling form: ${(err as Error).message}`;
        }
      },
    },
    {
      name: "browser_get_cookies",
      description: "Get cookies for the current page or specified URLs",
      schema: {
        type: "object",
        properties: {
          urls: { type: "string", description: "Comma-separated URLs to get cookies for (defaults to current page)" },
        },
      },
      handler: async (args) => {
        try {
          if (!session.isActive) return "Error: No active page. Use browse_url first.";
          const urls = args.urls ? (args.urls as string).split(",").map((u) => u.trim()) : undefined;
          const cookies = await getCookies(session.page, urls);
          return JSON.stringify(cookies, null, 2);
        } catch (err) {
          return `Error getting cookies: ${(err as Error).message}`;
        }
      },
    },
    {
      name: "browser_snapshot",
      description: "Get an accessibility-tree snapshot of the current page with element references for interaction",
      schema: {
        type: "object",
        properties: {},
      },
      handler: async () => {
        try {
          if (!session.isActive) return "Error: No active page. Use browse_url first.";
          const snapshot = await takeSnapshot(session.page);
          return snapshot.text;
        } catch (err) {
          return `Error taking snapshot: ${(err as Error).message}`;
        }
      },
    },
    {
      name: "browser_download",
      description: "Click an element and wait for a download to complete",
      schema: {
        type: "object",
        properties: {
          selector: { type: "string", description: "CSS selector of the download link/button" },
        },
        required: ["selector"],
      },
      handler: async (args) => {
        try {
          if (!session.isActive) return "Error: No active page. Use browse_url first.";
          const selector = args.selector as string;
          const actualSelector = /^e\d+$/.test(selector) ? `[data-tatya-ref="${selector}"]` : selector;
          const result = await waitForDownload(
            session.page,
            () => click(session.page, actualSelector),
          );
          return `Downloaded: ${result.suggestedFilename} → ${result.savedPath}`;
        } catch (err) {
          return `Error downloading: ${(err as Error).message}`;
        }
      },
    },
  ];

  return tools;
}

export function registerBrowserTools(
  session: PageSession,
  registerTool: (name: string, description: string, schema: ToolSchema, handler: (args: Record<string, unknown>) => Promise<string>) => void,
): void {
  const tools = createBrowserTools(session);
  for (const tool of tools) {
    registerTool(tool.name, tool.description, tool.schema, tool.handler);
  }
}
