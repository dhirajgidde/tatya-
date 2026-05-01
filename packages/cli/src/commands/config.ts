import { loadConfig, createLogger } from "@tatya/core";

export function configCommand(opts: { config?: string }): void {
  const config = loadConfig(opts.config);
  // Redact API keys
  const safe = JSON.parse(JSON.stringify(config));
  for (const [, provider] of Object.entries(safe.llm.providers)) {
    const p = provider as Record<string, unknown>;
    if (typeof p.apiKey === "string") {
      p.apiKey = p.apiKey.slice(0, 8) + "...";
    }
  }
  for (const [, ch] of Object.entries(safe.channels)) {
    const c = ch as Record<string, unknown>;
    if (typeof c.botToken === "string") {
      c.botToken = c.botToken.slice(0, 8) + "...";
    }
  }
  console.log(JSON.stringify(safe, null, 2));
}
