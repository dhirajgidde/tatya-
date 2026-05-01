import { readFileSync, writeFileSync, existsSync, copyFileSync } from "node:fs";
import { resolve } from "node:path";
import { input, select, confirm, password, checkbox } from "@inquirer/prompts";
import { accent, muted, success, warn, error as errorColor, heading, symbols } from "../theme.js";

const ENV_PATH = resolve(process.cwd(), ".env");
const ENV_EXAMPLE_PATH = resolve(process.cwd(), ".env.example");
const CONFIG_PATH = resolve(process.cwd(), "tatya.config.yaml");
const CONFIG_EXAMPLE_PATH = resolve(process.cwd(), "tatya.config.yaml.example");

interface ProviderChoice {
  id: string;
  name: string;
  blurb: string;
  envKey: string;
  defaultModel: string;
  models: string[];
  needsKey: boolean;
  signupUrl?: string;
  validate?: (key: string) => string | null;
}

const PROVIDERS: ProviderChoice[] = [
  {
    id: "groq",
    name: "Groq",
    blurb: "free tier, very fast inference",
    envKey: "GROQ_API_KEY",
    defaultModel: "llama-3.3-70b-versatile",
    models: [
      "llama-3.3-70b-versatile",
      "llama-3.1-8b-instant",
      "mixtral-8x7b-32768",
      "gemma2-9b-it",
    ],
    needsKey: true,
    signupUrl: "https://console.groq.com/keys",
    validate: (k) => (k.startsWith("gsk_") ? null : "Groq keys start with 'gsk_'"),
  },
  {
    id: "gemini",
    name: "Google Gemini",
    blurb: "free tier, multimodal",
    envKey: "GEMINI_API_KEY",
    defaultModel: "gemini-2.5-flash",
    models: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
    needsKey: true,
    signupUrl: "https://aistudio.google.com/apikey",
    validate: (k) => (k.length >= 30 ? null : "API key looks too short"),
  },
  {
    id: "ollama",
    name: "Ollama",
    blurb: "local models, no API key, runs offline",
    envKey: "",
    defaultModel: "llama3.2",
    models: ["llama3.2", "llama3.1", "mistral", "phi3", "gemma2"],
    needsKey: false,
    signupUrl: "https://ollama.com/download",
  },
  {
    id: "openai",
    name: "OpenAI",
    blurb: "GPT-4.1, o-series",
    envKey: "OPENAI_API_KEY",
    defaultModel: "gpt-4.1-mini",
    models: ["gpt-4.1", "gpt-4.1-mini", "gpt-4.1-nano", "o3", "o4-mini"],
    needsKey: true,
    signupUrl: "https://platform.openai.com/api-keys",
    validate: (k) => (k.startsWith("sk-") ? null : "OpenAI keys start with 'sk-'"),
  },
  {
    id: "sarvam",
    name: "Sarvam AI",
    blurb: "Indian languages",
    envKey: "SARVAM_API_KEY",
    defaultModel: "sarvam-m",
    models: ["sarvam-m"],
    needsKey: true,
    signupUrl: "https://dashboard.sarvam.ai",
  },
];

interface ChannelChoice {
  id: string;
  name: string;
  envVars: Array<{ key: string; label: string; secret: boolean }>;
  note?: string;
}

const CHANNELS: ChannelChoice[] = [
  {
    id: "telegram", name: "Telegram",
    envVars: [{ key: "TELEGRAM_BOT_TOKEN", label: "Telegram Bot Token (from @BotFather)", secret: true }],
  },
  {
    id: "whatsapp", name: "WhatsApp",
    envVars: [],
    note: "QR code pairing — no API key needed",
  },
  {
    id: "discord", name: "Discord",
    envVars: [{ key: "DISCORD_BOT_TOKEN", label: "Discord Bot Token", secret: true }],
  },
  {
    id: "slack", name: "Slack",
    envVars: [
      { key: "SLACK_BOT_TOKEN", label: "Slack Bot Token (xoxb-...)", secret: true },
      { key: "SLACK_APP_TOKEN", label: "Slack App Token (xapp-...)", secret: true },
      { key: "SLACK_SIGNING_SECRET", label: "Slack Signing Secret", secret: true },
    ],
  },
  {
    id: "matrix", name: "Matrix",
    envVars: [
      { key: "MATRIX_ACCESS_TOKEN", label: "Matrix Access Token", secret: true },
      { key: "MATRIX_USER_ID", label: "Matrix User ID (e.g. @bot:matrix.org)", secret: false },
    ],
  },
  {
    id: "irc", name: "IRC",
    envVars: [],
    note: "Configure server, nick, channels in tatya.config.yaml",
  },
  {
    id: "twitch", name: "Twitch",
    envVars: [
      { key: "TWITCH_USERNAME", label: "Twitch Bot Username", secret: false },
      { key: "TWITCH_OAUTH_TOKEN", label: "Twitch OAuth Token", secret: true },
      { key: "TWITCH_CHANNEL", label: "Twitch Channel Name", secret: false },
    ],
  },
  {
    id: "signal", name: "Signal",
    envVars: [{ key: "SIGNAL_NUMBER", label: "Signal Phone Number", secret: false }],
  },
  {
    id: "teams", name: "Microsoft Teams",
    envVars: [
      { key: "TEAMS_APP_ID", label: "Teams App ID", secret: false },
      { key: "TEAMS_APP_PASSWORD", label: "Teams App Password", secret: true },
    ],
  },
  {
    id: "googlechat", name: "Google Chat",
    envVars: [
      { key: "GOOGLE_CHAT_SA_KEY", label: "Google Chat Service Account Key", secret: true },
      { key: "GOOGLE_CHAT_SPACE_ID", label: "Google Chat Space ID", secret: false },
    ],
  },
  {
    id: "nostr", name: "Nostr",
    envVars: [{ key: "NOSTR_PRIVATE_KEY", label: "Nostr Private Key (nsec or hex)", secret: true }],
  },
  {
    id: "imessage", name: "iMessage",
    envVars: [],
    note: "macOS only — requires Messages.app access",
  },
  {
    id: "webchat", name: "WebChat",
    envVars: [],
    note: "Built-in, served by gateway dashboard",
  },
];

function loadEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  if (!existsSync(ENV_PATH)) return env;
  for (const line of readFileSync(ENV_PATH, "utf-8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return env;
}

function saveEnv(env: Record<string, string>): void {
  const lines = ["# Tatya Environment Variables", "# Generated by: tatya setup", ""];
  for (const [key, value] of Object.entries(env)) {
    if (value) lines.push(`${key}=${value}`);
  }
  lines.push("");
  writeFileSync(ENV_PATH, lines.join("\n"));
}

function ensureConfigExists(): boolean {
  if (existsSync(CONFIG_PATH)) return true;
  if (existsSync(CONFIG_EXAMPLE_PATH)) {
    copyFileSync(CONFIG_EXAMPLE_PATH, CONFIG_PATH);
    return true;
  }
  return false;
}

function ensureEnvExists(): void {
  if (existsSync(ENV_PATH)) return;
  if (existsSync(ENV_EXAMPLE_PATH)) {
    copyFileSync(ENV_EXAMPLE_PATH, ENV_PATH);
  }
}

function updateConfigDefaults(provider: string, model: string): void {
  if (!existsSync(CONFIG_PATH)) return;
  let config = readFileSync(CONFIG_PATH, "utf-8");
  config = config.replace(/defaultProvider:\s*\S+/, `defaultProvider: ${provider}`);
  config = config.replace(/defaultModel:\s*\S+/, `defaultModel: ${model}`);
  writeFileSync(CONFIG_PATH, config);
}

function updateChannelEnabled(channel: string, enabled: boolean): void {
  if (!existsSync(CONFIG_PATH)) return;
  let config = readFileSync(CONFIG_PATH, "utf-8");
  const regex = new RegExp(`(${channel}:[\\s\\S]*?enabled:\\s*)\\w+`);
  if (regex.test(config)) {
    config = config.replace(regex, `$1${enabled}`);
    writeFileSync(CONFIG_PATH, config);
  }
}

function updateMemoryEnabled(enabled: boolean): void {
  if (!existsSync(CONFIG_PATH)) return;
  let config = readFileSync(CONFIG_PATH, "utf-8");
  config = config.replace(/(memory:[\s\S]*?enabled:\s*)\w+/, `$1${enabled}`);
  writeFileSync(CONFIG_PATH, config);
}

function updateSecurity(autoTrust: boolean): void {
  if (!existsSync(CONFIG_PATH)) return;
  let config = readFileSync(CONFIG_PATH, "utf-8");
  config = config.replace(/(autoTrust:\s*)\w+/, `$1${autoTrust}`);
  writeFileSync(CONFIG_PATH, config);
}

function hasValue(env: Record<string, string>, key: string): boolean {
  const v = env[key];
  return !!v && !v.includes("...") && v.length > 4;
}

async function promptApiKey(
  env: Record<string, string>,
  provider: ProviderChoice,
): Promise<boolean> {
  if (hasValue(env, provider.envKey)) {
    const masked = env[provider.envKey].slice(0, 4) + "…" + env[provider.envKey].slice(-2);
    const keep = await confirm({
      message: `${provider.envKey} already set (${masked}). Keep it?`,
      default: true,
    });
    if (keep) return true;
  }

  if (provider.signupUrl) {
    console.log(muted(`  Get a key: ${accent(provider.signupUrl)}`));
  }

  while (true) {
    const value = await password({
      message: `Enter your ${provider.envKey}:`,
      mask: "*",
    });
    const trimmed = value.trim();
    if (!trimmed) {
      const skip = await confirm({ message: "Skip this key for now?", default: false });
      if (skip) return false;
      continue;
    }
    const validationError = provider.validate?.(trimmed);
    if (validationError) {
      console.log(warn(`  ${symbols.cross} ${validationError}`));
      const tryAgain = await confirm({ message: "Try again?", default: true });
      if (!tryAgain) return false;
      continue;
    }
    env[provider.envKey] = trimmed;
    return true;
  }
}

async function promptChannelEnvVar(
  env: Record<string, string>,
  key: string,
  label: string,
  secret: boolean,
): Promise<void> {
  if (hasValue(env, key)) {
    const keep = await confirm({ message: `${key} already set. Keep it?`, default: true });
    if (keep) return;
  }
  const value = secret
    ? await password({ message: label, mask: "*" })
    : await input({ message: label });
  if (value.trim()) env[key] = value.trim();
}

function detectExistingProviders(env: Record<string, string>): string[] {
  return PROVIDERS.filter((p) => p.needsKey && hasValue(env, p.envKey)).map((p) => p.id);
}

export async function setupCommand(): Promise<void> {
  console.log("");
  console.log(heading("  Tatya Setup"));
  console.log(muted("  Configure LLM provider, channels, and memory."));
  console.log("");

  // Make sure base files exist before we touch them
  if (!ensureConfigExists()) {
    console.log(errorColor(`  ${symbols.cross} tatya.config.yaml.example not found.`));
    console.log(muted("  Run setup from the Tatya project root."));
    process.exit(1);
  }
  ensureEnvExists();

  const env = loadEnv();
  const detected = detectExistingProviders(env);
  if (detected.length > 0) {
    console.log(muted(`  Detected keys for: ${detected.join(", ")}`));
    console.log("");
  }

  // 1. Primary LLM provider
  const providerId = await select({
    message: "Primary LLM provider",
    choices: PROVIDERS.map((p) => ({
      value: p.id,
      name: `${p.name} ${muted("— " + p.blurb)}`,
    })),
    default: detected[0] ?? "groq",
  });
  const provider = PROVIDERS.find((p) => p.id === providerId)!;

  // 2. API key
  let keyOk = true;
  if (provider.needsKey) {
    keyOk = await promptApiKey(env, provider);
  }

  // 3. Model
  const modelChoices = [
    ...provider.models.map((m, i) => ({
      value: m,
      name: i === 0 ? `${m} ${muted("(recommended)")}` : m,
    })),
    { value: "__custom__", name: "Custom (type manually)" },
  ];
  let model = await select({
    message: `${provider.name} model`,
    choices: modelChoices,
    default: provider.defaultModel,
  });
  if (model === "__custom__") {
    model = (await input({ message: "Model name:", default: provider.defaultModel })).trim();
  }

  // 4. Failover providers (only show ones with keys already set or none-needed)
  const failoverEligible = PROVIDERS.filter((p) => {
    if (p.id === provider.id) return false;
    return !p.needsKey || hasValue(env, p.envKey);
  });
  let failoverIds: string[] = [];
  if (failoverEligible.length > 0) {
    failoverIds = await checkbox({
      message: "Failover providers (optional, used when primary fails)",
      choices: failoverEligible.map((p) => ({
        value: p.id,
        name: `${p.name} ${muted("— " + p.blurb)}`,
        checked: false,
      })),
    });
  }

  // 5. Channels
  console.log("");
  console.log(heading("  Channels"));
  const selectedChannels = await checkbox({
    message: "Which channels do you want to enable?",
    choices: CHANNELS.map((ch) => ({
      value: ch.id,
      name: ch.note ? `${ch.name} ${muted("— " + ch.note)}` : ch.name,
    })),
  });

  for (const channelId of selectedChannels) {
    const channel = CHANNELS.find((ch) => ch.id === channelId)!;
    if (channel.envVars.length === 0) continue;
    console.log("");
    console.log(muted(`  ${channel.name}`));
    for (const v of channel.envVars) {
      await promptChannelEnvVar(env, v.key, v.label, v.secret);
    }
  }

  // 6. Memory
  console.log("");
  const enableMemory = await confirm({
    message: "Enable long-term memory? (works out of the box, keyword search)",
    default: true,
  });

  // 7. Security — pairing vs autoTrust
  console.log("");
  const autoTrust = await confirm({
    message: "Auto-trust senders? (skips pairing codes — use only for personal/dev setups)",
    default: false,
  });

  // 8. Persist
  saveEnv(env);
  updateConfigDefaults(provider.id, model);
  for (const ch of CHANNELS) {
    updateChannelEnabled(ch.id, selectedChannels.includes(ch.id));
  }
  updateMemoryEnabled(enableMemory);
  updateSecurity(autoTrust);

  // Update failover chain if any selected
  if (failoverIds.length > 0 && existsSync(CONFIG_PATH)) {
    let cfg = readFileSync(CONFIG_PATH, "utf-8");
    const yamlList = failoverIds.map((id) => `    - ${id}`).join("\n");
    if (/failover:\n([\s\S]*?)(?=\n\S|$)/.test(cfg)) {
      cfg = cfg.replace(/failover:\n([\s\S]*?)(?=\n\S|$)/, `failover:\n${yamlList}\n`);
    } else {
      // Append before failoverChain or at end of llm block
      cfg = cfg.replace(
        /(  defaultModel:\s*\S+\n  providers:[\s\S]*?)(\n\S)/,
        `$1\n  failover:\n${yamlList}$2`,
      );
    }
    writeFileSync(CONFIG_PATH, cfg);
  }

  // 9. Summary
  console.log("");
  console.log(heading(`  ${symbols.check} Setup complete`));
  console.log("");
  console.log(`  ${muted("Provider:")} ${accent(provider.id)} (${model})`);
  if (failoverIds.length) console.log(`  ${muted("Failover:")} ${failoverIds.join(", ")}`);
  console.log(`  ${muted("Channels:")} ${selectedChannels.length ? selectedChannels.join(", ") : "none"}`);
  console.log(`  ${muted("Memory:  ")} ${enableMemory ? "on" : "off"}`);
  console.log(`  ${muted("Pairing: ")} ${autoTrust ? "auto-trust" : "code required"}`);
  if (provider.needsKey && !keyOk) {
    console.log("");
    console.log(warn(`  ! No ${provider.envKey} saved. Add it to .env before running.`));
  }

  console.log("");
  console.log(muted("  Next steps:"));
  console.log(`    ${accent("pnpm build")}     ${muted("# build packages")}`);
  console.log(`    ${accent("tatya start")}    ${muted("# start gateway + channels")}`);
  console.log(`    ${accent("tatya chat")}     ${muted("# interactive terminal chat")}`);
  console.log("");
}
