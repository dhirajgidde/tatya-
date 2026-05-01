import { createLogger } from "@tatya/core";

const log = createLogger("browser:interactions");

type Page = import("playwright").Page;

export interface ClickOptions {
  button?: "left" | "right" | "middle";
  clickCount?: number;
  delay?: number;
}

export interface TypeOptions {
  delay?: number;
  clear?: boolean;
}

export interface ScrollOptions {
  direction?: "up" | "down" | "left" | "right";
  amount?: number;
}

export interface FillFormOptions {
  fields: Record<string, string>;
  submit?: boolean;
}

export async function click(page: Page, selector: string, options?: ClickOptions): Promise<void> {
  await page.click(selector, {
    button: options?.button,
    clickCount: options?.clickCount,
    delay: options?.delay,
  });
  log.info({ selector }, "Clicked element");
}

export async function clickByRef(page: Page, ref: string): Promise<void> {
  const selector = `[data-tatya-ref="${ref}"]`;
  await page.click(selector);
  log.info({ ref }, "Clicked element by ref");
}

export async function type(page: Page, selector: string, text: string, options?: TypeOptions): Promise<void> {
  if (options?.clear) {
    await page.fill(selector, "");
  }
  await page.type(selector, text, { delay: options?.delay ?? 50 });
  log.info({ selector, length: text.length }, "Typed text");
}

export async function fill(page: Page, selector: string, value: string): Promise<void> {
  await page.fill(selector, value);
  log.info({ selector }, "Filled input");
}

export async function scroll(page: Page, options?: ScrollOptions): Promise<void> {
  const direction = options?.direction ?? "down";
  const amount = options?.amount ?? 500;

  const deltaX = direction === "left" ? -amount : direction === "right" ? amount : 0;
  const deltaY = direction === "up" ? -amount : direction === "down" ? amount : 0;

  await page.mouse.wheel(deltaX, deltaY);
  log.info({ direction, amount }, "Scrolled");
}

export async function hover(page: Page, selector: string): Promise<void> {
  await page.hover(selector);
  log.info({ selector }, "Hovered element");
}

export async function selectOption(page: Page, selector: string, value: string | string[]): Promise<void> {
  await page.selectOption(selector, value);
  log.info({ selector, value }, "Selected option");
}

export async function fillForm(page: Page, options: FillFormOptions): Promise<void> {
  for (const [selector, value] of Object.entries(options.fields)) {
    const element = page.locator(selector);
    const tagName = await element.evaluate((el) => el.tagName.toLowerCase());

    if (tagName === "select") {
      await selectOption(page, selector, value);
    } else {
      await fill(page, selector, value);
    }
  }

  if (options.submit) {
    await page.locator("form").first().evaluate((form) => {
      (form as HTMLFormElement).submit();
    });
    log.info("Form submitted");
  }

  log.info({ fieldCount: Object.keys(options.fields).length }, "Form filled");
}

export async function waitForNavigation(page: Page, timeout = 30000): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout });
}

export async function pressKey(page: Page, key: string): Promise<void> {
  await page.keyboard.press(key);
  log.info({ key }, "Key pressed");
}
