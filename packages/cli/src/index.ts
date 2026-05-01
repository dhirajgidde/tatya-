#!/usr/bin/env node

// Silence pino JSON logs by default; --verbose re-enables them
if (!process.argv.includes("--verbose") && !process.argv.includes("-v")) {
  process.env.TATYA_LOG_LEVEL ??= "silent";
}

import { Command } from "commander";
import { configCommand } from "./commands/config.js";
import { sessionCommand } from "./commands/session.js";
import { setupCommand } from "./commands/setup.js";
import { memoryCommand } from "./commands/memory.js";
import { pluginsCommand } from "./commands/plugins.js";
import { toolsCommand } from "./commands/tools.js";
import { agentsCommand } from "./commands/agents.js";
import { exportCommand } from "./commands/export.js";
import { statsCommand } from "./commands/stats.js";
import { authCommand } from "./commands/auth.js";
import { securityAllow, securityRevoke, securityList } from "./commands/security.js";

const program = new Command();

program
  .name("tatya")
  .description("Tatya — Multi-Channel AI Assistant Gateway")
  .version("0.1.0")
  .option("-c, --config <path>", "Path to config file");

/** Merge global --config into subcommand opts when the subcommand's own -c is absent */
function withGlobalConfig<T extends { config?: string }>(opts: T): T {
  if (!opts.config) {
    const globalOpts = program.opts() as { config?: string };
    if (globalOpts.config) opts.config = globalOpts.config;
  }
  return opts;
}

program
  .command("setup")
  .description("Interactive setup wizard — configure LLM provider, channels, and API keys")
  .action(setupCommand);

program
  .command("chat")
  .description("Interactive terminal chat with your AI assistant")
  .option("-c, --config <path>", "Path to config file")
  .option("-v, --verbose", "Show raw pino JSON logs")
  .action(async (opts: { config?: string; verbose?: boolean }) => {
    const { chatCommand } = await import("./commands/chat.js");
    await chatCommand(withGlobalConfig(opts));
  });

program
  .command("code")
  .alias("dev")
  .description("Interactive coding assistant — read, modify, and refactor code in any project")
  .option("-c, --config <path>", "Path to config file")
  .option("-d, --dir <path>", "Project directory (defaults to current directory)")
  .action(async (opts: { config?: string; dir?: string }) => {
    const { codeCommand } = await import("./commands/code.js");
    await codeCommand(withGlobalConfig(opts));
  });

program
  .command("start")
  .description("Start the gateway and all enabled channels (Telegram, WhatsApp, WebChat)")
  .option("-c, --config <path>", "Path to config file")
  .option("-v, --verbose", "Show raw pino JSON logs")
  .action(async (opts: { config?: string; verbose?: boolean }) => {
    const { startCommand } = await import("./commands/start.js");
    await startCommand(withGlobalConfig(opts));
  });

program
  .command("config")
  .description("Show current configuration (API keys redacted)")
  .option("-c, --config <path>", "Path to config file")
  .action((opts: { config?: string }) => configCommand(withGlobalConfig(opts)));

program
  .command("session")
  .description("Manage sessions")
  .option("-c, --config <path>", "Path to config file")
  .option("-l, --list", "List all sessions")
  .option("-d, --delete <key>", "Delete a session")
  .action((opts: { config?: string; list?: boolean; delete?: string }) => sessionCommand(withGlobalConfig(opts)));

program
  .command("memory")
  .description("Search or ingest documents into memory")
  .option("-c, --config <path>", "Path to config file")
  .option("-s, --search <query>", "Search memory store")
  .option("-i, --ingest <path>", "Ingest document into memory")
  .action((opts: { config?: string; search?: string; ingest?: string }) => memoryCommand(withGlobalConfig(opts)));

program
  .command("plugins")
  .description("List loaded plugins")
  .option("-c, --config <path>", "Path to config file")
  .action((opts: { config?: string }) => pluginsCommand(withGlobalConfig(opts)));

program
  .command("tools")
  .description("List available tools")
  .option("-c, --config <path>", "Path to config file")
  .action((opts: { config?: string }) => toolsCommand(withGlobalConfig(opts)));

program
  .command("agents")
  .description("List configured agents")
  .option("-c, --config <path>", "Path to config file")
  .action((opts: { config?: string }) => agentsCommand(withGlobalConfig(opts)));

program
  .command("export <session-id>")
  .description("Export transcript as markdown or JSON")
  .option("-c, --config <path>", "Path to config file")
  .option("-f, --format <format>", "Output format: markdown or json", "markdown")
  .option("-o, --output <path>", "Output file path (prints to stdout if omitted)")
  .action(exportCommand);

program
  .command("stats")
  .description("Show usage statistics")
  .option("-c, --config <path>", "Path to config file")
  .action((opts: { config?: string }) => statsCommand(withGlobalConfig(opts)));

program
  .command("auth")
  .description("Authenticate providers (OAuth)")
  .option("-c, --config <path>", "Path to config file")
  .option("-p, --provider <id>", "Provider id (openai-codex)", "openai-codex")
  .option("--import-codex-cli", "Import Codex CLI credentials")
  .option("--profile-id <id>", "Profile id to store")
  .option("--client-id <id>", "OAuth client_id (for manual OAuth flow)")
  .option("--redirect-uri <uri>", "OAuth redirect URI")
  .option("--scope <scope>", "OAuth scope")
  .action(authCommand);

const security = program
  .command("security")
  .description("Manage paired senders on the running gateway");

security
  .command("allow <channel> <from>")
  .description("Pair a sender on a channel (e.g. tatya security allow telegram 237519675)")
  .option("-c, --config <path>", "Path to config file")
  .action((channel: string, from: string, opts: { config?: string }) =>
    securityAllow(channel, from, withGlobalConfig(opts)),
  );

security
  .command("revoke <channel> <from>")
  .description("Unpair a sender")
  .option("-c, --config <path>", "Path to config file")
  .action((channel: string, from: string, opts: { config?: string }) =>
    securityRevoke(channel, from, withGlobalConfig(opts)),
  );

security
  .command("list")
  .description("List all paired senders")
  .option("-c, --config <path>", "Path to config file")
  .action((opts: { config?: string }) => securityList(withGlobalConfig(opts)));

program.parse();
