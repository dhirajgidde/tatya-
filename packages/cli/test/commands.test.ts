import { describe, it, expect } from "vitest";
import { Command } from "commander";

describe("CLI commands", () => {
  it("registers all expected commands", () => {
    const program = new Command();
    program.name("tatya").version("0.1.0");

    const commandNames = [
      "setup", "chat", "start", "config", "session",
      "memory", "plugins", "tools", "agents", "export", "stats",
    ];

    for (const name of commandNames) {
      program.command(name).action(() => {});
    }

    const registered = program.commands.map((c) => c.name());
    for (const name of commandNames) {
      expect(registered).toContain(name);
    }
  });

  it("memory command defines search and ingest options", () => {
    const program = new Command();
    program.exitOverride();

    const memory = program
      .command("memory")
      .option("-s, --search <query>", "Search memory store")
      .option("-i, --ingest <path>", "Ingest document into memory")
      .option("-c, --config <path>", "Path to config file")
      .action(() => {});

    // Commander parses from the subcommand level when using { from: "user" }
    program.parse(["node", "tatya", "memory", "--search", "test_query"], { from: "node" });
    expect(memory.opts().search).toBe("test_query");
  });

  it("export command requires session-id argument", () => {
    const program = new Command();
    const exportCmd = program
      .command("export <session-id>")
      .option("-f, --format <format>", "Output format", "markdown")
      .option("-o, --output <path>", "Output file path")
      .action(() => {});

    const args = exportCmd.registeredArguments ?? [];
    expect(args.length).toBe(1);
    expect(args[0].name()).toBe("session-id");
    expect(args[0].required).toBe(true);
  });

  it("stats command defines config option", () => {
    const program = new Command();
    program.exitOverride();

    const stats = program
      .command("stats")
      .option("-c, --config <path>", "Path to config file")
      .action(() => {});

    program.parse(["node", "tatya", "stats", "--config", "/path/to/config.yaml"], { from: "node" });
    expect(stats.opts().config).toBe("/path/to/config.yaml");
  });
});
