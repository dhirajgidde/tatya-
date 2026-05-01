import pino, { type Logger } from "pino";

const rootLevel = process.env.TATYA_LOG_LEVEL ?? "info";

const root: Logger = pino({
  name: "tatya",
  level: rootLevel,
  transport:
    rootLevel !== "silent" && process.env.NODE_ENV !== "production"
      ? { target: "pino/file", options: { destination: 1 } }
      : undefined,
});

export function createLogger(name: string, level?: string): Logger {
  const child = root.child({ name });
  if (level) child.level = process.env.TATYA_LOG_LEVEL ?? level;
  return child;
}

export const logger = root;
