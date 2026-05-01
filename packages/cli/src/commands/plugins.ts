import { loadConfig } from "@tatya/core";
import { PluginRegistry } from "@tatya/plugins";
import { heading, muted, warn } from "../theme.js";
import { renderTable } from "../table.js";

export async function pluginsCommand(opts: { config?: string }): Promise<void> {
  const config = loadConfig(opts.config);
  const registry = new PluginRegistry(config);

  const plugins = registry.listPlugins();

  if (plugins.length === 0) {
    console.log(warn("No plugins loaded."));
    return;
  }

  console.log("");
  console.log(heading("  Loaded Plugins"));
  console.log("");

  const table = renderTable(
    [
      { header: "ID" },
      { header: "Name" },
    ],
    plugins.map((p) => [p.id, p.name]),
  );
  console.log(table);
  console.log("");
}
