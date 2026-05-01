import { createLogger } from "@tatya/core";

const log = createLogger("browser:snapshot");

type Page = import("playwright").Page;

export interface SnapshotElement {
  ref: string;
  role: string;
  name: string;
  tag: string;
  text?: string;
  href?: string;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  children?: SnapshotElement[];
}

export interface PageSnapshot {
  url: string;
  title: string;
  elements: SnapshotElement[];
  text: string;
}

export async function takeSnapshot(page: Page): Promise<PageSnapshot> {
  const url = page.url();
  const title = await page.title();

  const elements = await page.evaluate(() => {
    let refCounter = 0;

    function getAccessibleRole(el: Element): string {
      const role = el.getAttribute("role");
      if (role) return role;

      const tag = el.tagName.toLowerCase();
      const roleMap: Record<string, string> = {
        a: "link",
        button: "button",
        input: "textbox",
        select: "combobox",
        textarea: "textbox",
        img: "img",
        h1: "heading",
        h2: "heading",
        h3: "heading",
        h4: "heading",
        h5: "heading",
        h6: "heading",
        nav: "navigation",
        main: "main",
        form: "form",
        table: "table",
        li: "listitem",
        ul: "list",
        ol: "list",
      };
      return roleMap[tag] ?? tag;
    }

    function getAccessibleName(el: Element): string {
      const ariaLabel = el.getAttribute("aria-label");
      if (ariaLabel) return ariaLabel;

      const labelledBy = el.getAttribute("aria-labelledby");
      if (labelledBy) {
        const labelEl = document.getElementById(labelledBy);
        if (labelEl) return labelEl.textContent?.trim() ?? "";
      }

      if (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT") {
        const id = el.getAttribute("id");
        if (id) {
          const label = document.querySelector(`label[for="${id}"]`);
          if (label) return label.textContent?.trim() ?? "";
        }
        return el.getAttribute("placeholder") ?? el.getAttribute("name") ?? "";
      }

      if (el.tagName === "IMG") return el.getAttribute("alt") ?? "";
      if (el.tagName === "A") return el.textContent?.trim() ?? "";

      return el.textContent?.trim().slice(0, 80) ?? "";
    }

    function isInteractive(el: Element): boolean {
      const tag = el.tagName.toLowerCase();
      const interactiveTags = ["a", "button", "input", "select", "textarea"];
      if (interactiveTags.includes(tag)) return true;
      if (el.getAttribute("role") === "button") return true;
      if (el.getAttribute("tabindex") !== null) return true;
      if (el.getAttribute("onclick") !== null) return true;
      return false;
    }

    function isVisible(el: Element): boolean {
      const style = window.getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0";
    }

    function processElement(el: Element): {
      ref: string;
      role: string;
      name: string;
      tag: string;
      text?: string;
      href?: string;
      value?: string;
      checked?: boolean;
      disabled?: boolean;
    } | null {
      if (!isVisible(el)) return null;
      if (!isInteractive(el) && !el.getAttribute("role")) {
        const tag = el.tagName.toLowerCase();
        if (!["h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "td", "th", "img"].includes(tag)) {
          return null;
        }
      }

      const ref = `e${refCounter++}`;
      el.setAttribute("data-tatya-ref", ref);

      const result: {
        ref: string;
        role: string;
        name: string;
        tag: string;
        text?: string;
        href?: string;
        value?: string;
        checked?: boolean;
        disabled?: boolean;
      } = {
        ref,
        role: getAccessibleRole(el),
        name: getAccessibleName(el),
        tag: el.tagName.toLowerCase(),
      };

      const text = el.textContent?.trim().slice(0, 200);
      if (text) result.text = text;

      if (el.tagName === "A") {
        result.href = (el as HTMLAnchorElement).href;
      }

      if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
        result.value = (el as HTMLInputElement).value;
      }

      if (el.tagName === "INPUT" && ((el as HTMLInputElement).type === "checkbox" || (el as HTMLInputElement).type === "radio")) {
        result.checked = (el as HTMLInputElement).checked;
      }

      if ((el as HTMLInputElement).disabled !== undefined) {
        result.disabled = (el as HTMLInputElement).disabled || undefined;
      }

      return result;
    }

    const results: ReturnType<typeof processElement>[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);

    while (walker.nextNode()) {
      const el = walker.currentNode as Element;
      const processed = processElement(el);
      if (processed) results.push(processed);
    }

    return results.filter(Boolean);
  });

  const textParts: string[] = [];
  for (const el of elements) {
    if (!el) continue;
    const parts = [`[${el.ref}]`, el.role];
    if (el.name) parts.push(`"${el.name}"`);
    if (el.href) parts.push(`href=${el.href}`);
    if (el.value) parts.push(`value="${el.value}"`);
    if (el.checked !== undefined) parts.push(`checked=${el.checked}`);
    textParts.push(parts.join(" "));
  }

  const snapshot: PageSnapshot = {
    url,
    title,
    elements: elements.filter((e): e is NonNullable<typeof e> => e !== null) as SnapshotElement[],
    text: `Page: ${title}\nURL: ${url}\n\n${textParts.join("\n")}`,
  };

  log.info({ url, elementCount: elements.length }, "Snapshot taken");
  return snapshot;
}
