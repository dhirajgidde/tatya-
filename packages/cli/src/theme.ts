import chalk from "chalk";

// Teal/cyan palette — differentiated from OpenClaw's orange
const COLORS = {
  accent: "#00D4AA",
  success: "#2FBF71",
  warn: "#FFB020",
  error: "#E23D2D",
  muted: "#6B7280",
} as const;

export const accent = (text: string) => chalk.hex(COLORS.accent)(text);
export const success = (text: string) => chalk.hex(COLORS.success)(text);
export const warn = (text: string) => chalk.hex(COLORS.warn)(text);
export const error = (text: string) => chalk.hex(COLORS.error)(text);
export const muted = (text: string) => chalk.hex(COLORS.muted)(text);
export const heading = (text: string) => chalk.bold.hex(COLORS.accent)(text);
export const command = (text: string) => chalk.bold.white(text);

export const symbols = {
  tool: "\u{1F527}",    // wrench
  check: "\u2713",      // checkmark
  cross: "\u2717",      // cross
  prompt: "\u276F",     // right-pointing arrow
  bullet: "\u2022",     // bullet
} as const;
