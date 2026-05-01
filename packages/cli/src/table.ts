import { muted } from "./theme.js";

export type Alignment = "left" | "right" | "center";

export interface TableColumn {
  header: string;
  align?: Alignment;
  width?: number;
}

// Strip ANSI escape codes for width calculation
function stripAnsi(str: string): string {
  // eslint-disable-next-line no-control-regex
  return str.replace(/\x1b\[[0-9;]*m/g, "");
}

function visibleLength(str: string): number {
  return stripAnsi(str).length;
}

function padCell(text: string, width: number, align: Alignment): string {
  const visible = visibleLength(text);
  const diff = width - visible;
  if (diff <= 0) return text;

  if (align === "right") {
    return " ".repeat(diff) + text;
  }
  if (align === "center") {
    const left = Math.floor(diff / 2);
    const right = diff - left;
    return " ".repeat(left) + text + " ".repeat(right);
  }
  // left (default)
  return text + " ".repeat(diff);
}

export function renderTable(columns: TableColumn[], rows: string[][]): string {
  // Calculate column widths
  const widths = columns.map((col, i) => {
    const headerLen = visibleLength(col.header);
    let maxLen = headerLen;
    for (const row of rows) {
      const cellLen = visibleLength(row[i] ?? "");
      if (cellLen > maxLen) maxLen = cellLen;
    }
    return col.width ?? maxLen;
  });

  const lines: string[] = [];

  // Top border
  const topBorder = muted("\u250C" + widths.map((w) => "\u2500".repeat(w + 2)).join("\u252C") + "\u2510");
  lines.push(topBorder);

  // Header
  const headerCells = columns.map((col, i) =>
    " " + padCell(col.header, widths[i], col.align ?? "left") + " ",
  );
  lines.push(muted("\u2502") + headerCells.join(muted("\u2502")) + muted("\u2502"));

  // Header separator
  const separator = muted("\u251C" + widths.map((w) => "\u2500".repeat(w + 2)).join("\u253C") + "\u2524");
  lines.push(separator);

  // Rows
  for (const row of rows) {
    const cells = columns.map((col, i) =>
      " " + padCell(row[i] ?? "", widths[i], col.align ?? "left") + " ",
    );
    lines.push(muted("\u2502") + cells.join(muted("\u2502")) + muted("\u2502"));
  }

  // Bottom border
  const bottomBorder = muted("\u2514" + widths.map((w) => "\u2500".repeat(w + 2)).join("\u2534") + "\u2518");
  lines.push(bottomBorder);

  return lines.join("\n");
}
