import { createLogger } from "@tatya/core";

const log = createLogger("browser:cookies");

type Page = import("playwright").Page;
type BrowserContext = import("playwright").BrowserContext;

export interface CookieData {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "Strict" | "Lax" | "None";
}

export async function getCookies(page: Page, urls?: string[]): Promise<CookieData[]> {
  const context = page.context();
  const cookies = await context.cookies(urls);
  log.info({ count: cookies.length }, "Cookies retrieved");
  return cookies.map((c) => ({
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path,
    expires: c.expires,
    httpOnly: c.httpOnly,
    secure: c.secure,
    sameSite: c.sameSite as CookieData["sameSite"],
  }));
}

export async function setCookies(context: BrowserContext, cookies: CookieData[]): Promise<void> {
  await context.addCookies(
    cookies.map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain ?? "",
      path: c.path ?? "/",
      expires: c.expires,
      httpOnly: c.httpOnly,
      secure: c.secure,
      sameSite: c.sameSite,
    })),
  );
  log.info({ count: cookies.length }, "Cookies set");
}

export async function clearCookies(context: BrowserContext): Promise<void> {
  await context.clearCookies();
  log.info("Cookies cleared");
}
