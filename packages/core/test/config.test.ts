import { describe, it, expect } from "vitest";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

describe("loadConfig", () => {
  it("loads and parses the default config", () => {
    const configPath = resolve(__dirname, "../../../tatya.config.yaml");
    const config = loadConfig(configPath);
    expect(config.identity.name).toBe("Tatya");
    expect(config.llm.defaultProvider).toBe("gemini");
    expect(config.gateway.port).toBe(3777);
  });

  it("substitutes environment variables", () => {
    process.env.GEMINI_API_KEY = "test-key-123";
    const configPath = resolve(__dirname, "../../../tatya.config.yaml");
    const config = loadConfig(configPath);
    expect(config.llm.providers.gemini.apiKey).toBe("test-key-123");
    delete process.env.GEMINI_API_KEY;
  });
});
